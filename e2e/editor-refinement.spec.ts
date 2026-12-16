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
  await button(page, 'Add rectangle').click();
  await button(page, 'Add ellipse').click();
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
  await button(page, 'Add rectangle').click();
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
    await button(page, 'Add rectangle').tap();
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
  const loading = page.getByRole('status').filter({ hasText: 'Loading Editor' });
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
    const visibleLabels = await page.locator('.ed-tool-group button span').evaluateAll(
      els => els.filter(el => getComputedStyle(el).display !== 'none').length,
    );
    expect(visibleLabels).toBeGreaterThanOrEqual(8);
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
