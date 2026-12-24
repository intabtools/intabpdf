import { addShape } from './editor-tools';
import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { PDFDocument, PDFName } from 'pdf-lib';

async function sample(count = 3, unsupported = false) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i++) doc.addPage([460, 620]).drawText('Review ' + i, { x: 45, y: 450 });
  if (unsupported) doc.catalog.set(PDFName.of('Perms'), doc.context.obj({}));
  return { name: 'Résumé & 文字.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
}

async function open(page: Page, route = '/editor', file = sample()) {
  await page.goto(route);
  await page.locator('input[type=file]').first().setInputFiles(await file);
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('preserves invalid inline and inspector drafts, including composition, overflow and empty input', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await open(page);
  await button(page, 'Add text').click();
  const inline = page.getByLabel('Inline text editor');
  await inline.dispatchEvent('compositionstart');
  await inline.fill('Draft 😀');
  await inline.dispatchEvent('compositionend');
  await inline.blur();
  await expect(inline).toHaveValue('Draft 😀');
  await expect(inline).toHaveAccessibleDescription(/U\+1F600 on line 1/);
  await expect(page.getByRole('alert')).toContainText('Unsupported character');
  await expect(button(page, 'Save PDF')).toBeDisabled();
  await inline.fill('A\tB');
  await inline.press('Control+Enter');
  const field = page.getByLabel('Text content');
  await expect(field).toHaveValue('A  B');
  for (const bad of ['', '😀', 'Z'.repeat(4097), 'overflows\n'.repeat(81)]) {
    await field.fill(bad);
    await field.blur();
    await expect(field).toHaveValue(bad);
    await expect(field).toHaveAccessibleDescription(/.+/);
    await expect(button(page, 'Save PDF')).toBeDisabled();
    await expect(button(page, 'Export plain PDF')).toBeDisabled();
    await button(page, 'Close').click();
    await expect(page.getByRole('dialog')).toContainText('draft');
    await button(page, 'Cancel').click();
    await expect(field).toHaveValue(bad);
  }
  await field.dispatchEvent('compositionstart');
  await field.fill('Corrected');
  await field.blur();
  await expect(button(page, 'Save PDF')).toBeDisabled();
  await field.dispatchEvent('compositionend');
  await expect(button(page, 'Save PDF')).toBeEnabled();
  const downloaded = page.waitForEvent('download');
  await button(page, 'Save PDF').click();
  const content = await readFile(await (await downloaded).path());
  const reopened = await page.context().newPage();
  await open(reopened, '/editor', Promise.resolve({ name: 'recovered.pdf', mimeType: 'application/pdf', buffer: content }));
  await expect(reopened.getByLabel('Text content')).toHaveValue('Corrected');
  await reopened.close();
  expect(errors).toEqual([]);
});

test('download initiation never accepts leave, and copy feedback cannot revive a stale preview', async ({ page }) => {
  await open(page);
  await addShape(page, 'Rectangle');
  await button(page, 'Save PDF').click();
  await expect(button(page, 'View updated PDF')).toBeVisible();
  await expect(button(page, 'Save PDF')).toBeFocused();
  await addShape(page, 'Rectangle');
  await page.locator('.ed-paper svg').press('Control+c');
  await expect(page.locator('.ed-status-pill')).toContainText('Copied');
  await expect(button(page, 'View updated PDF')).toHaveCount(0);
  await button(page, 'Close').click();
  await button(page, 'Save and continue').click();
  const confirm = button(page, 'I saved the download, continue');
  await expect(confirm).toBeVisible();
  await page.keyboard.press('Delete');
  // The portal must not route editing shortcuts to the underlying scene.
  await expect(page.locator('.ed-layer-item[aria-pressed]')).toHaveCount(2);
  await page.keyboard.press('Control+z');
  await expect(confirm).toBeVisible();
  await button(page, 'Cancel').click();
  await expect(page.locator('.ed-layer-item[aria-pressed]')).toHaveCount(2);
  await button(page, 'Close').click();
  await button(page, 'Save and continue').click();
  await confirm.click();
  await expect(page.locator('.ed-start .dz')).toBeVisible();
});

test('cancelled or unsuccessful platform saves retain the editor and the pending decision', async ({ page }) => {
  await open(page);
  await addShape(page, 'Rectangle');
  await page.evaluate(async () => {
    const modulePath = '/src/platform/index.ts';
    const { platform } = await import(modulePath);
    let attempt = 0;
    platform.saveFile = async () => ++attempt === 1 ? { saved: false, outcome: 'cancelled' }
      : { saved: false, outcome: 'failed_original_intact', message: 'Storage unavailable' };
  });
  await button(page, 'Close').click();
  await button(page, 'Save and continue').click();
  await expect(page.getByRole('dialog')).toContainText('Save cancelled');
  await button(page, 'Save and continue').click();
  await expect(page.getByRole('dialog')).toContainText('Storage unavailable');
  await button(page, 'Cancel').click();
  await expect(page.locator('.ed-dirty-pill')).toBeVisible();
  await expect(button(page, 'View updated PDF')).toHaveCount(0);
});

test('web preview opens the current PDF in a browser tab and retains the source when blocked', async ({ page }) => {
  await open(page);
  await addShape(page, 'Rectangle');
  const download = page.waitForEvent('download');
  await button(page, 'Save PDF').click();
  const saved = await readFile(await (await download).path());
  // The headless PDF plugin can report an empty popup URL. Observe the actual
  // navigation argument and compare the local blob with the downloaded bytes.
  await page.evaluate(() => {
    const open = window.open;
    window.open = (url, target, features) => {
      document.body.dataset.preview = String(url);
      return open.call(window, url, target, features);
    };
  });
  const popup = page.waitForEvent('popup');
  await button(page, 'View updated PDF').click();
  const copy = await popup;
  const url = await page.locator('body').getAttribute('data-preview');
  expect(url).toMatch(/^blob:.*#filename=.*-edited.pdf$/);
  const preview = await page.evaluate(async href => Array.from(new Uint8Array(
    await (await fetch(href)).arrayBuffer())), url!);
  expect(Buffer.from(preview).equals(saved)).toBe(true);
  await copy.close();
  await page.evaluate(() => { window.open = () => null; });
  await button(page, 'View updated PDF').click();
  await expect(page.getByRole('alert')).toContainText('Allow a new tab');
  await expect(page).toHaveURL(/editor/);
  await expect(page.locator('.ed-dirty-pill')).toBeVisible();
});

for (const reason of ['pages', 'structure', 'cancel', 'back']) {
  test('Viewer retains reading context through Editor ' + reason, async ({ page }) => {
    const requests: string[] = [];
    page.on('request', r => requests.push(r.url()));
    await open(page, '/viewer?platform=electron', sample(reason === 'pages' ? 51 : 3, reason === 'structure'));
    await button(page, 'Hide pages').click();
    await button(page, 'Rotate view clockwise').click();
    await button(page, 'Zoom in').click();
    await button(page, 'Find text in document (Ctrl+F)').click();
    const query = page.getByRole('textbox', { name: 'Search document text' });
    await query.fill('Review');
    await expect(page.locator('.search-count')).toContainText('1 of');
    const root = page.locator('.cvs');
    await root.evaluate(e => { e.scrollTop = 340; e.scrollLeft = 30; });
    const snapshot = () => page.evaluate(() => {
      const root = document.querySelector('.cvs')!;
      return [root.scrollTop, root.scrollLeft, document.querySelector('.vtb-page-badge')?.textContent,
        document.querySelector('.zoom-badge')?.textContent, document.querySelector('.pg-item')?.clientWidth];
    });
    await expect.poll(async () => (await snapshot())[0]).toBe(340);
    const before = await snapshot();
    const edit = button(page, 'Open in Editor');
    if (reason === 'cancel') {
      await page.route('**/src/editor/prepare.ts*', async route => {
        await new Promise(resolve => setTimeout(resolve, 500));
        await route.continue();
      });
    }
    await edit.click();
    if (reason === 'back') {
      await expect(button(page, 'Shapes')).toBeEnabled();
      await button(page, 'Back to viewer').click();
    } else if (reason === 'cancel') {
      await expect(page.locator('.processing-full-loading-screen')).toBeVisible();
      await expect(page.locator('.processing-compact')).toHaveCount(0);
      await expect(page.locator('.viewer-edit-feedback')).toBeHidden();
      await button(page, 'Cancel processing').click();
      await expect(page.locator('.processing-full-loading-screen')).toBeHidden();
      await expect(page.locator('.viewer-edit-feedback')).toBeHidden();
    } else {
      await expect(page.locator('.viewer-edit-feedback')).toContainText(reason === 'pages' ? '51 pages' : 'Certified');
      if (reason === 'pages') expect(requests.some(r => r.includes('/src/editor/'))).toBe(false);
      await button(page, 'Dismiss').click();
    }
    await expect(page).toHaveURL(/viewer/);
    await expect(query).toHaveValue('Review');
    await expect(button(page, 'Show pages')).toBeVisible();
    await expect.poll(snapshot).toEqual(before);
    if (reason !== 'back') await expect(edit).toBeFocused();
  });
}

test.describe('Touch layouts', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('workspace controls fit their own rows and menus remain reachable at side-by-side and touch sizes', async ({ page }) => {
    const file = sample().then(pdf => ({ ...pdf, name: 'Long 标题 '.repeat(15) + '.pdf' }));
    await open(page, '/viewer?platform=android', file);
    for (const editor of [false, true]) {
      const more = button(page, editor ? 'More actions' : 'More document actions');
      await expect(more).toBeVisible();
      for (const width of [320, 360, 390, 520, 600, 700, 780, 800, 844, 900, 960, 1024, 1140, 1200, 1280]) {
        await page.setViewportSize({ width, height: width === 844 ? 390 : 720 });
        const rows = page.locator(editor ? '.ed-topbar,.ed-subbar' : '.vtb');
        const small = await rows.locator('button:visible,select:visible').evaluateAll(list => list
          .filter(el => {
            const rect = el.getBoundingClientRect();
            return rect.width < 43.95 || rect.height < 43.95;
          })
          .map(el => el.getAttribute('aria-label') || el.className));
        expect(small, 'touch targets at ' + width).toEqual([]);
        const excess = await rows.evaluateAll(list => list.map(e => [e.scrollWidth - e.clientWidth, e.clientHeight]));
        for (const [overflow, height] of excess) {
          expect(overflow, 'width ' + width).toBe(0);
          expect(height, 'width ' + width).toBeLessThanOrEqual(56);
        }
      }
      await page.setViewportSize({ width: 844, height: 390 });
      await more.click();
      await page.keyboard.press('End');
      await expect(page.locator('[role=menu] button:focus')).toBeInViewport();
      await page.keyboard.press('Escape');
      await expect(more).toBeFocused();
      if (!editor) await button(page, 'Open in Editor').click();
    }
  });
});
