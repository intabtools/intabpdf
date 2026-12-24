import { addShape } from './editor-tools';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { PDFDocument, degrees } from 'pdf-lib';
import { readFile } from 'node:fs/promises';

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const item = (p: Page, name: string) => p.getByRole('menuitem', { name, exact: true });
async function open(p: Page, route = '/editor', saved?: Buffer) {
  const doc = await PDFDocument.create();
  doc.addPage([620, 460]).setRotation(degrees(90));
  const buffer = saved ?? Buffer.from(await doc.save());
  await p.goto(route);
  await p.locator('input[type=file]').first().setInputFiles({ name: 'review.pdf', mimeType: 'application/pdf', buffer });
  return buffer;
}
async function bounded(popup: Locator) {
  await expect(popup).toBeVisible();
  await expect.poll(() => popup.evaluate(el => {
    const r = el.getBoundingClientRect();
    return Math.max(0, -r.left, -r.top, r.right - innerWidth, r.bottom - innerHeight, el.scrollWidth - el.clientWidth);
  })).toBe(0);
}

test('context actions preserve selection, keyboard focus, history and editable reopening', async ({ page }) => {
  await open(page);
  await addShape(page, 'Rectangle');
  await addShape(page, 'Ellipse');
  const objects = page.locator('[data-object-id]');
  const svg = page.locator('.ed-paper svg');
  const selected = page.locator('.ed-layer-item.is-selected');
  await page.getByLabel('Zoom', { exact: true }).selectOption('2');
  await objects.first().click({ button: 'right' });
  await expect(selected).toHaveText('Rectangle 1');
  await bounded(page.getByRole('menu'));
  await expect(item(page, 'Distribute vertically')).toHaveCount(0);
  await page.keyboard.press('End');
  await expect(item(page, 'Delete')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(item(page, 'Cut')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(item(page, 'Delete')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(svg).toBeFocused();
  await expect(objects).toHaveCount(2);
  await svg.press('Shift+F10');
  await item(page, 'Duplicate').click();
  await expect(objects).toHaveCount(3);
  await page.getByText('Rectangle 1').click({ modifiers: ['Shift'] });
  await objects.first().click({ button: 'right' });
  await expect(selected).toHaveCount(2);
  await item(page, 'Delete').click();
  await expect(objects).toHaveCount(1);
  await button(page, 'Undo').click();
  await expect(objects).toHaveCount(3);
  await button(page, 'Redo').click();
  await expect(objects).toHaveCount(1);
  await svg.press('ContextMenu');
  await item(page, 'Copy').click();
  await svg.click({ button: 'right', position: { x: 230, y: 330 } });
  await expect(page.getByRole('menu', { name: 'Page actions' })).toBeVisible();
  await item(page, 'Paste').click();
  await expect(objects).toHaveCount(2);
  const download = page.waitForEvent('download');
  await button(page, 'Save PDF').click();
  const reopened = await page.context().newPage();
  await open(reopened, '/editor', await readFile(await (await download).path()));
  await expect(reopened.locator('[data-object-id]')).toHaveCount(2);
  await button(reopened, 'Actions').click();
  await item(reopened, 'Cut').click();
  await expect(reopened.locator('[data-object-id]')).toHaveCount(1);
});

test('picker previews exact channels, cancels cleanly and commits once, including dark narrow windows', async ({ page }) => {
  await open(page);
  await addShape(page, 'Rectangle');
  const rect = page.locator('[data-object-id]');
  const picker = page.getByRole('dialog', { name: 'Fill color' });
  const trigger = button(page, 'Fill color');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await trigger.click();
  await expect(page.locator('.ed-color-input').first()).toHaveAttribute('aria-expanded', 'true');
  await bounded(picker);
  await page.getByLabel('Hex color').fill('#102030');
  await expect(rect).toHaveAttribute('fill', '#102030');
  await page.keyboard.press('Escape');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).toBeFocused();
  await expect(rect).toHaveAttribute('fill', '#2556cb');
  await button(page, 'More actions').click();
  await page.getByRole('menuitemcheckbox', { name: /Switch to dark/ }).click();
  await trigger.click();
  await page.getByLabel('Hex color').fill('#12');
  await expect(page.getByLabel('Hex color')).toHaveAccessibleDescription(/Use six digits/);
  await expect(button(page, 'Apply color')).toBeDisabled();
  await page.getByLabel('Hex color').fill('#102030');
  await page.getByRole('slider', { name: 'Blue' }).press('ArrowRight');
  await page.getByRole('slider', { name: 'Blue' }).press('ArrowRight');
  await expect(rect).toHaveAttribute('fill', '#102032');
  await page.setViewportSize({ width: 820, height: 360 });
  await bounded(picker);
  await button(page, 'Apply color').click();
  await button(page, 'Undo').click();
  await expect(rect).toHaveAttribute('fill', '#2556cb');
  await button(page, 'Redo').click();
  await expect(rect).toHaveAttribute('fill', '#102032');
  await button(page, 'Close').click();
  await expect(button(page, 'Cancel')).toBeFocused();
  await expect(page.getByRole('dialog')).toContainText('cannot be undone');
  await page.keyboard.press('Escape');
  await expect(button(page, 'Close')).toBeFocused();
});

test('touch hold, drawer focus, picker bounds, orientation and secondary targets', async ({ browser }) => {
  const page = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  try {
    await open(page, '/editor?platform=android');
    await addShape(page, 'Rectangle', true);
    const drawer = button(page, 'Page thumbnails');
    await drawer.click();
    await expect(button(page, 'Close pages')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('dialog').locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(drawer).toBeFocused();
    const box = (await page.locator('[data-object-id]').boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
    await bounded(page.getByRole('menu', { name: 'Object actions' }));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(item(page, 'Copy')).toBeVisible();
    await page.keyboard.press('Escape');
    await button(page, 'Properties').tap();
    const small = await page.locator('.ed-sheet :is(button,summary,select,.ed-toggle-label,input:not([type=checkbox])):visible')
      .evaluateAll(items => items.filter(el => {
        const rect = el.getBoundingClientRect();
        return rect.width < 43.95 || rect.height < 43.95;
      }).map(el => el.outerHTML));
    expect(small).toEqual([]);
    await button(page, 'Fill color').tap();
    for (const [width, height] of [[390, 844], [844, 390], [320, 640]]) {
      await page.setViewportSize({ width, height });
      await bounded(page.getByRole('dialog'));
    }
    await button(page, 'Cancel').tap();
    await expect(button(page, 'Fill color')).toBeFocused();
  } finally { await page.close(); }
});

test('Viewer print shortcuts and menu send original bytes, never the workspace or a modal', async ({ page }) => {
  const fixture = await open(page, '/viewer?platform=electron');
  await page.locator('.pg-item canvas').first().waitFor();
  await page.evaluate(() => {
    const target = window as unknown as { intab: object; prints: number[][] };
    target.prints = [];
    target.intab = { previewPrintPdf: async (bytes: Uint8Array) => { target.prints.push([...bytes]); return true; } };
    window.print = () => { throw new Error('Attempted to print application'); };
  });
  const prints = () => page.evaluate(() => (window as unknown as { prints: number[][] }).prints);
  await button(page, 'Rotate view clockwise').click();
  await page.keyboard.press('Control+p');
  await expect.poll(async () => (await prints()).length).toBe(1);
  await page.keyboard.press('Meta+p');
  await expect.poll(async () => (await prints()).length).toBe(2);
  await button(page, 'More document actions').click();
  await bounded(page.getByRole('menu'));
  await item(page, 'Print PDF').click();
  await expect.poll(async () => (await prints()).length).toBe(3);
  await page.keyboard.press('Control+k');
  await expect(page.locator('[aria-modal=true]')).toBeVisible();
  await page.keyboard.press('Control+p');
  expect(await prints()).toEqual([[...fixture], [...fixture], [...fixture]]);
});

test('lazy Editor announces loading with shared reduced-motion artwork', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let release!: () => void;
  const wait = new Promise<void>(r => { release = r; });
  await page.route('**/src/editor/EditorPage.tsx*', async route => { await wait; await route.continue(); });
  await page.goto('/editor', { waitUntil: 'domcontentloaded' });
  const loading = page.getByRole('status').filter({ hasText: 'Loading PDF Editor' });
  try {
    await expect(loading).toBeVisible();
    await expect(loading.locator('.paper-orbit-sheet').first()).toHaveCSS('animation-name', 'none');
  } finally { release(); }
  await expect(page.locator('.ed-start .dz')).toBeVisible();
  await expect(loading).toHaveCount(0);
});

test('Electron desktop layout stays desktop at 800x600 and 1024x768 even on touch hardware', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 }, hasTouch: true });
  try {
    await page.goto('/?platform=electron');
    await expect(page.locator('.sb')).toBeVisible();
    await expect(page.locator('.hs')).toBeVisible();
    await expect(page.locator('.stb')).toBeVisible();
    await expect(page.locator('.rail')).toBeHidden();
    await expect(page.locator('.vt')).toBeHidden();

    await open(page, '/editor?platform=electron');
    await expect(page.locator('.ed-bottom-bar')).toBeHidden();

    await page.setViewportSize({ width: 1024, height: 768 });
    const subbar = page.locator('.ed-subbar');
    await expect.poll(() => subbar.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    await expect(page.locator('.ed-tool-group button span:visible')).toHaveText([
      'Select', 'Pan', 'Draw', 'Text', 'Shapes', 'Symbols', 'Image', 'Signature',
    ]);
  } finally {
    await page.close();
  }
});

test('PDF Editor start card matches other PDF tool cards across Electron, Android, and Web', async ({ page }) => {
  for (const [urlMerge, urlEditor, vp] of [
    ['/tool/merge?platform=electron', '/editor?platform=electron', { width: 1280, height: 800 }],
    ['/tool/merge?platform=android', '/editor?platform=android', { width: 390, height: 750 }],
    ['/tool/merge?platform=android', '/editor?platform=android', { width: 844, height: 390 }],
    ['/tool/merge?platform=web&shell=web', '/editor?platform=web&shell=web', { width: 1280, height: 800 }],
  ] as const) {
    await page.setViewportSize(vp);
    await page.goto(urlMerge);
    const mergeBox = (await page.locator('.tool-file-picker').boundingBox())!;
    await page.goto(urlEditor);
    const editorBox = (await page.locator('.ed-start .tool-file-picker').boundingBox())!;
    expect(Math.abs(editorBox.y - mergeBox.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(editorBox.width - mergeBox.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(editorBox.x - mergeBox.x)).toBeLessThanOrEqual(2);
  }
});

test('Shapes menu remembers insertion, handles keyboard and focus, and keeps document actions separate', async ({ page }) => {
  await open(page, '/editor?platform=web&shell=web');
  const toolbar = page.getByRole('toolbar', { name: 'Editing tools' });
  const header = page.locator('.ed-topbar');
  for (const name of ['Shapes', 'Insert image', 'Insert visual signature']) {
    await expect(toolbar.getByRole('button', { name })).toBeVisible();
    await expect(header.getByRole('button', { name })).toHaveCount(0);
  }
  for (const name of ['Undo', 'Redo', 'Export plain PDF', 'Save PDF']) {
    await expect(header.getByRole('button', { name, exact: true })).toBeVisible();
  }
  const trigger = button(page, 'Shapes');
  const menu = page.getByRole('menu', { name: 'Shapes' });
  const option = (name: string) => menu.getByRole('menuitemradio', { name });
  await expect(trigger).toBeEnabled();
  await trigger.press('ArrowDown');
  await bounded(menu);
  await expect(option('Rectangle')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(option('Arrow')).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(page.locator('ellipse[data-object-id]')).toHaveCount(1);
  await page.setViewportSize({ width: 800, height: 600 });
  await trigger.click();
  await bounded(menu);
  await expect(option('Ellipse')).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await button(page, 'Pan').click();
  await expect(menu).toHaveCount(0);
  await trigger.click();
  await page.keyboard.press('Tab');
  await expect(menu).toHaveCount(0);
  await expect(button(page, 'Symbols')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button(page, 'Insert image')).toBeFocused();
});

test('Shapes menu stays open during mobile horizontal toolbar scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await open(page);
  const trigger = button(page, 'Shapes');
  await trigger.click();
  const menu = page.getByRole('menu', { name: 'Shapes' });
  await expect(menu).toBeVisible();
  const group = page.locator('.ed-tool-group');
  await group.evaluate((el) => {
    el.scrollLeft = 40;
    el.dispatchEvent(new Event('scroll'));
  });
  await expect(menu).toBeVisible();
  await bounded(menu);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('focused text controls preview immediately, coalesce edits and save the visible values', async ({ page }) => {
  await open(page);
  await button(page, 'Add text').click();
  const inline = page.getByLabel('Inline text editor');
  await inline.fill('First\nSecond');
  await inline.press('Control+Enter');
  const size = page.getByLabel('Font size (pt)');
  const lines = page.locator('.ed-paper svg text');
  const first = lines.first();
  const box = page.locator('g[data-object-id] > rect').first();
  const originalHeight = await box.getAttribute('height');
  await size.fill('30');
  await expect(first).toHaveAttribute('font-size', '30');
  await size.press('ArrowUp');
  await expect(first).toHaveAttribute('font-size', '31');
  await expect(size).toBeFocused();
  await size.fill('');
  await expect(first).toHaveAttribute('font-size', '31');
  await size.pressSequentially('18.5');
  await expect(size).toBeFocused();
  await expect(size).toHaveValue('18.5');
  await expect(first).toHaveAttribute('font-size', '18.5');
  await size.press('Escape');
  await expect(first).toHaveAttribute('font-size', '14');
  await expect(size).toHaveValue('14');
  await expect(box).toHaveAttribute('height', originalHeight!);
  await size.fill('30');
  await size.fill('24');
  await size.press('Enter');
  await button(page, 'Undo').click();
  await expect(size).toHaveValue('14');
  await expect(box).toHaveAttribute('height', originalHeight!);
  await button(page, 'Redo').click();
  await expect(first).toHaveAttribute('font-size', '24');
  await page.getByLabel('Font', { exact: true }).selectOption('liberation');
  await expect(first).toHaveCSS('font-family', 'InTabLiberation215');
  await button(page, 'Bold').click();
  await button(page, 'Italic').click();
  await expect(first).toHaveCSS('font-weight', '700');
  await expect(first).toHaveCSS('font-style', 'italic');
  await button(page, 'Text color').click();
  await page.getByLabel('Hex color').fill('#245681');
  await expect(first).toHaveAttribute('fill', '#245681');
  await button(page, 'Apply color').click();
  const lineSpacing = page.getByLabel('Line spacing');
  await lineSpacing.fill('1.5');
  await expect(lineSpacing).toBeFocused();
  expect(Number(await lines.nth(1).getAttribute('y')) - Number(await first.getAttribute('y'))).toBeCloseTo(36);
  const tracking = page.getByLabel('Character spacing (pt)');
  const before = Number(await first.getAttribute('textLength'));
  await tracking.fill('1.5');
  await expect(first).toHaveAttribute('letter-spacing', '1.5');
  await expect(tracking).toBeFocused();
  expect(Number(await first.getAttribute('textLength')) - before).toBeCloseTo(6);
  // Invoke the action without moving focus to the button first.
  const download = page.waitForEvent('download');
  await button(page, 'Save PDF').evaluate(el => (el as HTMLButtonElement).click());
  const saved = await readFile(await (await download).path());
  const copy = await page.context().newPage();
  try {
    await open(copy, '/editor', saved);
    await expect(copy.getByLabel('Character spacing (pt)')).toHaveValue('1.5');
    await expect(copy.getByLabel('Font size (pt)')).toHaveValue('24');
    await expect(button(copy, 'Undo')).toBeDisabled();
    await copy.getByLabel('Font size (pt)').fill('25');
    await expect(copy.locator('.ed-dirty-pill')).toBeVisible();
    await copy.getByLabel('Font size (pt)').press('Escape');
    await expect(copy.locator('.ed-dirty-pill')).toHaveCount(0);
    await expect(button(copy, 'Undo')).toBeDisabled();
  } finally {
    await copy.close();
  }
});

test('shape fields update before Apply and opacity keyboard edits share an undo step', async ({ page }) => {
  await open(page);
  await addShape(page, 'Rectangle');
  const rect = page.locator('rect[data-object-id]');
  await page.getByLabel('Outline', { exact: true }).check();
  const stroke = page.getByLabel('Outline width (pt)');
  await stroke.fill('4');
  await expect(stroke).toBeFocused();
  await expect(rect).toHaveAttribute('stroke-width', '4');
  await page.getByText('Position, size and rotation').click();
  const x = page.getByLabel('X (pt)');
  const initial = await rect.getAttribute('transform');
  await x.fill('60');
  await expect(x).toBeFocused();
  await expect(rect).not.toHaveAttribute('transform', initial!);
  const width = page.getByLabel('W (pt)', { exact: true });
  await width.fill('90');
  await expect(rect).toHaveAttribute('width', '90');
  await expect(width).toBeFocused();
  await width.fill('9000');
  await expect(rect).toHaveAttribute('width', '90');
  await width.press('Escape');
  await expect(rect).toHaveAttribute('width', '48');
  const opacity = page.getByLabel('Fill opacity (%)');
  await opacity.press('ArrowLeft');
  await opacity.press('ArrowLeft');
  await expect(opacity).toBeFocused();
  await expect(rect).toHaveAttribute('fill-opacity', '0.9');
  await button(page, 'Undo').click();
  await expect(rect).toHaveAttribute('fill-opacity', '1');
  await opacity.scrollIntoViewIfNeeded();
  const r = (await opacity.boundingBox())!;
  await page.mouse.move(r.x + r.width - 8, r.y + r.height / 2);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2, { steps: 8 });
  await expect(rect).not.toHaveAttribute('fill-opacity', '1');
  const current = await rect.getAttribute('fill-opacity');
  await page.mouse.up();
  await button(page, 'Undo').click();
  await expect(rect).toHaveAttribute('fill-opacity', '1');
  await button(page, 'Redo').click();
  await expect(rect).toHaveAttribute('fill-opacity', current!);
});

test('None keeps a visible selectable shape and independent outline opacity survives reopening', async ({ page }) => {
  await open(page);
  await addShape(page, 'Rectangle');
  const rect = page.locator('rect[data-object-id]');
  const outline = button(page, 'Outline: None');
  const fill = button(page, 'Fill: None');
  await expect(outline).toHaveAttribute('aria-pressed', 'true');
  await expect(rect).toHaveAttribute('stroke', 'none');
  await button(page, 'Outline color #dc2626').click();
  await page.getByLabel('Outline opacity (%)').fill('30');
  await page.getByLabel('Outline opacity (%)').blur();
  await page.getByLabel('Fill opacity (%)').fill('70');
  await page.getByLabel('Fill opacity (%)').blur();
  await expect(rect).toHaveAttribute('stroke-opacity', '0.3');
  await expect(rect).toHaveAttribute('fill-opacity', '0.7');
  await fill.click();
  await expect(rect).toHaveAttribute('fill', 'none');
  await button(page, 'Fill color').click();
  await page.getByLabel('Hex color').fill('#112233');
  await button(page, 'Cancel').click();
  await expect(rect).toHaveAttribute('fill', 'none');
  await outline.click();
  await expect(rect).toHaveAttribute('stroke', 'none');
  await expect(rect).toHaveAttribute('fill', '#2556cb');
  await button(page, 'Undo').click();
  await expect(rect).toHaveAttribute('stroke', '#dc2626');
  await expect(rect).toHaveAttribute('fill', 'none');
  await button(page, 'Redo').click();
  await page.locator('.ed-paper svg').click({ position: { x: 200, y: 200 } });
  await expect(page.locator('[data-handle]')).toHaveCount(0);
  await rect.click();
  await expect(page.locator('[data-handle]')).toHaveCount(8);
  await expect(rect).toHaveAttribute('stroke', 'none');
  const download = page.waitForEvent('download');
  await button(page, 'Save PDF').click();
  const buffer = await readFile(await (await download).path());
  await open(page, '/editor', buffer);
  await rect.click();
  await expect(outline).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Outline opacity (%)')).toBeDisabled();
  await page.getByLabel('Outline', { exact: true }).check();
  await expect(rect).toHaveAttribute('stroke-opacity', '0.3');
  await expect(rect).toHaveAttribute('fill-opacity', '0.7');
  await addShape(page, 'Line');
  await expect(outline).toHaveCount(0);
  await expect(fill).toHaveCount(0);
});

test('single-paint opacity stays compatible with older Editors until the two paints diverge', async ({ page }) => {
  await open(page);
  await addShape(page, 'Ellipse');
  const saveVersion = async (version: number) => {
    const event = page.waitForEvent('download');
    await button(page, 'Save PDF').click();
    const bytes = await readFile(await (await event).path());
    expect(bytes.toString('latin1')).toContain(`{"version":${version},"id":"`);
  };
  const fill = page.getByLabel('Fill opacity (%)');
  const outline = page.getByLabel('Outline opacity (%)');
  await fill.fill('55');
  await saveVersion(4);
  await button(page, 'Fill: None').click();
  await outline.fill('35');
  await saveVersion(4);
  await page.getByLabel('Fill', { exact: true }).check();
  await expect(fill).toHaveValue('35');
  await fill.fill('65');
  await expect(outline).toHaveValue('35');
  await saveVersion(6);
  await outline.fill('65');
  await saveVersion(4);
});
