import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createCanvas } from '@napi-rs/canvas';
import { expect, test } from '@playwright/test';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';

test.use({ viewport: { width: 390, height: 700 }, hasTouch: true });

test('two-row header follows scroll direction without moving content or hiding keyboard focus', async ({ page }) => {
  await page.goto('/');
  const shell = page.locator('.wscroll');
  const header = page.locator('.wh');
  const nav = header.locator('nav');
  const card = page.locator('.tc').first();
  await expect(card).toBeVisible();
  const scroll = async (top: number) => shell.evaluate(async (el, y) => {
    el.scrollTop = y;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return el.scrollTop;
  }, top);
  const initial = (await card.boundingBox())!;
  await scroll(180);
  await expect(nav).toHaveAttribute('inert', '');
  expect((await card.boundingBox())!.y).toBeCloseTo(initial.y - 180, 1);
  await scroll(174);
  await expect(nav).toHaveAttribute('inert', '');
  await scroll(150);
  await expect(nav).not.toHaveAttribute('inert');
  for (const y of [158, 166, 174, 182]) await scroll(y);
  await expect(nav).toHaveAttribute('inert', '');
  await expect(header.locator('.wsi')).toBeInViewport();
  await header.locator('.wlogo').focus();
  await page.keyboard.press('Tab');
  await expect(nav.getByText('Tools', { exact: true })).toBeFocused();
  await expect(nav).not.toHaveAttribute('inert');
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Search tools' });
  await expect(dialog.locator('input')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(nav.getByText('Tools', { exact: true })).toBeFocused();
  await scroll(0);
  await expect(nav).not.toHaveAttribute('inert');
  await page.setViewportSize({ width: 1280, height: 600 });
  await scroll(250);
  await expect(nav).not.toHaveAttribute('inert');
});

test('touch hover cannot lift a card, and short viewports keep edited fields below the header', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('.tc').first();
  await page.mouse.move(110, (await card.boundingBox())!.y + 40);
  await expect(card).toHaveCSS('transform', 'none');
  await page.goto('/tool/merge');
  await page.locator('.dz input').setInputFiles(['e2e/fixtures/sample.pdf', 'e2e/fixtures/sample.pdf']);
  const name = page.getByRole('textbox', { name: 'Output file name' });
  await name.focus();
  await page.setViewportSize({ width: 390, height: 355 });
  await expect.poll(async () => name.evaluate(e => {
    const r = e.getBoundingClientRect();
    return r.top >= document.querySelector('.wh')!.getBoundingClientRect().bottom && r.bottom <= innerHeight;
  })).toBe(true);
  await page.setViewportSize({ width: 390, height: 700 });
  await page.locator('.tp button.cta').last().click();
  await expect(page.locator('.done')).toBeFocused();
  await expect(page.locator('.wscroll')).toHaveJSProperty('scrollTop', 0);
  await expect(page.locator('.bc')).toBeInViewport();
  await expect(page.locator('.done button.cta').first()).toBeInViewport();
});

test('opaque Android surfaces and a reduced-transparency dropdown retain the original scanner geometry', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-reduced-transparency', value: 'reduce' },
    { name: 'prefers-reduced-motion', value: 'reduce' },
    { name: 'prefers-color-scheme', value: 'dark' },
  ] });
  await page.goto('/');
  await expect(page.locator('.wh')).toHaveCSS('backdrop-filter', 'none');
  await page.locator('.wscroll').evaluate(e => e.scrollTop = 220);
  await expect(page.locator('.wh')).toHaveAttribute('data-compact', '');
  await expect(page.locator('.wh')).toHaveCSS('transition-duration', '0.001s');
  await page.goto('/?platform=android');
  const pill = page.locator('.scan-fab');
  await expect(pill).toHaveCSS('background-color', 'rgb(79, 99, 240)');
  const box = (await pill.boundingBox())!;
  expect(box.height).toBe(50);
  expect(box.x + box.width / 2).toBeCloseTo(195);
  await page.locator('.hdr .mn').tap();
  await expect(page.locator('.dr .sb')).toHaveCSS('background-color', 'rgb(20, 24, 36)');
  await page.goto('/tool/text-to-pdf?platform=android');
  await page.locator('.tool-advanced > summary').first().click();
  await page.getByRole('combobox', { name: 'Spacing' }).click();
  await expect(page.locator('.select-field-menu')).toHaveCSS('backdrop-filter', 'none');
  await expect(page.locator('.select-field-menu')).toHaveCSS('background-color', 'rgb(20, 24, 36)');
});

test('staged and editor workspaces receive only the app-shell clearance', async ({ page }) => {
  for (const id of ['images-to-pdf', 'text-to-pdf']) {
    await page.goto('/tool/' + id + '?platform=electron');
    if (id === 'images-to-pdf') await page.locator('.dz input').setInputFiles('e2e/fixtures/sample.png');
    await expect(page.locator('.tp')).toBeVisible();
    for (const [width, gap] of [[1366, 24], [820, 16], [390, 14]]) {
      await page.setViewportSize({ width, height: 610 });
      await expect.poll(() => page.evaluate(() =>
        document.querySelector('.tp')!.getBoundingClientRect().top -
        document.querySelector('.hdr')!.getBoundingClientRect().bottom,
      )).toBe(gap);
    }
  }
});

test('rotated crop stays inside the available preview and exports the same pixels after resizing', async ({ page }) => {
  const photo = createCanvas(400, 600);
  const ctx = photo.getContext('2d');
  for (let y = 0; y < 600; y += 10) {
    ctx.fillStyle = y < 300 ? '#c12d32' : '#164bde';
    ctx.fillRect(0, y, 400, 10);
  }
  ctx.fillStyle = '#22aa33';
  ctx.fillRect(0, 0, 200, 600);
  await page.goto('/tool/images-to-pdf');
  const file = { name: 'Long-field-survey-'.repeat(7) + '.png', mimeType: 'image/png', buffer: photo.toBuffer('image/png') };
  await page.locator('.dz input').setInputFiles(file);
  const trigger = page.getByRole('button', { name: 'Preview ' + file.name });
  await trigger.click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByTitle(file.name, { exact: true })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(dlg.locator(':focus')).toHaveCount(1);
  await dlg.getByRole('button', { name: 'Rotate 90 degrees clockwise' }).click();
  const crop = dlg.getByRole('button', { name: 'Crop image' });
  await crop.click();
  await dlg.getByText('Cancel', { exact: true }).click();
  await crop.click();
  await dlg.getByText('Reset Crop').click();
  await crop.click();
  for (const [i, v] of [25, 5, 10, 20].entries()) await dlg.getByRole('slider').nth(i).fill(String(v));
  for (const [width, height] of [[320, 520], [360, 720], [430, 820], [740, 360], [390, 700]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => dlg.evaluate(el => {
      const box = (s: string) => el.querySelector(s)!.getBoundingClientRect();
      const img = box('img'), guide = box('.crop-guide');
      return el.clientWidth === el.scrollWidth && img.width > 0 &&
        box('.lightbox-hdr').bottom <= img.top && img.bottom <= box('.crop-drawer').top &&
        (innerWidth < 520 || box('.crop-actions .cta').width > innerWidth / 4) &&
        Math.abs(guide.x - img.x - img.width * .1) < 1 && Math.abs(guide.y - img.y - img.height * .25) < 1 &&
        Math.abs(guide.width - img.width * .7) < 1 && Math.abs(guide.height - img.height * .7) < 1;
    })).toBe(true);
  }
  await dlg.getByText('Apply Crop').click();
  await dlg.getByRole('button', { name: 'Close image preview' }).click();
  await expect(trigger).toBeFocused();
  await page.getByRole('button', { name: /^Create PDF from/ }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save PDF', exact: true }).click(),
  ]);
  const pdf = await PDFDocument.load(await readFile(await download.path()));
  const image = pdf.context.enumerateIndirectObjects().map(([, o]) => o).find(
    (o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype'))?.toString() === '/Image',
  )!;
  expect(image.dict.get(PDFName.of('Width'))?.toString()).toBe('420');
  expect(image.dict.get(PDFName.of('Height'))?.toString()).toBe('280');
  const pixels = inflateSync(image.getContents());
  const original = ctx.getImageData(0, 0, 400, 600).data;
  // A clockwise quarter-turn maps (x,y) back to (y,599-x) before the crop offset.
  const expected = Buffer.alloc(420 * 280 * 3);
  for (let y = 0; y < 280; y++) for (let x = 0; x < 420; x++) {
    const source = ((599 - x - 60) * 400 + y + 100) * 4;
    expected.set(original.subarray(source, source + 3), (y * 420 + x) * 3);
  }
  expect(pixels.equals(expected)).toBe(true);
});

test('the keyboard outline fits inside the scrollable Website navigation', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('intab.theme'));
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const reducedMotion of ['reduce', 'no-preference'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion });
      await page.goto('/');
      await page.locator('.tc').first().waitFor();
      for (const width of [320, 390, 719, 720]) {
        await page.setViewportSize({ width, height: 700 });
        const header = page.locator('.wh');
        // Let the breakpoint change settle, including the global 1 ms reduced-motion rule.
        await header.evaluate(el => Promise.all(el.getAnimations({ subtree: true })
          .filter(a => a instanceof CSSTransition).map(a => a.finished.catch(() => {}))));
        const height = (await header.boundingBox())!.height;
        await header.locator('.wlogo').focus();
        await page.keyboard.press('Tab');
        const link = header.getByRole('link', { name: 'Tools', exact: true });
        await expect(link).toBeFocused();
        expect(await link.evaluate(el => {
          const style = getComputedStyle(el);
          const stroke = parseFloat(style.outlineWidth);
          const edge = stroke + parseFloat(style.outlineOffset);
          const link = el.getBoundingClientRect();
          const nav = el.closest('nav')!.getBoundingClientRect();
          return el.matches(':focus-visible') && stroke >= 2 && style.outlineStyle !== 'none'
            && link.left - edge >= nav.left && link.top - edge >= nav.top
            && link.right + edge <= nav.right && link.bottom + edge <= nav.bottom;
        })).toBe(true);
        expect((await header.boundingBox())!.height).toBe(height);
      }
    }
  }
});
