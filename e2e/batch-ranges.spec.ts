import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { readFile } from 'node:fs/promises';

async function fixture(name: string, count: number) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i++) doc.addPage([60, 80 + i]);
  return { name, mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
}

for (const tool of ['rotate', 'pdf-to-images']) {
  for (const shortFirst of [true, false]) {
    test(`${tool} checks ranges per file with short input ${shortFirst ? 'first' : 'last'}`, async ({ page }) => {
      const files = [await fixture('short.pdf', 1), await fixture('long.pdf', 3)];
      await page.goto('/tool/' + tool);
      await page.locator('.dz input').setInputFiles(shortFirst ? files : files.reverse());
      if (tool === 'rotate') await page.getByRole('switch', { name: 'Rotate every page' }).click();
      else await page.getByText('Select range', { exact: true }).click();
      const range = page.getByPlaceholder('e.g. 1-3, 5');
      const run = page.locator('.card.opts button.cta').last();
      await range.fill('3-2');
      await expect(run).toBeDisabled();
      await range.fill('2, 2-2');
      await expect(run).toBeEnabled();
      await run.click();
      const results = page.getByRole('region', { name: 'Processing results' });
      await expect(results).toContainText('short.pdf');
      await expect(results).toContainText(/1 of 2 files/);
      const pending = page.waitForEvent('download');
      await results.getByRole('button', { name: 'Save ZIP' }).click();
      const zip = await readFile((await (await pending).path())!);
      const end = 30 + zip.readUInt16LE(26);
      expect(zip.toString('utf8', 30, end)).toBe(tool === 'rotate' ? 'rotated-long.pdf' : 'long-page-002.png');
      const start = end + zip.readUInt16LE(28);
      const next = start + zip.readUInt32LE(18);
      expect(zip.readUInt32LE(next)).toBe(0x02014b50);
      if (tool === 'rotate') {
        const pdf = await PDFDocument.load(zip.subarray(start, next));
        expect(pdf.getPages().map(p => p.getRotation().angle)).toEqual([0, 90, 0]);
      } else {
        expect(zip.readUInt32BE(start + 20)).toBe(162);
      }
    });
  }
}

test('an all-invalid image range names every file and allows retry', async ({ page }) => {
  await page.goto('/tool/pdf-to-images');
  await page.locator('.dz input').setInputFiles([
    { name: 'cancel.pdf', mimeType: 'application/pdf', buffer: Buffer.from('broken') },
    await fixture('short.pdf', 1),
  ]);
  await page.getByText('Select range', { exact: true }).click();
  const range = page.getByPlaceholder('e.g. 1-3, 5');
  await range.fill('2');
  const run = page.locator('.card.opts button.cta').last();
  await run.click();
  await expect(page.getByRole('alert').filter({ hasText: 'short.pdf' })).toContainText(/cancel.pdf.*corrupt.*short.pdf.*exceeds/);
  await expect(page.getByRole('button', { name: 'Save ZIP' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Try again' }).click();
  await range.fill('1');
  await run.click();
  await expect(page.getByRole('region', { name: 'Processing results' })).toContainText('cancel.pdf');
});

test('image filter failures name the invalid input and prevent incomplete output', async ({ page }) => {
  await page.goto('/tool/images-to-pdf');
  await page.locator('.dz input').setInputFiles([
    { name: 'ok.png', mimeType: 'image/png', buffer: await readFile('e2e/fixtures/sample.png') },
    { name: 'cancel.png', mimeType: 'image/png', buffer: Buffer.from('invalid') },
  ]);
  await page.getByText('Advanced image and page settings').click();
  await page.getByText('Grayscale', { exact: true }).click();
  await page.getByRole('button', { name: 'Create PDF from 2 photos' }).click();
  await expect(page.getByRole('alert')).toContainText('cancel.png', { timeout: 3000 });
  await expect(page.getByRole('button', { name: 'Save PDF' })).toHaveCount(0);
});
