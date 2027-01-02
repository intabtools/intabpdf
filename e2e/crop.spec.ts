import { createCanvas } from '@napi-rs/canvas';
import { expect, test, type Page } from '@playwright/test';
import { PDFDocument, PDFName, degrees, rgb, rectangle, clip, endPath } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';

async function fixture(markedContent?: string) {
  const doc = await PDFDocument.create();
  const p = doc.addPage([300, 600]);
  p.drawText('NOTES', { x: 25, y: 500, size: 18 });
  p.drawText('ANSWERS', { x: 25, y: 100, size: 18 });
  p.drawRectangle({ x: 220, y: 120, width: 40, height: 40, color: rgb(0, 0, 0) });
  if (markedContent) p.node.addContentStream(doc.context.register(doc.context.flateStream(markedContent)));
  const rotated = doc.addPage([400, 300]);
  rotated.setRotation(degrees(90));
  rotated.drawText('MEMO', { x: 24, y: 250, size: 12 });
  doc.addPage([320, 480]).drawText('PAPER', { x: 22, y: 420, size: 12 });
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const choose = (page: Page, name: string) => page.getByRole('radio', { name, exact: true }).click();
async function stage(page: Page, buffer: Buffer, url = '/tool/crop') {
  await page.goto(url);
  await page.locator('.dz input').setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer });
}
async function ready(page: Page) {
  await expect(page.locator('.crop-frame button:not(.crop-move)')).toHaveCount(8);
}
async function save(page: Page) {
  await button(page, 'Crop PDF').click();
  const download = page.waitForEvent('download');
  await button(page, 'Save PDF').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('cropped-notes.pdf');
  const path = test.info().outputPath('cropped.pdf');
  await file.saveAs(path);
  execFileSync('qpdf', ['--check', path]);
  return { path, pdf: await PDFDocument.load(await readFile(path)) };
}

test('range edits, history, independent crops, mixed rotation and saved native pages', async ({ page }) => {
  await stage(page, await fixture());
  await ready(page);
  await expect(button(page, 'Crop PDF')).toBeDisabled();
  await choose(page, 'Selected');
  const range = page.getByLabel('Selected pages');
  await range.fill('2-8');
  await expect(page.getByRole('alert')).toContainText('exceeds');
  await range.fill('2,3');
  await expect(page.getByLabel('Page number')).toHaveValue('2');
  await button(page, 'Top').click();
  await expect(page.locator('.crop-summary')).toContainText('2 of 3 cropped');
  await choose(page, 'Current');
  await button(page, 'Next page').click();
  await button(page, 'Left').click();
  await button(page, 'Reset page').click();
  await expect(page.locator('.crop-summary')).toContainText('1 of 3 cropped');
  await button(page, 'Undo').click();
  await button(page, 'Redo').click();
  await button(page, 'Undo').click();
  await button(page, 'Reset all').click();
  await expect(button(page, 'Crop PDF')).toBeDisabled();
  await button(page, 'Undo').click();
  const { pdf, path } = await save(page);
  expect(pdf.getPages().map((p) => [p.getWidth(), p.getHeight(), p.getRotation().angle])).toEqual([
    [300, 600, 0],
    [200, 300, 90],
    [160, 480, 0],
  ]);
  expect(execFileSync('pdftotext', [path, '-'], { encoding: 'utf8' }).trim().split(/\s+/)).toEqual([
    'NOTES',
    'ANSWERS',
    'MEMO',
    'PAPER',
  ]);
  await button(page, 'Change settings').click();
  await expect(page.locator('.crop-summary')).toContainText('2 of 3 cropped');
  await expect(page.getByLabel('Page number')).toHaveValue('3');
});

test('numeric edits validate, preserve precision and export directly from a focused field', async ({
  page,
}) => {
  await stage(page, await fixture());
  await ready(page);
  await page.getByLabel('Margin units').selectOption('pt');
  const field = page.getByLabel('left margin', { exact: true });
  await field.fill('300');
  await expect(page.getByRole('alert')).toContainText('width');
  await expect(button(page, 'Crop PDF')).toBeDisabled();
  await field.fill('12.75');
  await expect(button(page, 'Crop PDF')).toBeEnabled({ timeout: 1000 });
  const { pdf } = await save(page);
  expect(pdf.getPage(0).getCropBox()).toEqual({ x: 12.75, y: 0, width: 287.25, height: 600 });
});

test('paper size, output preview, cancellation and retry keep the crop and source', async ({ page }) => {
  await stage(page, await fixture());
  await ready(page);
  await button(page, 'Top').click();
  await button(page, 'Preview output').click();
  const paper = page.locator('.crop-paper');
  const ratio = () => paper.evaluate((n) => n.clientWidth / n.clientHeight);
  expect(await ratio()).toBeCloseTo(1, 1);
  await choose(page, 'Keep size');
  expect(await ratio()).toBeCloseTo(0.5, 1);
  await page.evaluate(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest: unknown[]) {
      if (message.operation !== 'compose') return Reflect.apply(post, this, [message, ...rest]);
      Worker.prototype.postMessage = post;
      document.documentElement.dataset.cropping = 'pending';
    };
  });
  await button(page, 'Crop PDF').click();
  await expect(page.locator('html')).toHaveAttribute('data-cropping', 'pending');
  await button(page, 'Cancel processing').click();
  await expect(button(page, 'Top')).toHaveAttribute('aria-pressed', 'true');
  const { pdf, path } = await save(page);
  expect(pdf.getPage(0).getSize()).toEqual({ width: 300, height: 600 });
  expect(execFileSync('pdftotext', [path, '-'], { encoding: 'utf8' }).trim().split(/\s+/)).toEqual([
    'NOTES',
    'MEMO',
    'PAPER',
  ]);
  const image = execFileSync('pdftoppm', ['-singlefile', '-gray', '-r', '72', path]).subarray(-180000);
  expect(image.subarray(0, 90000).some((x) => x < 80)).toBe(true);
  expect(image.subarray(90000).every((x) => x === 255)).toBe(true);
});

test('empty marked content allows Keep size without adding replacement text', async ({ page }) => {
  await stage(page, await fixture('BT 7 Tr ET /Artifact << /ActualText (other) >> BDC EMC'));
  await ready(page);
  await button(page, 'Top').click();
  await choose(page, 'Keep size');
  const { pdf, path } = await save(page);
  expect(pdf.getPage(0).getSize()).toEqual({ width: 300, height: 600 });
  const text = execFileSync('pdftotext', ['-f', '1', '-l', '1', path, '-'], { encoding: 'utf8' });
  expect(text.trim()).toBe('NOTES');
});

test('unsafe placement refuses, then a native tight crop succeeds', async ({ page }) => {
  await stage(page, await fixture('/Span << /ActualText (other) >> BDC 20 20 40 40 re f EMC'));
  await ready(page);
  await button(page, 'Top').click();
  await choose(page, 'Keep size');
  await button(page, 'Crop PDF').click();
  await expect(page.getByRole('alert')).toContainText('replacement text');
  await expect(page.getByRole('alert')).toContainText('Try Fit to crop');
  await button(page, 'Try again').click();
  await choose(page, 'Fit to crop');
  const { pdf } = await save(page);
  expect(pdf.getPage(0).getHeight()).toBe(300);
});

test('restricted permissions, certification and password unlock protect the staged source', async ({
  page,
}) => {
  const plain = await fixture();
  const input = test.info().outputPath('plain.pdf');
  await writeFile(input, plain);
  const encrypt = (restricted: boolean) =>
    execFileSync('qpdf', [
      '--object-streams=disable',
      '--encrypt',
      'test',
      'owner',
      '256',
      ...(restricted ? ['--assemble=n'] : []),
      '--',
      input,
      '-',
    ]);
  await stage(page, encrypt(true));
  await expect(page.getByRole('alert')).toContainText('restricted permissions');
  await expect(page.locator('.crop-frame')).toHaveCount(0);
  const doc = await PDFDocument.load(plain);
  doc.catalog.set(PDFName.of('Perms'), doc.context.obj({}));
  await stage(page, Buffer.from(await doc.save()));
  await ready(page);
  await button(page, 'Left').click();
  await button(page, 'Crop PDF').click();
  await expect(page.getByRole('alert')).toContainText('certified');
  await stage(page, encrypt(false));
  await page.locator('input[type=password]').fill('test');
  await button(page, 'Unlock for editing').click();
  await ready(page);
  await expect(page.getByText('Output will be unencrypted')).toBeVisible();
  await choose(page, 'All');
  await button(page, 'Right').click();
  expect((await save(page)).pdf.getPages().map((p) => p.getWidth())).toEqual([150, 400, 160]);
});

test('drag, keyboard nudges, moving and panning keep zoom separate from geometry', async ({ page }) => {
  await stage(page, await fixture());
  await ready(page);
  await page.getByLabel('Margin units').selectOption('pt');
  const frame = page.locator('.crop-frame');
  const start = (await frame.boundingBox())!;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 4, start.y + start.height / 4, { steps: 8 });
  await page.mouse.up();
  const left = page.getByLabel('left margin', { exact: true });
  expect(Number(await left.inputValue())).toBeCloseTo(75, 0);
  await page.locator('[data-handle=w]').press('ArrowRight');
  expect(Number(await left.inputValue())).toBeCloseTo(76, 0);
  await page.locator('[data-handle=move]').press('Shift+ArrowLeft');
  expect(Number(await left.inputValue())).toBeCloseTo(66, 0);
  await button(page, 'Zoom in').click();
  await button(page, 'Pan page').click();
  const before = (await page.locator('.crop-paper').boundingBox())!;
  await page.mouse.move(before.x + 100, before.y + 160);
  await page.mouse.down();
  await page.mouse.move(before.x + 100, before.y + 200);
  await page.mouse.up();
  expect((await page.locator('.crop-paper').boundingBox())!.y).toBeGreaterThan(before.y + 20);
  await button(page, 'Fit page').click();
  expect(Number(await left.inputValue())).toBeCloseTo(66, 0);
});

test.describe('mobile crop', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 660 } });
  test('compact controls, touch drag, cancelled gesture and pinch preserve the document', async ({
    page,
  }) => {
    await stage(page, await fixture(), '/tool/crop?platform=android');
    await ready(page);
    const header = page.locator('.crop-nav');
    expect(await header.evaluate((n) => n.clientHeight)).toBeLessThan(65);
    expect(await page.locator('.crop-view').evaluate((n) => n.clientHeight)).toBeLessThan(65);
    const session = await page.context().newCDPSession(page);
    const handle = page.locator('[data-handle=n]');
    await handle.scrollIntoViewIfNeeded();
    const box = (await handle.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    const touch = (
      type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
      touchPoints: { x: number; y: number }[],
    ) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
    const pos = await page.locator('.crop-stage').boundingBox();
    await touch('touchStart', [{ x, y }]);
    await touch('touchMove', [{ x, y: y + 45 }]);
    await touch('touchCancel', []);
    await expect(button(page, 'Undo')).toBeDisabled();
    await touch('touchStart', [{ x, y }]);
    await touch('touchMove', [{ x, y: y + 45 }]);
    await touch('touchEnd', []);
    await expect(button(page, 'Undo')).toBeEnabled();
    const margin = await page.getByLabel('top margin', { exact: true }).inputValue();
    expect(Number(margin)).toBeGreaterThan(0);
    await touch('touchStart', [
      { x: x - 28, y: y + 90 },
      { x: x + 28, y: y + 90 },
    ]);
    await touch('touchMove', [
      { x: x - 52, y: y + 90 },
      { x: x + 52, y: y + 90 },
    ]);
    await touch('touchEnd', []);
    await expect(button(page, 'Fit page')).not.toHaveText('100%');
    expect(await page.getByLabel('top margin', { exact: true }).inputValue()).toBe(margin);
    expect((await page.locator('.crop-stage').boundingBox())!.y).toBe(pos!.y);
    expect(await page.evaluate(() => visualViewport?.scale)).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });
});

test('scanned notes keep the original image bytes and the retained pixels on the original sheet', async ({
  page,
}) => {
  const doc = await PDFDocument.create();
  const canvas = createCanvas(600, 800),
    ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, 600, 800);
  ctx.fillStyle = 'black';
  ctx.font = 'bold 25px sans-serif';
  ctx.fillText('Exam paper', 50, 65);
  ctx.fillText('Answer key', 350, 65);
  for (let row = 0; row < 12; row++) ctx.fillRect(30, 100 + row * 40, 520, 3);
  const jpeg = canvas.toBuffer('image/jpeg', 90);
  const img = await doc.embedJpg(jpeg);
  doc.addPage([300, 400]).drawImage(img, { x: 0, y: 0, width: 300, height: 400 });
  const input = Buffer.from(await doc.save());
  await stage(page, input);
  await ready(page);
  await button(page, 'Left').click();
  await choose(page, 'Keep size');
  const { path } = await save(page);
  const output = await readFile(path);
  expect(output.includes(jpeg)).toBe(true);
  // Poppler antialiases the vector clip even at an integral pixel edge.
  // Check every pixel against a direct PDF clip with normal antialiasing,
  // then check the exact hard edge against the unmodified source as well.
  const control = await PDFDocument.create();
  const sheet = control.addPage([300, 400]);
  sheet.pushOperators(rectangle(0, 0, 150, 400), clip(), endPath());
  sheet.drawImage(await control.embedJpg(jpeg), { x: 0, y: 0, width: 300, height: 400 });
  const pixels = (bytes: Buffer, antialias = 'no') =>
    execFileSync('pdftoppm', ['-aaVector', antialias, '-singlefile', '-gray', '-r', '144', '-'], {
      input: bytes,
    }).subarray(-600 * 800);
  expect(pixels(output, 'yes').equals(pixels(Buffer.from(await control.save()), 'yes'))).toBe(true);
  const expected = pixels(input);
  for (let row = 0; row < 800; row++) expected.fill(255, row * 600 + 300, row * 600 + 600);
  expect(pixels(output).equals(expected)).toBe(true);
});
