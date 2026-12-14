import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { imageOnlyFixture } from './fixtures/imageOnly';

test('changing color requires consent and preview and download use true one-bit pages', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/tool/compress');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'forms.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await imageOnlyFixture()),
    });
  await page.getByRole('button', { name: /Image-only/ }).click();
  const mode = page.getByLabel('Color mode');
  const consent = page.getByRole('checkbox', { name: /I accept/ });
  await expect(mode).toHaveText('Color');
  for (const name of ['Grayscale', 'Black & white (1-bit)']) {
    await consent.check();
    await mode.press('Enter');
    await page.getByRole('option', { name }).click();
    await expect(consent).not.toBeChecked();
  }
  await expect(page.getByText(/all colors and intermediate shades/)).toBeVisible();
  await page.getByLabel('Target per PDF').fill('50');
  await page.getByLabel('Target size unit').click();
  await page.getByRole('option', { name: 'KiB' }).click();
  await consent.check();
  await page.getByRole('button', { name: /Create image-only/ }).click();
  await expect(page.getByText(/1-bit.*Flate/)).toBeVisible();
  await expect(page.getByText(/51,200 bytes requested/)).toBeVisible();
  await page.getByRole('button', { name: 'Preview output' }).click();
  await expect(page.getByText('Page 1 of 6')).toBeVisible();
  await page.keyboard.press('Escape');
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save PDF' }).click();
  const doc = await PDFDocument.load(await readFile(await (await saved).path()));
  expect(doc.getPageCount()).toBe(6);
  for (const p of doc.getPages()) {
    const images = p.node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
    const entries = images.entries();
    expect(entries).toHaveLength(1);
    const image = doc.context.lookup(entries[0][1]);
    if (!(image instanceof PDFRawStream)) throw new Error('Missing image stream');
    const field = (name: string) => String(image.dict.get(PDFName.of(name)));
    expect(field('BitsPerComponent')).toBe('1');
    expect(field('ColorSpace')).toBe('/DeviceGray');
    expect(field('Filter')).toBe('/FlateDecode');
    expect(inflateSync(image.contents)).toHaveLength(
      Math.ceil(Number(field('Width')) / 8) * Number(field('Height'))
    );
  }
});
