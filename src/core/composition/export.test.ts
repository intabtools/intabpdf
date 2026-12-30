import { createCanvas } from '@napi-rs/canvas';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, PDFName, PDFNumber, PDFDict, degrees, rgb } from 'pdf-lib';
import { afterAll, expect, it } from 'vitest';
import '../../viewer/pdfjs-polyfills';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildPageTextCache } from '../../viewer/textCache';
import { saveEditor } from '../editor/document';
import { createTextBox } from '../editor/scene';
import { composePdf } from './export';
import type { CompositionPlan, Placement, Sheet } from './plan';

const dir = mkdtempSync(join(tmpdir(), 'intab-composition-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const name = PDFName.of;
const original = (page: number): Sheet => ({ id: 'original' + page, kind: 'original', page });
const place = (region: string, y = 0): Placement => ({ region, x: 0, y, rotation: 0, scale: 1 });
const sheet = (id: string, placements: Placement[], width = 300, height = 600): Sheet => ({
  id,
  kind: 'composed',
  width,
  height,
  placements,
});
const box = (bottom: number, top: number) => ({ bottom, top, left: 0, right: 300 });
const blank: Sheet = { kind: 'blank', id: 'blank', width: 400, height: 200 };
const sourceId = 'book';

async function verify(bytes: Uint8Array, plan: CompositionPlan) {
  const before = bytes.slice();
  const output = await composePdf({ id: sourceId, bytes }, plan);
  expect(Buffer.compare(bytes, before)).toBe(0);
  const path = join(dir, 'output.pdf');
  writeFileSync(path, output);
  execFileSync('qpdf', ['--check', path], { timeout: 5000 });
  const task = getDocument({ data: output.slice(), useSystemFonts: true });
  const texts: string[] = [];
  const sizes: number[][] = [];
  try {
    const pdf = await task.promise;
    expect(pdf.numPages).toBe(plan.sheets.length);
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 1 });
      sizes.push([viewport.width, viewport.height]);
      texts.push(buildPageTextCache(i, (await page.getTextContent()).items).fullLowerText);
    }
  } finally {
    await task.destroy();
  }
  const poppler = execFileSync('pdftotext', ['-layout', '-cropbox', path, '-'], { encoding: 'utf8' })
    .split('\f')
    .slice(0, -1)
    .map((s) => s.trim().replace(/\s+/g, ' '));
  const doc = await PDFDocument.load(output, { updateMetadata: false });
  return { path, doc, poppler, texts, sizes };
}

function pixels(path: string, page: number, width: number, height: number) {
  const data = execFileSync('pdftoppm', [
    '-singlefile',
    '-f',
    String(page),
    '-cropbox',
    '-r',
    '72',
    '-gray',
    path,
  ]);
  const header = Buffer.from('P5\n' + width + ' ' + height + '\n255\n');
  expect(data.subarray(0, header.length).equals(header)).toBe(true);
  return data.subarray(header.length);
}

it('keeps page 1, stacks 2+3, crops 4 alone and combines 5+6 in four ordered sheets', async () => {
  const doc = await PDFDocument.create();
  doc.setTitle('Student notes');
  for (const [i, y] of [500, 490, 170, 300, 440, 380].entries()) {
    doc.addPage([300, 600]).drawText('Note' + (i + 1), { x: 20, y, size: 16 });
  }
  const refs = doc.getPages().map((p) => p.ref);
  const source = await doc.save();
  const result = await verify(source, {
    sourceId,
    regions: [
      { id: 'two', page: 1, box: box(400, 600) },
      { id: 'three', page: 2, box: box(20, 280) },
      { id: 'four', page: 3, box: box(220, 380) },
      { id: 'five', page: 4, box: box(0, 600) },
      { id: 'six', page: 5, box: box(0, 600) },
    ],
    sheets: [
      original(0),
      sheet('pair', [place('two'), place('three', 220)]),
      { id: 'solo', kind: 'crop', region: 'four' },
      sheet('pair2', [
        { ...place('five'), scale: 0.5 },
        { ...place('six', 300), scale: 0.5 },
      ]),
    ],
  });
  expect(result.poppler).toEqual(['Note1', 'Note2 Note3', 'Note4', 'Note5 Note6']);
  expect(result.texts).toEqual(result.poppler.map((s) => s.toLowerCase()));
  expect(result.sizes).toEqual([
    [300, 600],
    [300, 600],
    [300, 160],
    [300, 600],
  ]);
  expect(result.doc.getTitle()).toBe('Student notes');
  expect(result.doc.getPage(0).ref).toBe(refs[0]);
  expect(result.doc.getPage(2).ref).toBe(refs[3]);
  expect(result.doc.getPage(2).getMediaBox()).toEqual({ x: 0, y: 220, width: 300, height: 160 });
  expect(result.doc.context.lookup(refs[1])).toBeUndefined();
});

it('reuses non-adjacent regions across sheets and excludes hidden text from both readers', async () => {
  const doc = await PDFDocument.create();
  const p = doc.addPage([300, 600]);
  for (const [label, y] of [
    ['TOP', 480],
    ['HIDDEN', 320],
    ['BOTTOM', 80],
  ] as const) {
    p.drawText(label, { x: 20, y, size: 12 });
    p.drawRectangle({ x: label === 'BOTTOM' ? 210 : 150, y, width: 50, height: 10, color: rgb(0, 0, 0) });
  }
  const result = await verify(await doc.save(), {
    sourceId,
    regions: [
      { id: 'a', page: 0, box: box(400, 600) },
      { id: 'b', page: 0, box: box(0, 200) },
    ],
    sheets: [
      sheet('both', [place('b'), place('a', 400)]),
      blank,
      sheet('repeat', [place('a', 100), place('a', 350)]),
    ],
  });
  expect(result.sizes).toEqual([
    [300, 600],
    [400, 200],
    [300, 600],
  ]);
  const first = pixels(result.path, 1, 300, 600);
  expect(first[115 * 300 + 220]).toBe(0);
  expect(first[115 * 300 + 160]).toBe(255);
  expect(first[515 * 300 + 160]).toBe(0);
  expect(first.subarray(200 * 300, 400 * 300).every((v) => v === 255)).toBe(true);
  expect(result.texts[1]).toBe('');
  expect(result.poppler).toEqual(['BOTTOM TOP', '', 'TOP TOP']);
  expect(result.texts.map((t) => t.replace(/\s/g, ''))).toEqual(['bottomtop', '', 'toptop']);
  const repeat = pixels(result.path, 3, 300, 600);
  expect(repeat.subarray(300 * 300, 350 * 300).every((v) => v === 255)).toBe(true);
  expect(repeat[375 * 300 + 160]).toBe(255); // hidden marker would paint here
  const refs = result.doc
    .getPages()
    .map((page) => page.node.Resources()?.lookupMaybe(name('XObject'), PDFDict)?.values());
  expect(refs[2]).toEqual([refs[0]![1], refs[0]![1]]);
  expect(
    execFileSync('pdfimages', ['-list', result.path], { encoding: 'utf8' }).trim().split('\n'),
  ).toHaveLength(2);
});

it('places rotated offset content at physical scale including UserUnit and additional rotation', async () => {
  const doc = await PDFDocument.create();
  const p = doc.addPage();
  p.setMediaBox(-100, -60, 360, 500);
  p.setCropBox(-50, -20, 200, 300);
  p.node.set(name('UserUnit'), PDFNumber.of(2));
  p.setRotation(degrees(90));
  p.drawRectangle({ x: -45, y: -10, width: 10, height: 10, opacity: 0.5 });
  const result = await verify(await doc.save(), {
    sourceId,
    regions: [{ id: 'part', page: 0, box: { left: -50, bottom: -20, right: 50, top: 180 } }],
    sheets: [
      ...([0, 90, 180, 270] as const).map((rotation) =>
        sheet('turn' + rotation, [{ ...place('part', 30), x: 10, rotation }], 450, 450),
      ),
      { kind: 'crop', id: 'alone', region: 'part' },
    ],
  });
  expect(result.sizes[4]).toEqual([400, 200]);
  for (const [i, [x, y]] of [
    [40, 50],
    [190, 60],
    [380, 210],
    [30, 400],
  ].entries()) {
    const image = pixels(result.path, i + 1, 450, 450);
    expect(image[y * 450 + x]).toBeCloseTo(127, -1);
    expect(image.filter((v) => v < 200)).toHaveLength(400);
  }
});

it('preserves an embedded TrueType font, ToUnicode mapping and searchable text', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 600]);
  const bytes = await saveEditor({
    buffer: await doc.save(),
    plain: true,
    scene: {
      id: 'a'.repeat(32),
      pages: [
        {
          page: 0,
          objects: [{ ...createTextBox('b'.repeat(32), 20, 30, 'Café'), fontFamily: 'liberation' as const }],
          groups: [],
        },
      ],
    },
  });
  const result = await verify(bytes, {
    sourceId,
    regions: [{ id: 'font', page: 0, box: box(400, 600) }],
    sheets: [sheet('font', [place('font')])],
  });
  expect(result.poppler).toEqual(['Café']);
  expect(result.texts).toEqual(['café']);
  expect(execFileSync('pdffonts', [result.path], { encoding: 'utf8' })).toMatch(
    /TrueType.*yes\s+(?:yes|no)\s+yes/,
  );
});

it('tight crop keeps the original stream, visually excludes a sentinel and leaves all other pages alone', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 600]);
  page.drawText('KEEP', { x: 30, y: 520 });
  page.drawText('SECRET', { x: 30, y: 200 });
  doc.addPage([300, 600]).drawText('UNCHANGED', { x: 30, y: 420 });
  const bytes = await doc.save();
  const before = await PDFDocument.load(bytes);
  const result = await verify(bytes, {
    sourceId,
    regions: [{ id: 'top', page: 0, box: box(400, 600) }],
    sheets: [{ id: 'top', kind: 'crop', region: 'top' }, original(1)],
  });
  expect(result.sizes).toEqual([
    [300, 200],
    [300, 600],
  ]);
  expect(result.poppler).toEqual(['KEEP', 'UNCHANGED']);
  expect(result.texts).toEqual(['keep', 'unchanged']);
  expect(result.doc.getPage(0).node.Contents()?.toString()).toBe(
    before.getPage(0).node.Contents()?.toString(),
  );
  expect(result.doc.getPage(1).node.toString()).toBe(before.getPage(1).node.toString());
  const raw = execFileSync('qpdf', [
    '--stream-data=uncompress',
    '--object-streams=disable',
    result.path,
    '-',
  ]).toString('latin1');
  expect(raw.toLowerCase()).toContain(Buffer.from('SECRET').toString('hex'));
});

it('embeds a blank region and a retained source without changing either original', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 600]);
  doc.addPage([300, 600]).drawText('VISIBLE', { x: 40, y: 120 });
  const result = await verify(await doc.save(), {
    sourceId,
    regions: [
      { id: 'empty', page: 0, box: box(0, 200) },
      { id: 'text', page: 1, box: box(0, 200) },
    ],
    sheets: [original(0), sheet('pair', [place('empty'), place('text', 200)]), original(1)],
  });
  expect(result.poppler).toEqual(['', 'VISIBLE', 'VISIBLE']);
});

it('shares the original image stream across separate cutouts with mixed sheet sizes', async () => {
  const doc = await PDFDocument.create();
  const canvas = createCanvas(16, 32);
  const ctx = canvas.getContext('2d');
  ctx.fillRect(0, 0, 16, 32);
  const image = await doc.embedPng(canvas.toBuffer('image/png'));
  const page = doc.addPage([300, 600]);
  page.drawImage(image, { x: 10, y: 0, width: 100, height: 600 });
  const bytes = await doc.save();
  const result = await verify(bytes, {
    sourceId,
    regions: [
      { id: 'a', page: 0, box: box(0, 100) },
      { id: 'b', page: 0, box: box(400, 600) },
    ],
    sheets: [sheet('small', [place('a')], 300, 100), sheet('large', [place('b')], 400, 200)],
  });
  const images = execFileSync('pdfimages', ['-list', result.path], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .slice(2);
  expect(images).toHaveLength(2);
  for (const row of images) {
    const columns = row.trim().split(/\s+/);
    expect(columns.slice(3, 5)).toEqual(['16', '32']);
    expect(columns[10]).toBe(String(image.ref.objectNumber));
  }
});
