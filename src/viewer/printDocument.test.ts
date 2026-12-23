import { afterEach, expect, it, vi } from 'vitest';
import './pdfjs-polyfills';
import { PermissionFlag } from 'pdfjs-dist';
import type { PdfDocument } from './renderPage';
import { checkPrintPermissions, printDocument } from './printDocument';

const print = vi.fn(async () => true);
const file = { name: 'document.pdf', bytes: new Uint8Array([1, 2, 3]) };
const send = (getPermissions: PdfDocument['getPermissions'], job = new AbortController()) => {
  vi.stubGlobal('window', { intab: { previewPrintPdf: print } });
  vi.stubGlobal('document', { querySelector: () => null });
  return printDocument({ getPermissions } as PdfDocument, file, job.signal);
};

afterEach(() => {
  vi.unstubAllGlobals();
  print.mockClear();
});

it('rejects missing permission, low quality only, and unreadable restrictions before handing off bytes', async () => {
  await expect(send(async () => new Set([PermissionFlag.COPY]))).resolves.toMatch(/restricted/);
  await expect(send(async () => new Set([PermissionFlag.PRINT]))).resolves.toMatch(/low-resolution/);
  await expect(send(async () => { throw new Error(); })).resolves.toMatch(/verify/);
  expect(print).not.toHaveBeenCalled();
});

it('never prints a stale document after asynchronous permission checks', async () => {
  const job = new AbortController();
  await send(async () => { job.abort(); return null; }, job);
  expect(print).not.toHaveBeenCalled();
});

it('preserves original file data with explicit full print permission or unrestricted access', async () => {
  await send(async () => new Set([PermissionFlag.PRINT, PermissionFlag.PRINT_HIGH_QUALITY]));
  await send(async () => null);
  expect(print).toHaveBeenCalledTimes(2);
  expect(print).toHaveBeenCalledWith(file.bytes);
});

it('checkPrintPermissions enforces print rules independently before Editor export', async () => {
  const doc = (getPermissions: PdfDocument['getPermissions']) => ({ getPermissions } as PdfDocument);
  await expect(checkPrintPermissions(doc(async () => null))).resolves.toBeNull();
  await expect(
    checkPrintPermissions(doc(async () => new Set([PermissionFlag.PRINT, PermissionFlag.PRINT_HIGH_QUALITY]))),
  ).resolves.toBeNull();
  await expect(checkPrintPermissions(doc(async () => new Set([PermissionFlag.COPY])))).resolves.toMatch(/restricted/i);
  await expect(checkPrintPermissions(doc(async () => new Set([PermissionFlag.PRINT])))).resolves.toMatch(/low-resolution/i);
  await expect(checkPrintPermissions(doc(async () => { throw new Error('corrupt'); }))).resolves.toMatch(/cannot verify/i);
});
