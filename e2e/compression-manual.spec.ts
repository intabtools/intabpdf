import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import fs from 'node:fs';
import path from 'node:path';

async function samplePdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 560]);
  page.drawText('Manual Compression Sample', { x: 40, y: 480, size: 18 });
  return {
    name: 'compress-manual.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await doc.save()),
  };
}

const SHOT_DIR = path.resolve('scratch/ui-p8-compress');

test('image-only Manual mode supports DPI/quality, preserves consent, and omits target messages', async ({
  page,
}) => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/tool/compress?platform=web');
  await page.evaluate(() => localStorage.setItem('intab.theme', 'dark'));
  await page.reload();
  await page.locator('.dz input[type=file]').first().setInputFiles(await samplePdf());

  // Text-preserving compression is default
  await expect(page.getByRole('button', { name: 'Preserve text' })).toHaveAttribute('aria-pressed', 'true');

  // Switch to image-only mode -> Target size is default method
  await page.getByRole('button', { name: 'Image-only (advanced)' }).click();
  await expect(page.getByRole('radio', { name: 'Target size' })).toBeChecked();
  await expect(page.getByRole('switch', { name: 'Allow extreme compression' })).toBeVisible();

  // Check consent, then switch to Manual -> consent MUST reset
  const consent = page.getByRole('checkbox');
  await consent.check();
  await expect(consent).toBeChecked();
  await page.getByRole('radio', { name: 'Manual' }).click();
  await expect(consent).not.toBeChecked();
  await expect(page.getByRole('switch', { name: 'Allow extreme compression' })).toHaveCount(0);

  // Default Manual settings: 150 DPI, 80% JPEG quality
  await expect(page.getByRole('radio', { name: '150' })).toBeChecked();
  await expect(page.getByLabel('JPEG quality')).toHaveValue('80');

  // Change quality to 65%, switch to monochrome (hides slider), switch back (restores 65%)
  await page.getByLabel('JPEG quality').fill('65');
  await expect(page.getByText('65%')).toBeVisible();
  await page.getByRole('combobox', { name: 'Color mode' }).click();
  await page.getByRole('option', { name: /Black & white/i }).click();
  await expect(page.getByLabel('JPEG quality')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Color mode' }).click();
  await page.getByRole('option', { name: 'Color', exact: true }).click();
  await expect(page.getByLabel('JPEG quality')).toHaveValue('65');

  // Select 100 DPI & capture dark desktop screenshot
  await page.getByRole('radio', { name: '100' }).click();
  await page.screenshot({ path: path.join(SHOT_DIR, 'compress-manual-dark-desktop.png') });

  // Verify consent required before running
  const runBtn = page.getByRole('button', { name: /Create image-only PDF/i });
  await expect(runBtn).toBeDisabled();
  await consent.check();
  await expect(runBtn).toBeEnabled();

  // Run Manual compression and confirm real output + NO target-achievement message
  await runBtn.click();
  await expect(page.getByText(/100 DPI/)).toBeVisible();
  await expect(page.getByText(/JPEG 65%/)).toBeVisible();
  await expect(page.getByText(/Target met|Target not reached/i)).toHaveCount(0);

  // Mobile light screenshot check
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => localStorage.setItem('intab.theme', 'light'));
  await page.reload();
  await page.locator('.dz input[type=file]').first().setInputFiles(await samplePdf());
  await page.getByRole('button', { name: 'Image-only (advanced)' }).click();
  await page.getByRole('radio', { name: 'Manual' }).click();
  await expect(page.getByLabel('JPEG quality')).toBeVisible();
  await page.screenshot({ path: path.join(SHOT_DIR, 'compress-manual-light-mobile.png') });
});
