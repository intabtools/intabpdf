import { expect, test } from '@playwright/test';
import { PDFDocument, PDFName } from 'pdf-lib';
import { imageOnlyFixture } from './fixtures/imageOnly';

const moduleUrl = '/src/tools/modules/compress/imageOnly.ts';
type Engine = typeof import('../src/tools/modules/compress/imageOnly');

test('image-only preserves geometry and paints forms without copying source objects', async ({
  page,
}) => {
  const source = await imageOnlyFixture();
  await page.goto('/');
  const result = await page.evaluate(
    async ({ source, moduleUrl }) => {
      const { compressImageOnly }: Engine = await import(moduleUrl);
      const bytes = new Uint8Array(source);
      const progress: string[] = [];
      const output = await compressImageOnly(bytes, {
        onProgress: ({ current, stage }) => progress.push(stage + current),
      });
      return {
        output: Array.from(output),
        unchanged: bytes.length === source.length && bytes.every((v, i) => v === source[i]),
        progress,
      };
    },
    { source: Array.from(source), moduleUrl }
  );
  expect(result.unchanged).toBe(true);
  expect(result.progress).toEqual([
    'page1',
    'page2',
    'page3',
    'page4',
    'page5',
    'page6',
    'saving6',
  ]);
  const original = await PDFDocument.load(source);
  const output = await PDFDocument.load(new Uint8Array(result.output));
  expect(output.getPageCount()).toBe(6);
  expect(output.catalog.has(PDFName.of('AcroForm'))).toBe(false);
  for (const [index, sheet] of output.getPages().entries()) {
    const before = original.getPage(index);
    expect(sheet.getRotation()).toEqual(before.getRotation());
    expect(sheet.getMediaBox()).toEqual(before.getMediaBox());
    expect(sheet.getCropBox()).toEqual(before.getCropBox());
    expect(sheet.node.get(PDFName.of('UserUnit'))?.toString()).toBe(index === 1 ? '2' : '1');
    expect(sheet.node.Annots()?.size() ?? 0).toBe(0);
  }
  // Render the saved document again so placement errors cannot hide behind correct dictionaries.
  const checks = await page.evaluate(
    async ({ input, saved, viewerUrl }) => {
      const { loadPdf, destroyPdf }: typeof import('../src/viewer/renderPage') = await import(
        viewerUrl
      );
      async function sample(bytes: number[]) {
        const doc = await loadPdf(new Uint8Array(bytes));
        const colors: number[] = [];
        try {
          for (let i = 1; i <= 6; i++) {
            const sheet = await doc.getPage(i);
            const viewport = sheet.getViewport({ scale: 2 });
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(viewport.width);
            canvas.height = Math.round(viewport.height);
            const ctx = canvas.getContext('2d')!;
            await sheet.render({ canvas, canvasContext: ctx, viewport }).promise;
            if (i <= 4) {
              for (const x of [7, canvas.width - 7]) {
                for (const y of [20, canvas.height - 20]) {
                  colors.push(...ctx.getImageData(x, y, 1, 1).data);
                }
              }
            } else if (i === 5) {
              for (const [x, y, w, h] of [
                [92, 205, 450, 65],
                [606, 225, 28, 30],
                [210, 440, 50, 20],
              ]) {
                if (!ctx.getImageData(x, y, w, h).data.some((c) => c < 120))
                  throw Error('Missing form or annotation');
              }
            } else if (
              ctx.getImageData(0, 0, canvas.width, canvas.height).data.some((c) => c < 250)
            ) {
              throw Error('Unexpected ink on blank page');
            }
            canvas.width = canvas.height = 0;
            sheet.cleanup();
          }
          return colors;
        } finally {
          await destroyPdf(doc);
        }
      }
      const before = await sample(input);
      return (await sample(saved)).every((v, i) => Math.abs(before[i] - v) < 30);
    },
    { input: Array.from(source), saved: result.output, viewerUrl: '/src/viewer/renderPage.ts' }
  );
  expect(checks).toBe(true);
});

test('image-only discards late encodes, rejects excess pixels and retries in grayscale', async ({
  page,
}) => {
  await page.goto('/');
  const result = await page.evaluate(
    async ({ source, moduleUrl }) => {
      const { compressImageOnly }: Engine = await import(moduleUrl);
      const input = new Uint8Array(source);
      const encode = HTMLCanvasElement.prototype.toBlob;
      const controller = new AbortController();
      let cancelled = '',
        limit = '',
        gray = false;
      try {
        HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
          controller.abort();
          encode.call(this, callback, type, quality);
        };
        await compressImageOnly(input, { signal: controller.signal }).catch((e) => {
          cancelled = e.name;
        });
        HTMLCanvasElement.prototype.toBlob = encode;
        await compressImageOnly(input, { dpi: 600 }).catch((e) => {
          limit = e.message;
        });
        HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
          if (this.width === 220 && this.height === 301 && quality === 0.5) {
            const [r, g, b] = this.getContext('2d')!.getImageData(5, 290, 1, 1).data;
            gray = r === g && g === b && r > 0 && r < 200;
          }
          encode.call(this, callback, type, quality);
        };
        const retry = await compressImageOnly(input, {
          dpi: 72,
          jpegQuality: 0.5,
          color: 'grayscale',
        });
        return { cancelled, limit, gray, size: retry.length };
      } finally {
        HTMLCanvasElement.prototype.toBlob = encode;
      }
    },
    { source: Array.from(await imageOnlyFixture()), moduleUrl }
  );
  expect(result.cancelled).toBe('AbortError');
  expect(result.limit).toContain('canvas limit');
  expect(result.gray).toBe(true);
  expect(result.size).toBeGreaterThan(0);
});
