import { readFile } from 'node:fs/promises';
import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

test('multi-image preview, reorder, rotation, overrides and overflow agree with exported sheets', async ({
  page,
}) => {
  const files = Array.from({ length: 7 }, (_, i) => {
    const canvas = createCanvas(i < 4 ? 48 : 96, i < 4 ? 96 : 48);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgb(' + i * 32 + ',100,50)';
    ctx.fillRect(0, 0, 96, 96);
    return { name: 'shot-' + i + '.png', mimeType: 'image/png', buffer: canvas.encodeSync('png') };
  });
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/tool/images-to-pdf?platform=web&shell=web');
  await page.locator('.dz input').setInputFiles(files);
  const radio = (name: string) => page.getByRole('radio', { name, exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(radio('1')).toHaveAttribute('aria-checked', 'true');
  expect(await page.locator('.intab-toast').count()).toBe(0);
  await radio('Letter').click();
  await radio('2').click();
  await expect(page.getByText('Page 1 of 4', { exact: true })).toBeVisible();
  await radio('Fit to photo (Natural)').click();
  await expect(page.getByRole('region', { name: 'Layout preview' })).toHaveCount(0);
  await radio('Legal').click();
  await radio('Auto').click();
  await radio('6').click();
  await radio('Vertical').click();
  await radio('18 pt').click();
  const preview = page.getByRole('region', { name: 'Layout preview' });
  await expect(preview.getByRole('img')).toHaveCount(6);
  await expect(preview.getByText('Page 1 of 2')).toBeVisible();
  await expect(radio('Auto (portrait)')).toBeVisible();
  await button('Rotate shot-0.png 90 degrees').click();
  await expect(radio('Auto (landscape)')).toBeVisible();
  await button('Move shot-1.png up').click();
  await expect(preview.getByRole('img').first()).toHaveAttribute('alt', 'shot-1.png');
  await radio('4').click();
  await preview.getByRole('combobox').selectOption('2');
  await expect(preview.getByText('Page 1 of 3')).toBeVisible();
  await expect(preview.getByRole('img')).toHaveCount(2);
  await button('Next preview page').click();
  await expect(preview.getByRole('img')).toHaveCount(4);
  await button('Next preview page').click();
  await expect(preview.getByRole('img')).toHaveCount(1);
  await expect(preview.getByRole('img')).toHaveAttribute('src', /^blob:/);
  await expect(button('Next preview page')).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await button('Create PDF from 7 photos').click();
  const download = page.waitForEvent('download');
  await button('Save PDF').click();
  const pdf = await PDFDocument.load(await readFile(await (await download).path()));
  await expect(page.locator('.intab-toast')).toContainText('Download started');
  expect(pdf.getPages().map((p) => p.node.normalizedEntries().XObject.keys().length)).toEqual([
    2, 4, 1,
  ]);
  expect(pdf.getPage(0).getSize()).toEqual({ width: 1008, height: 612 });
});
