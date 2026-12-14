import { expect, test } from '@playwright/test';
import { PDFDocument, PDFName } from 'pdf-lib';
import { imageOnlyFixture } from './fixtures/imageOnly';

type Engine = typeof import('../src/tools/modules/compress/imageOnlyTarget');

test('adaptive conversion cancels during sampling and between passes, then retries on the same bytes', async ({
  page,
}) => {
  await page.goto('/');
  const original = await imageOnlyFixture();
  const result = await page.evaluate(
    async ({ bytes, url }) => {
      const { compressImageOnlyToTarget: solve }: Engine = await import(url);
      const input = new Uint8Array(bytes);
      const cancellations = [];
      for (const stage of ['sampling', 'attempt']) {
        const controller = new AbortController();
        try {
          await solve(input, {
            targetBytes: 50000,
            signal: controller.signal,
            onProgress(progress) {
              if (progress.stage === stage && (stage === 'sampling' || progress.attempt === 2))
                controller.abort();
            },
          });
        } catch (error) {
          cancellations.push((error as Error).name);
        }
      }
      const { outputBytes, ...details } = await solve(input, {
        targetBytes: 50 * 1024,
        color: 'grayscale',
      });
      const extreme = await solve(input, { targetBytes: 1, allowExtreme: true });
      return {
        details,
        cancellations,
        unchanged: input.length === bytes.length && input.every((v, i) => v === bytes[i]),
        output: Array.from(outputBytes),
        extreme: {
          dpi: extreme.dpi,
          q: extreme.jpegQuality,
          fit: extreme.targetMet,
          smaller: extreme.smallerThanOriginal,
        },
      };
    },
    { bytes: Array.from(original), url: '/src/tools/modules/compress/imageOnlyTarget.ts' }
  );
  expect(result.cancellations).toEqual(['AbortError', 'AbortError']);
  expect(result.unchanged).toBe(true);
  expect(result.details.actualBytes).toBe(result.output.length);
  expect(result.details.targetMet).toBe(result.output.length <= 51200);
  expect(result.details.targetBytes).toBe(51200);
  expect(result.details.attempts).toBeLessThanOrEqual(3);
  expect(result.details.dpi).toBeGreaterThanOrEqual(90);
  expect(result.details.jpegQuality).toBeGreaterThanOrEqual(0.35);
  expect(result.extreme).toEqual({ dpi: 72, q: 0.3, fit: false, smaller: false });
  const saved = await PDFDocument.load(new Uint8Array(result.output));
  const source = await PDFDocument.load(original);
  expect(saved.getPageCount()).toBe(source.getPageCount());
  expect(saved.catalog.has(PDFName.of('AcroForm'))).toBe(false);
  for (const [i, sheet] of saved.getPages().entries()) {
    const before = source.getPage(i);
    expect(sheet.getRotation()).toEqual(before.getRotation());
    expect(sheet.getMediaBox()).toEqual(before.getMediaBox());
    expect(sheet.getCropBox()).toEqual(before.getCropBox());
    expect(sheet.node.get(PDFName.of('UserUnit'))?.toString()).toBe(i === 1 ? '2' : '1');
    expect(sheet.node.Annots()?.size() ?? 0).toBe(0);
  }
});
