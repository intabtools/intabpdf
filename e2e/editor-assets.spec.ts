import { test, expect } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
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
        await expect(button('Add rectangle').first()).toBeEnabled();
        if (touch) {
          await tap('More actions');
          await p.getByRole('menuitem', { name: 'Insert image' }).tap();
        } else await tap('Insert image');
        const c = createCanvas(60, 30);
        c.getContext('2d').fillRect(20, 0, 20, 30);
        await p
          .locator('.ed-media input[type=file]')
          .setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: c.encodeSync('png') });
        const images = p.locator('image[data-object-id]');
        await expect(images).toHaveCount(1);
        await expect(images.first()).toHaveAttribute('href', /^blob:/);
        await tap('More actions');
        await p.getByRole('menuitem', { name: 'Insert visual signature' }).click();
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
  await click('More actions');
  await page.getByRole('menuitem', { name: 'Insert visual signature' }).click();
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
