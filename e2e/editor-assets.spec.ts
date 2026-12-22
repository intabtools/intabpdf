import { test, expect } from '@playwright/test';
import { PDFDocument, degrees } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { readFile } from 'node:fs/promises';

for (const touch of [false, true])
  test(
    'insert images and visual signatures with undo and reopen ' + (touch ? 'touch' : 'desktop'),
    async ({ browser }) => {
      const p = await browser.newPage({
        hasTouch: touch,
        viewport: touch ? { width: 390, height: 844 } : { width: 1024, height: 768 },
      });
      const button = (name: string) => p.getByRole('button', { name, exact: true });
      const tap = async (name: string) => (touch ? button(name).tap() : button(name).click());
      const pdf = await PDFDocument.create();
      pdf.addPage([500, 500]);
      const open = async (buffer: Buffer) => {
        await p.goto('/editor?platform=' + (touch ? 'android' : 'electron'));
        await p
          .locator('.ed-start input[type=file]')
          .first()
          .setInputFiles({ name: 'photo.pdf', mimeType: 'application/pdf', buffer });
      };
      try {
        await open(Buffer.from(await pdf.save()));
        await expect(button('Shapes').first()).toBeEnabled();
        await tap('Insert image');
        const c = createCanvas(60, 30);
        c.getContext('2d').fillRect(20, 0, 20, 30);
        await p
          .locator('.ed-media input[type=file]')
          .setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: c.encodeSync('png') });
        const images = p.locator('image[data-object-id]');
        await expect(images).toHaveCount(1);
        await expect(images.first()).toHaveAttribute('href', /^blob:/);
        await tap('Insert visual signature');
        await p.getByLabel('Type a signature').fill('Sample');
        await tap('Insert typed signature');
        await expect(images).toHaveCount(2);
        await tap('Undo');
        await expect(images).toHaveCount(1);
        await tap('Redo');
        await expect(images).toHaveCount(2);
        if (!touch) {
          await images.last().click();
          await p.keyboard.press('Control+d');
          await expect(images).toHaveCount(3);
          const downloading = p.waitForEvent('download');
          await tap('Save PDF');
          const data = await readFile(await (await downloading).path());
          await tap('Close');
          await tap('Discard changes');
          await open(data);
          await expect(images).toHaveCount(3);
          await expect(images.last()).toHaveAttribute('href', /^blob:/);
        }
      } finally {
        await p.close();
      }
    },
  );

test('tracking and freehand signature keep editable state after an invalid image', async ({ page }) => {
  const pdf = await PDFDocument.create();
  pdf.addPage([620, 680]);
  await page.goto('/editor?platform=electron');
  await page
    .locator('.ed-start input[type=file]')
    .first()
    .setInputFiles({
      name: 'sample.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await pdf.save()),
    });
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Insert image');
  await page.locator('.ed-media input[type=file]').setInputFiles({
    name: 'bad.png',
    mimeType: 'image/png',
    buffer: Buffer.from('bad'),
  });
  await expect(page.locator('.ed-media [role=alert]')).toBeVisible();
  await page.keyboard.press('Escape');
  await click('Add text');
  await page.getByLabel('Inline text editor').fill('Track');
  await page.getByLabel('Inline text editor').blur();
  const spacing = page.getByLabel('Character spacing (pt)');
  await spacing.fill('1.5');
  await spacing.blur();
  await expect(page.locator('text[letter-spacing="1.5"]')).toHaveText('Track');
  await click('Insert visual signature');
  const pad = (await page.locator('.ed-media canvas').boundingBox())!;
  await page.mouse.move(pad.x + 10, pad.y + 20);
  await page.mouse.down();
  await page.mouse.move(pad.x + 90, pad.y + 50, { steps: 6 });
  await page.mouse.up();
  await click('Insert drawing');
  const image = page.locator('image[data-object-id]');
  await expect(image).toHaveCount(1);
  const initial = await image.getAttribute('transform');
  const box = (await image.boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 18);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 48, { steps: 5 });
  await page.mouse.up();
  await expect(image).not.toHaveAttribute('transform', initial!);
  await click('Undo');
  await expect(image).toHaveAttribute('transform', initial!);
});

test('Liberation Sans preview, unsupported draft protection and Unicode PDF reopen', async ({ page }) => {
  const doc = await PDFDocument.create();
  doc.addPage([460, 620]);
  const open = async (buffer: Buffer) => {
    await page.goto('/editor');
    await page.locator('.ed-start input[type=file]').first()
      .setInputFiles({ name: 'font.pdf', mimeType: 'application/pdf', buffer });
  };
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await open(Buffer.from(await doc.save()));
  await button('Add text').first().click();
  await page.getByLabel('Inline text editor').press('Control+Enter');
  await page.getByLabel('Text content').fill('Москва');
  await expect(page.getByRole('alert')).toContainText('Unsupported character');
  await page.getByLabel('Font', { exact: true }).selectOption('liberation');
  await expect(page.getByLabel('Text content')).toHaveValue('Москва');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('Liberation Sans 2.1.5 · License')).toBeVisible();
  expect(await page.evaluate(() => Array.from(document.fonts)
    .filter(f => f.family === 'InTabLiberation215' && f.status === 'loaded').length)).toBe(4);
  await button('Bold').click();
  await button('Italic').click();
  const draft = page.getByLabel('Text content');
  await draft.fill('漢');
  await expect(page.getByRole('alert')).toContainText('Unsupported character');
  await expect(button('Save PDF')).toBeDisabled();
  const sample = 'Café Αθήνα';
  await draft.fill(sample);
  await draft.blur();
  const preview = page.locator('svg text').filter({ hasText: sample });
  await expect(preview).toHaveCSS('font-family', 'InTabLiberation215');
  await expect(preview).toHaveCSS('font-weight', '700');
  await expect(preview).toHaveCSS('font-style', 'italic');
  await expect(preview).toHaveAttribute('textLength', /^\d/);
  const downloading = page.waitForEvent('download');
  await button('Save PDF').click();
  const bytes = await readFile(await (await downloading).path());
  await button('Close').click();
  await button('Discard changes').click();
  await open(bytes);
  await expect(preview).toHaveCSS('font-family', 'InTabLiberation215');
  await expect(preview).toHaveCSS('font-style', 'italic');
});

test('image dimensions, rotated handles, replacement and signature layers survive history and reopen', async ({ page }) => {
  const pdf = await PDFDocument.create();
  pdf.addPage([640, 640]);
  const open = async (buffer: Buffer) => {
    await page.goto('/editor?platform=web&shell=web');
    await page.locator('.ed-start input[type=file]').first()
      .setInputFiles({ name: 'image.pdf', mimeType: 'application/pdf', buffer });
  };
  await open(Buffer.from(await pdf.save()));
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const insert = async (name: string, w: number, h: number) => {
    await button(name).click();
    const canvas = createCanvas(w, h);
    canvas.getContext('2d').fillRect(0, 0, w, h);
    await page.locator('.ed-media input[type=file]').setInputFiles({
      name: 'stamp.png', mimeType: 'image/png', buffer: canvas.encodeSync('png'),
    });
    await expect(page.locator('.ed-media')).toHaveCount(0);
  };
  await insert('Insert image', 60, 30);
  const images = page.locator('image[data-object-id]');
  const width = page.getByLabel('Width (pt)', { exact: true });
  const height = page.getByLabel('Height (pt)', { exact: true });
  const lock = button('Lock aspect ratio');
  const size = async (w: number, h: number) => {
    await expect(width).toHaveValue(String(w));
    await expect(height).toHaveValue(String(h));
    await expect(images.last()).toHaveAttribute('width', String(w));
    await expect(images.last()).toHaveAttribute('height', String(h));
  };
  await expect(lock).toHaveAttribute('aria-pressed', 'true');
  await width.fill('1');
  await width.press('Enter');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await size(16, 8);
  await lock.click();
  await width.fill('1');
  await width.blur();
  await size(8, 8);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await width.fill('16');
  await width.blur();
  await lock.click();
  await width.fill('240');
  await expect(width).toBeFocused();
  await size(240, 120);
  await width.press('Tab');
  await expect(height).toBeFocused();
  await size(240, 120);
  await height.fill('90');
  await expect(height).toBeFocused();
  await size(180, 90);
  await height.press('Enter');
  await size(180, 90);
  await lock.click();
  await expect(lock).toContainText('unlocked');
  for (const bad of ['0', '-1', '', '1e12']) {
    await width.fill(bad);
    await width.press('Enter');
    await expect(page.getByRole('alert')).toBeVisible();
    await size(180, 90);
  }
  await width.fill('160.125');
  await width.blur();
  await height.fill('100');
  await height.blur();
  await expect(images).toHaveAttribute('width', '160.125');
  await width.fill('160');
  await width.blur();
  await lock.click();
  await size(160, 100);
  await height.fill('125');
  await height.press('Enter');
  await size(200, 125);
  await button('Undo').click();
  await size(160, 100);
  await button('Redo').click();
  await size(200, 125);
  await lock.click();
  await page.getByText('Position and rotation', { exact: true }).click();
  await page.getByLabel('Rotation (°)').fill('90');
  await expect(page.getByLabel('Rotation (°)')).toBeFocused();
  await expect(images).toHaveAttribute('transform', /rotate\(90\)/);
  await button('Apply').click();
  await page.getByLabel('Zoom', { exact: true }).selectOption('1.375');
  await expect(page.locator('[data-handle]')).toHaveCount(8);
  const drag = async (id: string, dx: number, dy: number) => {
    const handle = page.locator('[data-handle=' + id + '] rect');
    const r = (await handle.boundingBox())!;
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await page.mouse.up();
  };
  await drag('e', 11, 22);
  await size(216, 125);
  await drag('s', -22, 11);
  await size(216, 141);
  await drag('se', -11, 22);
  await size(232, 149);
  await button('Undo').click();
  await size(216, 141);
  await button('Redo').click();
  await size(232, 149);
  await page.getByLabel('Opacity (%)').press('ArrowLeft');
  await expect(images).not.toHaveAttribute('opacity', '1');
  const transform = await images.getAttribute('transform');
  await insert('Replace image', 40, 40);
  await size(149, 149);
  await expect(images).toHaveAttribute('transform', transform!);
  await button('Undo').click();
  await size(232, 149);
  await insert('Insert visual signature', 32, 16);
  await expect(button('Replace signature')).toBeVisible();
  await width.fill('144');
  await expect(width).toBeFocused();
  await size(144, 72);
  await width.press('Enter');
  await size(144, 72);
  await page.getByText('Position and rotation', { exact: true }).click();
  await button('Rotate +15 degrees').click();
  await page.getByLabel('Opacity (%)').press('ArrowLeft');
  await page.locator('.ed-paper svg').press('Control+d');
  await expect(images).toHaveCount(3);
  await page.keyboard.press('Delete');
  await expect(images).toHaveCount(2);
  await button('Undo').click();
  await expect(images).toHaveCount(3);
  await button('Redo').click();
  await expect(images).toHaveCount(2);
  await images.last().click();
  await page.keyboard.press('Control+[');
  await expect(images.first()).toHaveAttribute('width', '144');
  const snapshot = () => images.evaluateAll(list => list.map(el =>
    ['width', 'height', 'opacity', 'transform'].map(key => el.getAttribute(key))));
  const before = await snapshot();
  const download = page.waitForEvent('download');
  await button('Save PDF').click();
  const saved = await readFile(await (await download).path());
  await button('Close').click();
  await button('Discard changes').click();
  await open(saved);
  await expect.poll(snapshot).toEqual(before);
  await images.last().click();
  await expect(lock).toHaveAttribute('aria-pressed', 'false');
});

for (const touch of [false, true]) {
  test('place image and stamp in scrolled, rotated viewport ' + (touch ? 'touch' : 'web'), async ({ browser }) => {
    const page = await browser.newPage({
      hasTouch: touch, isMobile: touch,
      viewport: touch ? { width: 360, height: 740 } : { width: 1120, height: 760 },
    });
    try {
      const pdf = await PDFDocument.create();
      pdf.addPage([760, 640]).setRotation(degrees(90));
      await page.goto('/editor?platform=' + (touch ? 'android' : 'web'));
      await page.locator('.ed-start input[type=file]').first().setInputFiles({
        name: 'rotated.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()),
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const press = (name: string) => touch ? button(name).tap() : button(name).click();
      const viewport = page.locator('.ed-viewport');
      await expect(button('Insert image')).toBeEnabled();
      await page.getByLabel('Zoom', { exact: true }).selectOption('4');
      const images = page.locator('image[data-object-id]');
      const centered = async () => {
        const view = (await viewport.boundingBox())!;
        const paper = (await page.locator('.ed-paper').boundingBox())!;
        const image = (await images.last().boundingBox())!;
        for (const [pos, dimension] of [['x', 'width'], ['y', 'height']] as const) {
          const start = Math.max(view[pos], paper[pos]);
          const end = Math.min(view[pos] + view[dimension], paper[pos] + paper[dimension]);
          expect(image[pos]).toBeGreaterThanOrEqual(start);
          expect(image[pos] + image[dimension]).toBeLessThanOrEqual(end);
          expect(Math.abs(image[pos] * 2 + image[dimension] - start - end)).toBeLessThan(1);
        }
      };
      if (touch) {
        await press('Shapes');
        const arrow = page.getByRole('menuitemradio', { name: 'Arrow' });
        await expect(arrow).toBeInViewport();
        await page.setViewportSize({ width: 740, height: 360 });
        await expect(button('Next page')).toBeVisible();
        await expect(arrow).toBeInViewport();
        await press('Shapes');
        await expect(arrow).toBeHidden();
      }
      await viewport.evaluate(el => { el.scrollTop = 268; el.scrollLeft = 300; });
      await press('Insert visual signature');
      await page.getByLabel('Type a signature').fill('Test');
      await press('Insert typed signature');
      await expect(images).toHaveCount(1);
      await centered();
      if (touch) await page.setViewportSize({ width: 360, height: 740 });
      await viewport.evaluate(el => { el.scrollTop = el.scrollHeight; el.scrollLeft = el.scrollWidth; });
      await press('Insert image');
      const canvas = createCanvas(60, 30);
      canvas.getContext('2d').fillRect(0, 0, 60, 30);
      await page.locator('.ed-media input[type=file]').setInputFiles({
        name: 'sample.png', mimeType: 'image/png', buffer: canvas.encodeSync('png'),
      });
      await expect(images).toHaveCount(2);
      await centered();
      if (touch) {
        await press('Properties');
        await press('Lock aspect ratio');
        const field = page.getByLabel('Height (pt)', { exact: true });
        await expect(field).toHaveAttribute('inputmode', 'decimal');
        await field.fill('24.5');
        await expect(field).toBeFocused();
        await expect(images.last()).toHaveAttribute('height', '24.5');
        await field.press('Enter');
        await expect(images.last()).toHaveAttribute('height', '24.5');
        await press('Done');
        const handle = (await page.locator('[data-handle=e] rect').boundingBox())!;
        const cdp = await page.context().newCDPSession(page);
        const point = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
        const initial = Number(await images.last().getAttribute('width'));
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, x: point.x + 24 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await expect.poll(async () => Number(await images.last().getAttribute('width'))).toBeCloseTo(initial + 6, 1);
        await expect(images.last()).toHaveAttribute('height', '24.5');
      }
    } finally {
      await page.close();
    }
  });
}
