import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { inspectEditSource, unlockForEditing } from './editablePdf';
import { mergePdfs } from './merge';
import { rotatePdfPages } from './rotate';
import { signPdf } from './sign';
import { pdfProcessingService } from './worker/service';

const dir = mkdtempSync(join(tmpdir(), 'intabpdf-edit-'));
const source = join(dir, 'source.pdf');
const stamp = new Uint8Array(readFileSync('e2e/fixtures/sample.png'));
let plain: Uint8Array;

async function fixture(pages: number) {
  const doc = await PDFDocument.create();
  doc.setTitle('Edit fixture');
  for (let i = 1; i <= pages; i++) {
    doc.addPage([400, 600]).drawText(`Sheet${i}`, { x: 40, y: 500 });
  }
  return doc.save({ useObjectStreams: false });
}

beforeAll(async () => {
  plain = await fixture(2);
  writeFileSync(source, plain);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function lock(bits: number, args: string[] = [], streams = 'disable', input = source) {
  return new Uint8Array(execFileSync('qpdf', [
    '--allow-weak-crypto', '--object-streams=' + streams,
    '--encrypt', 'test-user', 'test-owner', String(bits), ...args, '--', input, '-',
  ]));
}

function validate(bytes: Uint8Array, markers: string[]) {
  const out = join(dir, 'result.pdf');
  writeFileSync(out, bytes);
  expect(execFileSync('qpdf', ['--check', out], { encoding: 'utf8' })).toContain('File is not encrypted');
  expect(Number(execFileSync('qpdf', ['--show-npages', out]))).toBe(markers.length);
  const text = execFileSync('pdftotext', [out, '-'], { encoding: 'utf8' });
  expect(text.trim().split(/\s+/)).toEqual(markers);
  const objects = execFileSync('qpdf', ['--preserve-unreferenced', '--object-streams=disable', out, '-']);
  expect(objects.toString('latin1')).not.toMatch(/\/Filter\s*\/Standard\b/);
}

describe('encrypted PDF editing', () => {
  it.each([40, 128, 256])('requires explicit unlock for %i-bit inputs and validates all three outputs', async bits => {
    const encrypted = lock(bits);
    const original = encrypted.slice();
    expect(await inspectEditSource(encrypted)).toEqual({ encrypted: true, pages: 2 });
    await expect(mergePdfs([plain, encrypted])).rejects.toThrow(/File 2.*Password required/);
    await expect(rotatePdfPages(encrypted)).rejects.toThrow(/Password required/);
    await expect(signPdf(encrypted, stamp)).rejects.toThrow(/Password required/);
    await expect(unlockForEditing(encrypted, '')).rejects.toThrow(/Password required/);
    await expect(unlockForEditing(encrypted, 'bad')).rejects.toThrow(/Incorrect password/);
    const opened = await pdfProcessingService.execute('unlock', {
      buffer: encrypted, options: { password: 'test-user', forEditing: true },
    });
    const owner = await unlockForEditing(encrypted, 'test-owner');
    const expected = ['Sheet1', 'Sheet2'];
    validate(await mergePdfs([opened, plain, owner]), [...expected, ...expected, ...expected]);
    const rotated = await rotatePdfPages(opened, { allPages: false, pageIndices: [1] });
    validate(rotated, expected);
    const doc = await PDFDocument.load(rotated);
    expect(doc.getPages().map(p => p.getRotation().angle)).toEqual([0, 90]);
    const signed = await signPdf(owner, stamp);
    validate(signed, expected);
    expect((await PDFDocument.load(signed)).getTitle()).toBe('Edit fixture');
    expect(encrypted).toEqual(original);
  });

  it.each([
    [128, ['--use-aes=y'], 'disable', /Unsupported PDF encryption.*V=4/],
    [256, ['--force-R5'], 'disable', /Unsupported PDF encryption.*R=5/],
    [256, [], 'generate', /object streams/],
    [256, ['--modify=none'], 'disable', /restricted permissions/],
    [128, ['--extract=n'], 'disable', /restricted permissions/],
  ] as const)('refuses %i-bit %j with object streams %s', async (bits, args, streams, reason) => {
    const bytes = lock(bits, [...args], streams);
    await expect(inspectEditSource(bytes)).rejects.toThrow(reason);
    await expect(unlockForEditing(bytes, 'test-owner')).rejects.toThrow(reason);
    await expect(mergePdfs([bytes, plain])).rejects.toThrow(reason);
    await expect(rotatePdfPages(bytes)).rejects.toThrow(reason);
    await expect(signPdf(bytes, stamp)).rejects.toThrow(reason);
  });

  it('rejects failed AES stream decryption even if the library returns bytes', async () => {
    const bytes = lock(256);
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    const stream = doc.context.enumerateIndirectObjects().map(([, obj]) => obj)
      .find((obj): obj is PDFRawStream => obj instanceof PDFRawStream);
    if (!stream) throw new Error('Missing fixture stream');
    // Flip the preceding block to invalidate the final padding byte.
    stream.contents[stream.contents.length - 17] ^= 0xff;
    const broken = await doc.save({ useObjectStreams: false });
    await expect(unlockForEditing(broken, 'test-user')).rejects.toThrow(/verify decryption/);
  });

  it('blocks certified documents before applying a visual stamp', async () => {
    const doc = await PDFDocument.load(plain);
    doc.catalog.set(PDFName.of('Perms'), doc.context.obj({ DocMDP: {} }));
    await expect(signPdf(await doc.save(), stamp)).rejects.toThrow(/certification/);
  });

  it('does not reuse a password across inputs or allow a wrong password to reach output', async () => {
    const bytes = new Uint8Array(execFileSync('qpdf', [
      '--object-streams=disable', '--encrypt', 'café-2026', 'owner', '256', '--', source, '-',
    ]));
    const unlocked = await unlockForEditing(bytes, 'café-2026');
    const other = lock(128);
    await expect(unlockForEditing(other, 'café-2026')).rejects.toThrow(/ASCII/);
    await expect(mergePdfs([unlocked, other, plain])).rejects.toThrow(/File 2.*Password required/);
    validate(await mergePdfs([unlocked, plain]), ['Sheet1', 'Sheet2', 'Sheet1', 'Sheet2']);
  });

  it('rejects custom handlers and mixed crypt filters before requesting a password', async () => {
    const doc = await PDFDocument.load(lock(256), { ignoreEncryption: true, updateMetadata: false });
    const encryption = doc.context.lookup(doc.context.trailerInfo.Encrypt, PDFDict);
    encryption.set(PDFName.of('StrF'), PDFName.of('Identity'));
    await expect(inspectEditSource(await doc.save({ useObjectStreams: false }))).rejects.toThrow(/crypt filters/);
    encryption.set(PDFName.of('Filter'), PDFName.of('Custom'));
    await expect(inspectEditSource(await doc.save({ useObjectStreams: false }))).rejects.toThrow(/security handler/);
  });

  it('preserves large document order and honors cancellation', async () => {
    const input = join(dir, 'large.pdf');
    writeFileSync(input, await fixture(150));
    const bytes = lock(256, [], 'disable', input);
    const controller = new AbortController();
    const task = unlockForEditing(bytes, 'test-user', controller.signal);
    controller.abort();
    await expect(task).rejects.toMatchObject({ name: 'AbortError' });
    const copy = await unlockForEditing(bytes, 'test-user');
    validate(await rotatePdfPages(copy), Array.from({ length: 150 }, (_, i) => `Sheet${i + 1}`));
  });
});
