import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { degrees, PDFDocument } from 'pdf-lib';

async function sample() {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= 3; i++) doc.addPage([500, 640]).drawText('Page ' + i);
  return {
    name: 'sample.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await doc.save()),
  };
}

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });

test('web Home opens its single local Editor and Viewer returns to the same document', async ({ page }) => {
  await page.goto('/?platform=web&shell=web');
  const link = page.getByRole('link', { name: /^PDF Editor/ });
  await expect(link).toHaveCount(1);
  await link.click();
  await expect(page).toHaveURL(/\/editor/);
  await page
    .locator('.ed-start input[type=file]')
    .first()
    .setInputFiles(await sample());
  await expect(button(page, 'Add text')).toBeEnabled();
  await button(page, 'Close').click();
  await page.getByRole('link', { name: 'Viewer', exact: true }).click();
  await page
    .locator('.empty-card input[type=file]')
    .first()
    .setInputFiles(await sample());
  await expect(page.locator('.pg-item canvas').first()).toBeVisible();
  const workers = page.workers().filter((w) => w.url().includes('pdf.worker'));
  await button(page, 'Open in Editor').click();
  await expect(button(page, 'Shapes')).toBeEnabled();
  expect(workers).toHaveLength(1);
  expect(page.workers().filter((w) => w.url().includes('pdf.worker'))).toEqual(workers);
  await button(page, 'Back to viewer').click();
  await expect(page.locator('.pg-item canvas').first()).toBeVisible();
  await button(page, 'Open in Editor').click();
  await expect(button(page, 'Shapes')).toBeEnabled();
});

test('trackpad and Ctrl-wheel zoom around the cursor while ordinary wheel deltas scroll', async ({
  page,
}) => {
  await page.goto('/editor');
  await page
    .locator('.ed-start input[type=file]')
    .first()
    .setInputFiles(await sample());
  await expect(button(page, 'Shapes')).toBeEnabled();
  const zoom = page.getByLabel('Zoom', { exact: true });
  await zoom.selectOption('2');
  const view = page.locator('.ed-viewport');
  const box = (await view.boundingBox())!;
  const cursor = { x: box.x + 220, y: box.y + 260 };
  await page.mouse.move(cursor.x, cursor.y);
  await page.mouse.wheel(80, 160);
  await expect.poll(() => view.evaluate((e) => [e.scrollLeft, e.scrollTop])).toEqual([80, 160]);
  await expect(zoom).toHaveValue('2');
  const point = () =>
    page.locator('.ed-paper').evaluate((el, c) => {
      const r = el.getBoundingClientRect();
      return [((c.x - r.left) * 500) / r.width, ((c.y - r.top) * 640) / r.height];
    }, cursor);
  const before = await point();
  const wheel = (deltaY: number, deltaMode = 0) =>
    view.dispatchEvent('wheel', {
      clientX: cursor.x,
      clientY: cursor.y,
      ctrlKey: true,
      deltaMode,
      deltaY,
    });
  await wheel(-23);
  await expect(zoom).toHaveValue('2.52');
  (await point()).forEach((v, i) => expect(Math.abs(v - before[i])).toBeLessThan(1));
  await wheel(1, 1);
  await expect(zoom).toHaveValue('2.15');
  await wheel(-800);
  await expect(zoom).toHaveValue('4');
  await wheel(800);
  await expect(zoom).toHaveValue('0.25');
  await zoom.selectOption({ label: 'Fit page' });
  await expect(page.locator('.ed-paper')).toBeInViewport({ ratio: 1 });
});

test.describe('mobile navigation', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 810 },
  });
  test('Android Viewer hands off the workspace to Editor and restores the shell on close', async ({
    page,
  }) => {
    await page.route('**/src/main.tsx*', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: "import '/e2e/harnesses/mountApp.ts';" }),
    );
    await page.goto('/viewer?platform=android');
    await page
      .locator('.empty-card input[type=file]')
      .first()
      .setInputFiles(await sample());
    const chrome = page.locator('.app > .hdr, .app > .vt');
    const reader = page.locator('.pg-item canvas:visible').first();
    await expect(reader).toBeVisible();
    for (let visit = 0; visit < 2; visit++) {
      await button(page, 'More document actions').tap();
      await page.getByRole('menuitem', { name: /Open in Editor/ }).tap();
      await expect(page.locator('.ed-viewport canvas').first()).toBeVisible();
      await expect(chrome).toHaveCount(0);
      await expect(page.locator('.app')).toHaveClass(/is-workspace/);
      await button(page, 'Back to viewer').tap();
      await expect(reader).toBeVisible();
      await expect(chrome).toHaveCount(0);
    }
    await button(page, 'Close PDF').tap();
    await expect(page.locator('.app > .hdr')).toBeVisible();
    await expect(page.locator('.app > .vt')).toBeVisible();
  });

  test('pinned Pages, drawer, sheet, landscape panel and Android Back', async ({ page }) => {
    await page.goto('/editor?platform=android');
    await page
      .locator('.ed-start input[type=file]')
      .first()
      .setInputFiles(await sample());
    await expect(button(page, 'Shapes')).toBeEnabled();
    const pages = button(page, 'Page thumbnails');
    const canvas = page.locator('.ed-viewport');
    const before = await canvas.boundingBox();
    await page.locator('.ed-tool-group').evaluate((e) => (e.scrollLeft = e.scrollWidth));
    await expect(pages).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.ed-subbar button:visible').first()).toHaveAccessibleName('Page thumbnails');
    await pages.tap();
    await expect(pages).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'Page 2').tap();
    await expect(page.locator('canvas[aria-label="Original PDF page 2"]')).toBeVisible();
    await expect(pages).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => canvas.boundingBox()).toEqual(before);
    for (const panel of ['Properties', 'Layers']) {
      await button(page, panel).tap();
      const sheet = page.locator('.ed-sheet');
      await expect(sheet).toBeVisible();
      const area = (await canvas.boundingBox())!;
      const bounds = (await sheet.boundingBox())!;
      expect(area.y + area.height <= bounds.y + 1 || area.x + area.width <= bounds.x + 1).toBe(true);
      await page.evaluate(() =>
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Escape',
            code: 'BrowserBack',
            cancelable: true,
          }),
        ),
      );
      await expect(sheet).toBeHidden();
      await page.setViewportSize({ width: 844, height: 390 });
    }
  });

  test('pinch and pan preserve the page point, cancel cleanly and suppress ink', async ({ page }) => {
    await page.goto('/editor?platform=android');
    await page
      .locator('.ed-start input[type=file]')
      .first()
      .setInputFiles(await sample());
    await expect(button(page, 'Shapes')).toBeEnabled();
    await button(page, 'Draw').tap();
    const zoom = page.getByLabel('Zoom', { exact: true });
    await zoom.selectOption('2');
    const cdp = await page.context().newCDPSession(page);
    const view = page.locator('.ed-viewport');
    const box = (await view.boundingBox())!;
    const send = (type: 'touchStart' | 'touchMove' | 'touchCancel' | 'touchEnd', radius = 0, offset = 0) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: radius
          ? [-1, 1].map((sign, id) => ({
              x: box.x + 180 + radius * sign + offset,
              y: box.y + 200 + offset,
              id,
            }))
          : [],
      });
    const scroll = () => view.evaluate((e) => [e.scrollLeft, e.scrollTop]);
    await send('touchStart', 50);
    await send('touchMove', 75);
    await send('touchEnd');
    await expect(zoom).toHaveValue('3');
    expect(await scroll()).toEqual([85, 95]);
    await send('touchStart', 50);
    await send('touchMove', 50, -30);
    await send('touchEnd');
    expect(await scroll()).toEqual([115, 125]);
    await send('touchStart', 75);
    await send('touchMove', 50);
    await send('touchCancel');
    await expect(zoom).toHaveValue('3');
    await expect(page.locator('.ed-paper')).toHaveCSS('transform', 'none');
    await send('touchStart', 75);
    await send('touchMove', 50);
    await send('touchEnd');
    await expect(zoom).toHaveValue('2');
    await expect(page.locator('[data-object-id]')).toHaveCount(0);
    await expect(button(page, 'Undo')).toBeDisabled();
  });
});

test('web vector symbol edits stay live and survive history, download and reopen', async ({ page }) => {
  await page.goto('/editor?platform=web&shell=web');
  const input = page.locator('.ed-start input[type=file]').first();
  await input.setInputFiles(await sample());
  await expect(button(page, 'Symbols')).toBeEnabled();
  await button(page, 'Symbols').press('ArrowDown');
  await expect(page.getByRole('menuitem')).toHaveCount(9);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  const symbol = page.locator('[data-symbol="question"]');
  await expect(symbol).toHaveCount(1);
  await button(page, 'Stroke color #16a34a').click();
  await expect(symbol.locator('path')).toHaveAttribute('stroke', '#16a34a');
  await page.getByLabel('Opacity (%)').fill('60');
  await expect(symbol).toHaveAttribute('opacity', '0.6');
  await page.getByText('Position, size and rotation').click();
  await button(page, 'Rotate +15 degrees').click();
  const width = page.getByLabel('W (pt)', { exact: true });
  await width.fill('72');
  await expect(width).toBeFocused();
  await expect(symbol.locator('rect')).toHaveAttribute('height', '72');
  await page.getByLabel('X (pt)').fill('105');
  await expect(symbol).toHaveAttribute('transform', /translate\(141 .*rotate\(15\)/);
  await symbol.click();
  await page.keyboard.press('Control+d');
  await expect(symbol).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(symbol).toHaveCount(1);
  await button(page, 'Undo').click();
  await expect(symbol).toHaveCount(2);
  await button(page, 'Redo').click();
  await expect(symbol).toHaveCount(1);
  for (const action of ['Export plain PDF', 'Save PDF']) {
    const download = page.waitForEvent('download');
    await button(page, action).click();
    const buffer = await readFile(await (await download).path());
    expect((await PDFDocument.load(buffer)).getPageCount()).toBe(3);
    const copy = await page.context().newPage();
    await copy.goto('/editor?platform=web&shell=web');
    await copy
      .locator('.ed-start input[type=file]')
      .first()
      .setInputFiles({ buffer, name: 'copy.pdf', mimeType: 'application/pdf' });
    await expect(button(copy, 'Symbols')).toBeEnabled();
    await expect(copy.locator('[data-symbol="question"]')).toHaveCount(action === 'Save PDF' ? 1 : 0);
    await copy.close();
  }
});

test('a failed local font load can be retried without choosing the document again', async ({ page }) => {
  // First save a minimal editable PDF that actually uses Liberation Sans so lazy loading runs on open.
  await page.goto('/editor');
  await page.locator('.ed-start input[type=file]').first().setInputFiles(await sample());
  await button(page, 'Add text').first().click();
  const inline = page.getByLabel('Inline text editor');
  await inline.fill('Retry font test');
  await inline.press('Control+Enter');
  await page.getByLabel('Font', { exact: true }).selectOption('liberation');
  await expect(page.getByLabel('Font', { exact: true })).toHaveValue('liberation');
  await expect(page.locator('svg text').filter({ hasText: 'Retry font test' })).toHaveCSS(
    'font-family',
    'InTabLiberation215',
  );
  const dl = page.waitForEvent('download');
  await button(page, 'Save PDF').click();
  const libBytes = await readFile(await (await dl).path());

  await page.addInitScript(() => {
    const load = FontFace.prototype.load;
    FontFace.prototype.load = function () {
      if (this.family !== 'InTabLiberation215') return load.call(this);
      FontFace.prototype.load = load;
      return Promise.reject(new Error('test font unavailable'));
    };
  });
  await page.goto('/editor');
  await page
    .locator('.ed-start input[type=file]')
    .first()
    .setInputFiles({ name: 'liberation-retry.pdf', mimeType: 'application/pdf', buffer: libBytes });
  await expect(page.getByRole('alert')).toContainText('test font unavailable');
  await expect(button(page, 'Shapes')).toHaveCount(0);
  await button(page, 'Retry').click();
  await expect(button(page, 'Shapes')).toBeEnabled();
  await expect(page.locator('.ed-page-loading,.ed-start .busy,.processing-full-loading-screen')).toHaveCount(0);
});

test('delayed document validation stays cancellable and never enables editing early', async ({ page }) => {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, options?: StructuredSerializeOptions | Transferable[]) {
      if (message.operation === 'editor-open') {
        Worker.prototype.postMessage = post;
        return;
      }
      return Reflect.apply(post, this, [message, options]);
    };
  });
  await page.goto('/editor');
  const input = page.locator('.ed-start input[type=file]').first();
  await input.setInputFiles(await sample());
  await expect(page.locator('.processing-full-loading-screen')).toBeVisible();
  await expect(button(page, 'Shapes')).toHaveCount(0);
  await button(page, 'Cancel processing').click();
  await input.setInputFiles(await sample());
  await expect(button(page, 'Shapes')).toBeEnabled();
});

test('pinching from an image handle cancels the transform and keeps selection', async ({ browser }) => {
  const page = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 810 },
  });
  try {
    await page.goto('/editor?platform=web&shell=web');
    await page
      .locator('.ed-start input[type=file]')
      .first()
      .setInputFiles(await sample());
    await button(page, 'Insert image').tap();
    await page.locator('.ed-media input[type=file]').evaluate(async (input) => {
      const canvas = document.createElement('canvas');
      canvas.width = 120;
      canvas.height = 60;
      canvas.getContext('2d')!.fillRect(0, 0, 120, 60);
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!)));
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], 'image.png', { type: 'image/png' }));
      (input as HTMLInputElement).files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const handle = page.locator('[data-handle=e] rect');
    const initialWidth = await page.locator('image[data-object-id]').getAttribute('width');
    await expect(handle).toBeVisible();
    const box = (await handle.boundingBox())!;
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const send = (
      type: 'touchStart' | 'touchMove' | 'touchEnd',
      touchPoints: { x: number; y: number; id: number }[],
    ) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    await send('touchStart', [{ x, y, id: 0 }]);
    await send('touchMove', [{ x: x - 12, y, id: 0 }]);
    await send('touchStart', [
      { x: x - 12, y, id: 0 },
      { x: x - 100, y, id: 1 },
    ]);
    await send('touchMove', [
      { x: x + 10, y, id: 0 },
      { x: x - 122, y, id: 1 },
    ]);
    await send('touchEnd', []);
    await expect(page.getByLabel('Zoom', { exact: true })).toHaveValue('1.11');
    await expect(handle).toBeVisible();
    await expect(page.locator('image[data-object-id]')).toHaveAttribute('width', initialWidth!);
    await button(page, 'Undo').tap();
    await expect(page.locator('image[data-object-id]')).toHaveCount(0);
    await button(page, 'Insert visual signature').tap();
    await page.getByLabel('Type a signature').fill('Local');
    await button(page, 'Insert typed signature').tap();
    await expect(page.locator('image[data-object-id]')).toHaveCount(1);
  } finally {
    await page.close();
  }
});

test('insertion colors, live previews, duplication and transparency survive editable download', async ({ page }) => {
  await page.goto('/editor?platform=web&shell=web');
  await page.locator('.ed-start input[type=file]').first().setInputFiles(await sample());
  const press = (name: string) => button(page, name).click();
  const symbol = async (name: string) => {
    await press('Symbols');
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  const shape = async (name: string) => {
    await press('Shapes');
    await page.getByRole('menuitemradio', { name }).click();
  };
  await press('Fill color #facc15');
  await page.getByLabel('Add border').check();
  await press('Stroke color #16a34a');
  await expect(button(page, 'Undo')).toBeDisabled();
  await symbol('Check mark');
  await expect(page.locator('[data-symbol="check"] path')).toHaveAttribute('stroke', '#16a34a');
  await expect(button(page, 'Fill color')).toHaveCount(0);
  await symbol('Cross');
  await press('Stroke color #dc2626');
  await page.keyboard.press('Control+d');
  await expect(page.locator('[data-symbol="cross"] path[stroke="#dc2626"]')).toHaveCount(2);
  await symbol('Star');
  await press('Stroke color #facc15');
  await shape('Arrow');
  const head = page.locator('[data-object-id] polygon').first();
  await press('Stroke color');
  for (const color of ['#123456', '#8653b9']) {
    await page.getByLabel('Hex color').fill(color);
    await expect(head).toHaveAttribute('fill', color);
  }
  await press('Apply color');
  await press('Undo');
  await expect(head).toHaveAttribute('fill', '#16a34a');
  await press('Redo');
  await expect(head).toHaveAttribute('fill', '#8653b9');
  await shape('Rectangle');
  const rect = page.locator('rect[data-object-id]');
  await expect(rect).toHaveAttribute('fill', '#facc15');
  await expect(rect).toHaveAttribute('stroke', '#16a34a');
  await press('Outline color #2556cb');
  await press('Fill color #ffffff');
  await page.getByLabel('Fill', { exact: true }).uncheck();
  await expect(rect).toHaveAttribute('fill', 'none');
  await press('Undo');
  await expect(rect).toHaveAttribute('fill', '#ffffff');
  await press('Redo');
  await expect(rect).toHaveAttribute('stroke', '#2556cb');
  const download = page.waitForEvent('download');
  await press('Save PDF');
  const buffer = await readFile(await (await download).path());
  const copy = await page.context().newPage();
  await copy.goto('/editor?platform=web&shell=web');
  await copy.locator('.ed-start input[type=file]').first()
    .setInputFiles({ buffer, name: 'colors.pdf', mimeType: 'application/pdf' });
  await expect(copy.locator('[data-symbol="cross"] path[stroke="#dc2626"]')).toHaveCount(2);
  await expect(copy.locator('[data-symbol="star"] path')).toHaveAttribute('stroke', '#facc15');
  await expect(copy.locator('[data-object-id] polygon').first()).toHaveAttribute('fill', '#8653b9');
  await expect(copy.locator('rect[data-object-id][stroke="#2556cb"]')).toHaveAttribute('fill', 'none');
  await copy.close();
});

test('touch properties set a transparent ellipse and custom stroke before insertion', async ({ browser }) => {
  const page = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 740 } });
  try {
    await page.goto('/editor?platform=android');
    await page.locator('.ed-start input[type=file]').first().setInputFiles(await sample());
    const tap = (name: string) => button(page, name).tap();
    await tap('Properties');
    await page.getByLabel('Fill', { exact: true }).uncheck();
    await tap('Stroke color');
    await page.getByLabel('Hex color').fill('#531298');
    await tap('Apply color');
    await tap('Done');
    await tap('Shapes');
    await page.getByRole('menuitemradio', { name: 'Ellipse' }).tap();
    const ellipse = page.locator('ellipse[data-object-id]');
    await expect(ellipse).toHaveAttribute('fill', 'none');
    await expect(ellipse).toHaveAttribute('stroke', '#531298');
    await tap('Properties');
    await tap('Fill color #ffffff');
    await tap('Outline color #000000');
    await expect(ellipse).toHaveAttribute('fill', '#ffffff');
    await expect(ellipse).toHaveAttribute('stroke', '#000000');
    await tap('Outline color');
    await page.getByRole('dialog').getByRole('button', { name: 'Outline: None' }).tap();
    await expect(ellipse).toHaveAttribute('stroke', 'none');
    await expect(ellipse).toHaveAttribute('fill', '#ffffff');
    await tap('Fill: None');
    await expect(ellipse).toHaveAttribute('fill', 'none');
    await expect(ellipse).toHaveAttribute('stroke', '#000000');
  } finally { await page.close(); }
});

test('toolbar shapes and text stay inside the panned page at high zoom', async ({ page }) => {
  await page.goto('/editor');
  await page.locator('.ed-start input[type=file]').first().setInputFiles(await sample());
  await expect(button(page, 'Shapes')).toBeEnabled();
  await page.getByLabel('Zoom', { exact: true }).selectOption('4');
  const view = page.locator('.ed-viewport');
  await expect(page.locator('.ed-paper > svg')).toHaveCSS('width', '2000px');
  for (const name of ['Rectangle', 'Ellipse', 'Line', 'Arrow', 'Text']) {
    await view.evaluate(el => el.scrollTo(650, 720));
    if (name === 'Text') {
      await button(page, 'Add text').click();
    } else {
      await button(page, 'Shapes').click();
      await page.getByRole('menuitemradio', { name, exact: true }).click();
    }
    const object = page.locator('[data-object-id]').first();
    // A horizontal SVG line has a zero-height bounding box even with a visible stroke.
    await expect(object).toBeAttached();
    const bounds = await view.evaluate(el => {
      const { left, top } = el.getBoundingClientRect();
      return { left, top, right: left + el.clientWidth, bottom: top + el.clientHeight, pan: el.scrollTop };
    });
    expect(bounds.pan).toBeGreaterThan(600);
    const box = (await object.boundingBox())!;
    expect(box.width).toBeGreaterThan(0);
    expect(box.x).toBeGreaterThanOrEqual(bounds.left);
    expect(box.y).toBeGreaterThanOrEqual(bounds.top);
    expect(box.x + box.width).toBeLessThanOrEqual(bounds.right);
    expect(box.y + box.height).toBeLessThanOrEqual(bounds.bottom);
    if (name !== 'Text') {
      await button(page, 'Undo').click();
      await expect(object).toHaveCount(0);
    }
  }
});

for (const touch of [true, false]) {
  test(`Editor contains ${touch ? 'touch' : 'trackpad'} pinch over controls and zooms only the rotated page`, async ({ browser }) => {
    const page = await browser.newPage({
      viewport: touch ? { width: 360, height: 780 } : { width: 1280, height: 810 },
      hasTouch: touch, isMobile: touch,
    });
    try {
      const pdf = await PDFDocument.create();
      pdf.addPage([640, 500]).setRotation(degrees(90));
      await page.goto('/editor?platform=' + (touch ? 'android' : 'web&shell=web'));
      await page.locator('.ed-start input[type=file]').first().setInputFiles({
        name: 'rotated.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()),
      });
      await expect(button(page, 'Shapes')).toBeEnabled();
      const zoom = page.getByLabel('Zoom', { exact: true });
      await zoom.selectOption('2');
      const cdp = await page.context().newCDPSession(page);
      const pinch = async (x: number, y: number, from: number, to: number) => {
        if (!touch) {
          await cdp.send('Input.synthesizePinchGesture', {
            x, y, scaleFactor: to / from, gestureSourceType: 'mouse', relativeSpeed: 500,
          });
          return;
        }
        for (let i = 0; i <= 6; i++) {
          await cdp.send('Input.dispatchTouchEvent', {
            type: i ? 'touchMove' : 'touchStart',
            touchPoints: [-1, 1].map((side, id) => ({ x: x + side * (from + (to - from) * i / 6), y, id })),
          });
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      };
      const chrome = () => page.evaluate(() => {
        const bar = document.querySelector('.ed-topbar')!.getBoundingClientRect();
        return [visualViewport!.scale, bar.x, bar.y, bar.width, bar.height];
      });
      const before = await chrome();
      const x = touch ? 180 : 600;
      await pinch(x, 25, 60, 95);
      await expect(zoom).toHaveValue('2');
      expect(await chrome()).toEqual(before);
      await pinch(x, 350, 60, 90);
      await expect(zoom).toHaveValue('3');
      expect(await chrome()).toEqual(before);
      if (touch) {
        await pinch(x, 350, 145, 12);
        await expect(zoom).toHaveValue('0.25');
        await pinch(x, 350, 30, 120);
        await expect(zoom).toHaveValue('1');
        expect(await chrome()).toEqual(before);
      }
    } finally {
      await page.close();
    }
  });
}

test('Editor clamps multiline text resize from a handle and numeric fields without losing text', async ({ page }) => {
  await page.goto('/editor');
  await page.locator('.ed-start input[type=file]').first().setInputFiles(await sample());
  await page.getByLabel('Zoom', { exact: true }).selectOption('1');
  await button(page, 'Add text').click();
  const text = 'Longer line one\nLine two';
  const inline = page.getByLabel('Inline text editor');
  await inline.fill(text);
  await inline.press('Control+Enter');
  const height = page.getByLabel('H (pt)', { exact: true });
  const width = page.getByLabel('W (pt)', { exact: true });
  const initial = Number(await height.inputValue());
  const grip = (await page.locator('[aria-label="Resize s"]').boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y - 60, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole('alert')).toHaveCount(0);
  const minimum = Number(await height.inputValue());
  expect(minimum).toBeLessThan(initial);
  expect(minimum).toBeGreaterThan(25);
  await button(page, 'Undo').click();
  await expect(height).toHaveValue(String(initial));
  await page.locator('.ed-transform summary').click();
  await height.fill('1');
  await height.blur();
  await expect(height).toHaveValue(String(minimum));
  const originalWidth = Number(await width.inputValue());
  await width.fill('1');
  await width.blur();
  expect(Number(await width.inputValue())).toBeGreaterThan(40);
  expect(Number(await width.inputValue())).toBeLessThan(originalWidth);
  await expect(page.getByLabel('Text content')).toHaveValue(text);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('unselected text has no box outline after editing and editable reopen', async ({ page }) => {
  await page.goto('/editor');
  const load = page.locator('.ed-start input[type=file]').first();
  await load.setInputFiles(await sample());
  await button(page, 'Add text').click();
  const inline = page.getByLabel('Inline text editor');
  await inline.fill('Clean preview');
  await inline.press('Control+Enter');
  const paper = page.locator('.ed-paper > svg');
  const text = paper.locator('[data-object-id] text');
  await expect(paper.locator('[data-selected-object]')).toBeVisible();
  const check = async () => {
    await paper.click({ position: { x: 180, y: 200 } });
    await expect(paper.locator('[data-selected-object]')).toHaveCount(0);
    await expect(text).toHaveText('Clean preview');
    await expect(text).toHaveCSS('stroke', 'none');
    await expect(paper.locator('[data-object-id] > rect').first()).toHaveCSS('stroke', 'none');
  };
  await check();
  const download = page.waitForEvent('download');
  await button(page, 'Save PDF').click();
  const buffer = await readFile(await (await download).path());
  await page.goto('/editor');
  await load.setInputFiles({ name: 'reopened.pdf', mimeType: 'application/pdf', buffer });
  await check();
});

test('a minimum single glyph box grows to fit a wider font and new content', async ({ page }) => {
  await page.goto('/editor');
  await page.locator('.ed-start input[type=file]').first().setInputFiles(await sample());
  await button(page, 'Add text').click();
  const inline = page.getByLabel('Inline text editor');
  await inline.fill('i');
  await inline.press('Control+Enter');
  await page.locator('.ed-transform summary').click();
  const width = page.getByLabel('W (pt)', { exact: true });
  const height = page.getByLabel('H (pt)', { exact: true });
  for (const field of [width, height]) {
    await field.fill('1');
    await field.blur();
  }
  const min = Number(await width.inputValue());
  expect(min).toBeCloseTo(8 + 14 * 0.222, 1);
  await page.getByLabel('Font size (pt)').fill('28');
  await page.getByLabel('Font size (pt)').blur();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(Number(await width.inputValue())).toBeCloseTo(8 + 28 * 0.222, 1);
  await page.getByLabel('Text content').fill('W');
  await page.getByLabel('Text content').blur();
  await expect(button(page, 'Save PDF')).toBeEnabled();
  expect(Number(await width.inputValue())).toBeCloseTo(8 + 28 * 0.944, 1);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('phone text handles stay outside the glyphs at fit zoom', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 393, height: 835 }, hasTouch: true });
  try {
    await page.goto('/editor?platform=android');
    await page.locator('.ed-start input[type=file]').first().setInputFiles(await sample());
    await button(page, 'Add text').tap();
    await page.getByLabel('Text content').fill('Size check');
    await page.getByLabel('Text content').blur();
    await page.locator('.ed-transform summary').tap();
    for (const axis of ['H', 'W']) {
      const field = page.getByLabel(axis + ' (pt)', { exact: true });
      await field.fill('1');
      await field.blur();
    }
    await button(page, 'Done').tap();
    const text = page.locator('[data-object-id] text');
    await expect(text).toBeVisible();
    const overlap = await text.evaluate(el => {
      const t = el.getBoundingClientRect();
      return Array.from(document.querySelectorAll('[data-handle] rect')).filter(handle => {
        const h = handle.getBoundingClientRect();
        return h.left < t.right && h.right > t.left && h.top < t.bottom && h.bottom > t.top;
      }).length;
    });
    expect(await page.locator('[data-handle] rect').count()).toBe(8);
    expect(overlap).toBe(0);
  } finally {
    await page.close();
  }
});

test('phone tool strip presents whole icons at both ends with reachable touch targets', async ({ page }) => {
  await page.goto('/editor?platform=android');
  await page.locator('.ed-start input[type=file]').first().setInputFiles(await sample());
  const strip = page.locator('.ed-tool-group');
  await strip.waitFor();
  for (const width of [320, 360, 393, 411, 430]) {
    await page.setViewportSize({ width, height: 740 });
    for (const end of [false, true]) {
      const clipped = await strip.evaluate((bar, end) => {
        bar.scrollLeft = end ? bar.scrollWidth : 0;
        const bounds = bar.getBoundingClientRect();
        return Array.from(bar.querySelectorAll(':scope > button')).filter(button => {
          const r = button.getBoundingClientRect();
          const icon = button.querySelector('svg')!.getBoundingClientRect();
          if (!r.width || icon.right <= bounds.left || icon.left >= bounds.right) return false;
          return icon.left < bounds.left || icon.right > bounds.right || r.width < 44 || r.height < 44;
        }).map(button => button.ariaLabel);
      }, end);
      expect(clipped, String(width)).toEqual([]);
    }
  }
});

test('initial Editor open uses the shared full-screen loading screen without duplicate inline loader', async ({ page }) => {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      const loaders = document.querySelectorAll('.processing-full-loading-screen, .ed-page-loading, .pdf-full-loading-screen');
      if (loaders.length > 1) document.documentElement.dataset.duplicateLoaders = 'true';
      if (document.querySelector('.ed-page-loading')) document.documentElement.dataset.inlineLoader = 'true';
      if (document.documentElement?.dataset.changingPage && document.querySelector('.processing-full-loading-screen')) {
        document.documentElement.dataset.fullOnChange = 'true';
      }
    }).observe(document, { childList: true, subtree: true });
    let delayed = false;
    const orig = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: unknown, ...rest: unknown[]) {
      if (!delayed && document.querySelector('.ed-ws')) {
        delayed = true;
        window.setTimeout(() => {
          (orig as (this: Worker, msg: unknown, ...args: unknown[]) => void).call(this, message, ...rest);
        }, 400);
        return;
      }
      return (orig as (this: Worker, msg: unknown, ...args: unknown[]) => void).call(this, message, ...rest);
    };
  });
  await page.goto('/editor?platform=web&shell=web');
  await page
    .locator('.ed-start input[type=file]')
    .first()
    .setInputFiles(await sample());
  const loader = page.locator('.processing-full-loading-screen');
  await expect(loader).toBeVisible();
  await expect(loader).toContainText('Opening PDF Editor');
  await expect(page.locator('.ed-page-loading')).toHaveCount(0);
  await expect(loader).toBeHidden();
  await expect(button(page, 'Add text')).toBeEnabled();
  const root = page.locator('html');
  await expect(root).not.toHaveAttribute('data-inline-loader', 'true');
  await root.evaluate((el) => { el.dataset.changingPage = 'true'; });
  await button(page, 'Next page').click();
  await expect(root).toHaveAttribute('data-inline-loader', 'true');
  await expect(page.locator('canvas[aria-label="Original PDF page 2"]')).toBeVisible();
  await expect(button(page, 'Add text')).toBeEnabled();
  await expect(page.locator('.ed-page-loading')).toHaveCount(0);
  await expect(root).not.toHaveAttribute('data-full-on-change', 'true');
  await expect(root).not.toHaveAttribute('data-duplicate-loaders', 'true');
});
