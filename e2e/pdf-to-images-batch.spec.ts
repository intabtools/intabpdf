import { test, expect } from '@playwright/test';
import { PDFDocument, rgb } from 'pdf-lib';
import { readFile } from 'node:fs/promises';
import { crc32 } from '../src/core/zip';

async function makePdf(width: number) {
  const pdf = await PDFDocument.create();
  for (const height of [40, 50]) {
    const page = pdf.addPage([width, height]);
    page.drawRectangle({ x: 0, y: 0, width: 12, height: 18, color: rgb(1, 0, 0) });
  }
  return Buffer.from(await pdf.save());
}

test('PDF-to-images batch saves rendered images in order after per-PDF failures', async ({ page }) => {
  await page.goto('/tool/pdf-to-images');
  await page.locator('input[type="file"]').first().setInputFiles([
    { name: 'pages.pdf', mimeType: 'application/pdf', buffer: await makePdf(30) },
    { name: 'invalid.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nbroken') },
    { name: 'oversize.pdf', mimeType: 'application/pdf', buffer: await makePdf(200_000) },
    { name: 'Pages.pdf', mimeType: 'application/pdf', buffer: await makePdf(60) },
  ]);
  await page.getByRole('button', { name: /^Convert / }).click();
  const result = page.getByRole('region', { name: 'Processing results' });
  await expect(result.getByText(/4 pages converted to PNG/)).toBeVisible();
  await expect(result.getByText(/invalid\.pdf/)).toBeVisible();
  await expect(result.getByText(/exceeds practical memory safety limits/)).toBeVisible();

  const pendingDownload = page.waitForEvent('download');
  await result.getByRole('button', { name: 'Save ZIP' }).click();
  const download = await pendingDownload;
  const zip = await readFile((await download.path())!);
  const images = [];
  let offset = 0;
  while (zip.readUInt32LE(offset) === 0x04034b50) {
    const size = zip.readUInt32LE(offset + 18);
    const nameStart = offset + 30;
    const nameEnd = nameStart + zip.readUInt16LE(offset + 26);
    const dataStart = nameEnd + zip.readUInt16LE(offset + 28);
    const data = zip.subarray(dataStart, dataStart + size);
    expect(crc32(data)).toBe(zip.readUInt32LE(offset + 14));
    images.push({ name: zip.toString('utf8', nameStart, nameEnd), data: Array.from(data) });
    offset = dataStart + size;
  }
  expect(zip.readUInt32LE(offset)).toBe(0x02014b50);
  expect(images.map(image => image.name)).toEqual([
    'pages-page-001.png', 'pages-page-002.png', 'Pages-page-001-2.png', 'Pages-page-002-2.png',
  ]);
  const dimensions = await page.evaluate(async (entries) => {
    return Promise.all(entries.map(async ({ data }) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(data)], { type: 'image/png' }));
      try {
        return [image.width, image.height];
      } finally {
        image.close();
      }
    }));
  }, images);
  expect(dimensions).toEqual([[60, 80], [60, 100], [120, 80], [120, 100]]);
});
