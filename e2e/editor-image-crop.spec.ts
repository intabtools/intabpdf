import { expect, test } from '@playwright/test';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import fs from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';

async function samplePdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawText('Crop Acceptance Page', { x: 60, y: 760, size: 18 });
  return {
    name: 'crop-test.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await doc.save()),
  };
}

function sampleImage() {
  const canvas = createCanvas(240, 160);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#2563eb';
  ctx.fillRect(0, 0, 120, 80);
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(120, 0, 120, 80);
  ctx.fillStyle = '#16a34a';
  ctx.fillRect(0, 80, 120, 80);
  ctx.fillStyle = '#eab308';
  ctx.fillRect(120, 80, 120, 80);
  return {
    name: 'quadrants.png',
    mimeType: 'image/png',
    buffer: canvas.encodeSync('png'),
  };
}

const SHOT_DIR = path.resolve('scratch/ui-p4-crop');

test('reversible image crop supports handles, undo/redo, cancel, reset, and mobile entry', async ({ page, browser }) => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/editor');
  await page.evaluate(() => localStorage.setItem('intab.theme', 'dark'));
  await page.reload();
  await page.locator('.ed input[type=file]').first().setInputFiles(await samplePdf());

  // Insert a 4-quadrant test image
  await page.getByRole('button', { name: 'Insert image' }).click();
  await page.locator('.ed-media input[type=file]').setInputFiles(sampleImage());
  await page.getByRole('button', { name: 'Crop image' }).waitFor();

  // Enter crop mode via explicit inspector button
  await page.getByRole('button', { name: 'Crop image' }).click();
  const overlay = page.locator('[data-crop-overlay]');
  await expect(overlay).toBeVisible();
  for (const h of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
    await expect(overlay.locator(`[data-crop-handle="${h}"]`)).toBeVisible();
  }

  // Drag bottom-right corner inward
  const seHandle = overlay.locator('[data-crop-handle="se"]');
  const box = (await seHandle.boundingBox())!;
  const beforeFrame = (await overlay.locator('[data-crop-frame="true"]').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 48, box.y + box.height / 2 - 36, { steps: 4 });
  await page.mouse.up();
  const afterFrame = (await overlay.locator('[data-crop-frame="true"]').boundingBox())!;
  expect(afterFrame.width).toBeLessThan(beforeFrame.width - 10);
  expect(afterFrame.height).toBeLessThan(beforeFrame.height - 10);

  // Capture crop mode screenshot
  await page.screenshot({ path: path.join(SHOT_DIR, 'crop-mode-desktop.png') });

  // Commit as one undoable action
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(overlay).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reset crop' })).toBeVisible();
  await page.screenshot({ path: path.join(SHOT_DIR, 'crop-applied-desktop.png') });

  // Single Undo restores uncropped image (Reset crop disappears)
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: 'Reset crop' })).toHaveCount(0);

  // Redo restores cropped image
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(page.getByRole('button', { name: 'Reset crop' })).toBeVisible();

  // Re-enter crop mode and cancel with Escape
  await page.getByRole('button', { name: 'Crop image' }).click();
  await expect(overlay).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reset crop' })).toBeVisible();

  // Reset crop restores full image
  await page.getByRole('button', { name: 'Reset crop' }).click();
  await expect(page.getByRole('button', { name: 'Reset crop' })).toHaveCount(0);

  // Mobile explicit Crop image entry point without double-tap
  const mobCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const mob = await mobCtx.newPage();
  await mob.goto('/editor');
  await mob.evaluate(() => localStorage.setItem('intab.theme', 'light'));
  await mob.reload();
  await mob.locator('.ed input[type=file]').first().setInputFiles(await samplePdf());
  await mob.getByRole('button', { name: 'Insert image' }).click();
  await mob.locator('.ed-media input[type=file]').setInputFiles(sampleImage());
  await mob.getByRole('button', { name: 'Properties' }).waitFor();
  await mob.getByRole('button', { name: 'Properties' }).click();
  await mob.getByRole('button', { name: 'Crop image' }).click();
  await expect(mob.locator('[data-crop-overlay]')).toBeVisible();
  await expect(mob.getByRole('toolbar', { name: 'Crop image controls' })).toBeVisible();
  await mob.screenshot({ path: path.join(SHOT_DIR, 'crop-mode-mobile.png') });
  await mobCtx.close();
});

test('JPEG cropped plain PDF export materializes only visible blue pixels and keeps session intact', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/editor');
  await page.locator('.ed input[type=file]').first().setInputFiles(await samplePdf());

  // Build a real 240x160 4-quadrant JPEG (TL blue, TR red, BL green, BR yellow)
  const canvas = createCanvas(240, 160);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#2563eb';
  ctx.fillRect(0, 0, 120, 80);
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(120, 0, 120, 80);
  ctx.fillStyle = '#16a34a';
  ctx.fillRect(0, 80, 120, 80);
  ctx.fillStyle = '#eab308';
  ctx.fillRect(120, 80, 120, 80);
  const jpegBytes = canvas.encodeSync('jpeg', 92);

  await page.getByRole('button', { name: 'Insert image' }).click();
  await page.locator('.ed-media input[type=file]').setInputFiles({
    name: 'quadrants.jpg',
    mimeType: 'image/jpeg',
    buffer: jpegBytes,
  });
  await page.getByRole('button', { name: 'Crop image' }).waitFor();

  // Crop strictly inside the top-left blue quadrant by dragging right and bottom handles inward
  await page.getByRole('button', { name: 'Crop image' }).click();
  const overlay = page.locator('[data-crop-overlay]');
  await expect(overlay).toBeVisible();
  const frame = (await overlay.locator('[data-crop-frame="true"]').boundingBox())!;

  const se = (await overlay.locator('[data-crop-handle="se"]').boundingBox())!;
  await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2);
  await page.mouse.down();
  // Move >60% inward so right (red) and bottom (green/yellow) quadrants are completely excluded
  await page.mouse.move(frame.x + frame.width * 0.35, frame.y + frame.height * 0.35, { steps: 6 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: 'Reset crop' })).toBeVisible();

  // Export plain PDF and inspect actual embedded image bytes
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export plain PDF' }).click();
  const download = await downloadPromise;
  const dlPath = await download.path();
  expect(dlPath).toBeTruthy();
  const exported = fs.readFileSync(dlPath!);

  const doc = await PDFDocument.load(exported);
  const embedded: { width: number; height: number; rgb: Buffer }[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    if (obj.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
    if (obj.dict.get(PDFName.of('ColorSpace')) !== PDFName.of('DeviceRGB')) continue;
    const width = Number(obj.dict.get(PDFName.of('Width')));
    const height = Number(obj.dict.get(PDFName.of('Height')));
    expect(obj.dict.get(PDFName.of('Filter'))).toBe(PDFName.of('FlateDecode'));
    const rgb = inflateSync(Buffer.from(obj.contents));
    embedded.push({ width, height, rgb });
  }
  expect(embedded).toHaveLength(1);
  // Dimensions must reflect cropped sub-region, not full 240x160 JPEG
  expect(embedded[0].width).toBeLessThan(120);
  expect(embedded[0].height).toBeLessThan(80);
  expect(embedded[0].rgb.length).toBe(embedded[0].width * embedded[0].height * 3);

  // Every embedded pixel must be blue-dominant (tolerance for original JPEG encoding)
  for (let i = 0; i < embedded[0].rgb.length; i += 3) {
    const r = embedded[0].rgb[i];
    const g = embedded[0].rgb[i + 1];
    const b = embedded[0].rgb[i + 2];
    expect(b).toBeGreaterThan(150);
    expect(r).toBeLessThan(100);
    expect(g).toBeLessThan(155);
  }

  // Active Editor session remains intact with reversible Reset crop available
  await expect(page.getByRole('button', { name: 'Reset crop' })).toBeVisible();
});
