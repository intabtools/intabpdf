import { test, expect, type Page } from '@playwright/test';
import {
  concatTransformationMatrix,
  pushGraphicsState,
  popGraphicsState,
  PDFDocument,
  PDFName,
  PDFString,
} from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const count = (p: Page) => p.getByLabel('Output page', { exact: true }).locator('option');
async function open(p: Page, n = 30, android = false) {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= n; i++) {
    const page = doc.addPage([i === 2 ? 521 : 533, 842]);
    page.drawText('LECTURE' + i, { x: 38, y: 750, size: 24 });
    page.drawRectangle({ x: 0, y: 824, width: page.getWidth(), height: 18 });
    const c = doc.context;
    const stream = c.register(c.stream('data ' + i, { Type: 'EmbeddedFile' }));
    const spec = c.register(
      c.obj({ Type: 'Filespec', F: PDFString.of('page.txt'), EF: { F: stream }, AFRelationship: 'Data' }),
    );
    page.node.set(PDFName.of('AF'), c.obj([spec]));
  }
  const bytes = Buffer.from(await doc.save());
  await p.goto('/tool/combine-pages' + (android ? '?platform=android' : ''));
  await p
    .locator('.dz input')
    .first()
    .setInputFiles({ name: 'Notes.pdf', mimeType: 'application/pdf', buffer: bytes });
  await button(p, 'Crop').waitFor();
  return bytes;
}
async function first(p: Page) {
  await button(p, 'Crop').click();
  await button(p, 'Top').click();
  await button(p, 'Apply crop').click();
}
async function add(p: Page, remove = true) {
  await button(p, 'Crop & add another page').click();
  await button(p, 'Crop & add').click();
  await button(p, 'Top').click();
  const check = p.getByRole('checkbox', { name: /Remove original Page 2/ });
  await expect(check).not.toBeChecked();
  if (remove) await check.check();
  await button(p, 'Add crop').click();
}
async function download(p: Page) {
  const pending = p.waitForEvent('download');
  await button(p, 'Save PDF').click();
  const path = await (await pending).path();
  execFileSync('qpdf', ['--check', path]);
  return readFile(path);
}
function render(bytes: Buffer, page: number, width: number) {
  const buf = execFileSync('pdftoppm', ['-gray', '-singlefile', '-f', String(page), '-r', '72', '-'], {
    input: bytes,
  });
  const header = Buffer.from('P5\n' + width + ' 842\n255\n');
  expect(buf.subarray(0, header.length).equals(header)).toBe(true);
  expect(buf.length).toBe(header.length + width * 842);
  return buf.subarray(header.length);
}
test('student workflow previews real bytes, preserves AF owners and pixels, and returns with undo', async ({
  page: p,
}) => {
  const src = await open(p);
  await expect(p.locator('.cp-paper')).toBeInViewport({ ratio: 1 });
  await first(p);
  await expect(count(p)).toHaveCount(30);
  await add(p);
  await expect(count(p)).toHaveCount(29);
  await p.evaluate(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (m, ...args: unknown[]) {
      if (m.operation === 'compose')
        this.addEventListener(
          'message',
          (e) => {
            const w = window as Window & { generated?: number[] };
            if (e.data.ok && !w.generated) w.generated = Array.from(e.data.result);
          },
          { once: true },
        );
      return Reflect.apply(post, this, [m, ...args]);
    };
  });
  await button(p, 'Preview').click();
  await expect(p.locator('[aria-label="Generated PDF"] canvas')).toBeVisible();
  await expect(p.locator('[data-region]')).toHaveCount(0);
  await button(p, 'Next page').click();
  await expect(p.getByLabel('Output page', { exact: true })).toHaveValue('1');
  await button(p, 'Back to editing').click();
  await expect(p.getByLabel('Output page', { exact: true })).toHaveValue('0');
  await button(p, 'Preview').click();
  await button(p, 'Back to editing').waitFor();
  const preview = await p.evaluate(() => (window as Window & { generated?: number[] }).generated);
  expect(preview).toBeTruthy();
  const bytes = await download(p);
  expect(bytes.equals(Buffer.from(preview!))).toBe(true);
  const doc = await PDFDocument.load(bytes);
  expect(doc.getPageCount()).toBe(29);
  expect(doc.getPage(0).getSize()).toEqual({ width: 533, height: 842 });
  const n = PDFName.of;
  const forms = doc.getPage(0).node.Resources()!.lookup(n('XObject')) as import('pdf-lib').PDFDict;
  const all = [
    ...forms.keys().map((k) => (forms.lookup(k) as import('pdf-lib').PDFStream).dict),
    ...doc
      .getPages()
      .slice(1)
      .map((x) => x.node),
  ];
  expect(all).toHaveLength(30);
  for (const [i, v] of all.entries()) {
    const af = v.lookup(n('AF')) as import('pdf-lib').PDFArray;
    const spec = af.lookup(0) as import('pdf-lib').PDFDict;
    const stream = (spec.lookup(n('EF')) as import('pdf-lib').PDFDict).lookup(
      n('F'),
    ) as import('pdf-lib').PDFStream;
    expect(Buffer.from(stream.getContents()).toString()).toBe('data ' + (i + 1));
  }
  const expected = Buffer.alloc(533 * 842, 255);
  render(src, 1, 533).copy(expected, 0, 0, 533 * 421);
  const lower = render(src, 2, 521);
  for (let i = 0; i < 421; i++) lower.copy(expected, 533 * (421 + i) + 6, 521 * i, 521 * (i + 1));
  expect(render(bytes, 1, 533).equals(expected)).toBe(true);
  const text = execFileSync('pdftotext', ['-layout', '-', '-'], { input: bytes, encoding: 'utf8' });
  expect(text.match(/LECTURE\d+/g)).toEqual(Array.from({ length: 30 }, (_, i) => 'LECTURE' + (1 + i)));
  await button(p, 'Change settings').click();
  await button(p, 'Undo').click();
  await expect(count(p)).toHaveCount(30);
  await button(p, 'Redo').click();
  await expect(count(p)).toHaveCount(29);
});
test('restore, retain, swap, re-crop and reuse on a new blank sheet', async ({ page: p }) => {
  await open(p, 3);
  await first(p);
  await add(p, false);
  await expect(count(p)).toHaveCount(3);
  await button(p, 'Undo').click();
  await add(p);
  await button(p, 'Restore original Page 2').click();
  await button(p, 'Restore original · 3 pages').click();
  await expect(count(p)).toHaveCount(3);
  await button(p, 'Undo').click();
  await button(p, 'Swap').click();
  await expect(p.locator('[data-region="0"][aria-pressed=true]')).toHaveAccessibleName(/Page 2/);
  await button(p, 'Re-crop').click();
  await button(p, 'Reset crop').click();
  await button(p, 'Apply crop').click();
  await button(p, 'Adjust crop').click();
  await button(p, 'Bottom').click();
  await button(p, 'Apply crop').click();
  await expect(button(p, 'Reuse Page 2 · Crop 2')).toBeVisible();
  await button(p, 'Blank page').click();
  await button(p, 'Auto arrange').click();
  await button(p, 'Reuse Page 2 · Crop 2').click();
  await button(p, 'Use saved crop').click();
  await p.getByRole('dialog').getByRole('button', { name: 'Add content', exact: true }).click();
  await expect(count(p)).toHaveCount(3);
  const bytes = await download(p);
  const text = execFileSync('pdftotext', ['-layout', '-', '-'], { encoding: 'utf8', input: bytes });
  expect(text.match(/LECTURE\d+/g)).toEqual(['LECTURE1', 'LECTURE2', 'LECTURE3']);
});
test('drag, resize, collision rollback, precise controls, turns, layout cancel and history', async ({
  page: p,
}) => {
  await open(p, 3);
  await first(p);
  await add(p);
  const selected = p.locator('[aria-pressed=true][data-region]');
  const drag = async (sel: string, x: number, y: number) => {
    const r = (await p.locator(sel).boundingBox())!;
    const a = r.x + r.width / 2,
      b = r.y + r.height / 2;
    await p.mouse.move(a, b);
    await p.mouse.down();
    await p.mouse.move(a + x, b + y, { steps: 7 });
    await p.mouse.up();
  };
  const original = await selected.getAttribute('style');
  await drag('[data-corner=se]', -60, -55);
  const smaller = await selected.getAttribute('style');
  expect(smaller).not.toBe(original);
  await drag('[data-region="1"][aria-pressed]', 25, 20);
  const moved = await selected.getAttribute('style');
  expect(moved).not.toBe(smaller);
  await drag('[data-region="1"][aria-pressed]', 0, -65);
  await expect(p.getByText(/No room here/)).toBeVisible();
  expect(await selected.getAttribute('style')).toBe(moved);
  await button(p, 'Undo').click();
  expect(await selected.getAttribute('style')).toBe(smaller);
  await button(p, 'Redo').click();
  await button(p, 'Move & resize').click();
  await p.getByLabel('Scale (%)', { exact: true }).fill('50');
  await button(p, 'Apply position').click();
  await button(p, 'More actions').click();
  await button(p, 'Rotate 90°').click();
  const rotated = await selected.boundingBox();
  expect(rotated!.height).toBeGreaterThan(rotated!.width);
  await button(p, 'Layout').click();
  await p.getByRole('radio', { name: 'Grid' }).click();
  await button(p, 'Cancel').click();
  expect(await selected.boundingBox()).toEqual(rotated);
  await button(p, 'Layout').click();
  await p.getByRole('radio', { name: 'Grid' }).click();
  await button(p, 'Auto arrange').click();
  await button(p, 'Undo').click();
  expect(await selected.boundingBox()).toEqual(rotated);
  const doc = await PDFDocument.load(await download(p));
  expect(doc.getPageCount()).toBe(2);
});

test('full pages require a fit decision and a failed save retries identical bytes', async ({ page: p }) => {
  await open(p, 2);
  await button(p, 'Add content').click();
  await button(p, 'Use whole page').click();
  await p.getByRole('checkbox').check();
  await p.getByRole('dialog').getByRole('button', { name: 'Add content' }).click();
  await expect(count(p)).toHaveCount(2);
  await button(p, 'Fit together · 50%').click();
  await expect(count(p)).toHaveCount(1);
  await p.evaluate(() => {
    const create = URL.createObjectURL;
    URL.createObjectURL = (blob) => {
      URL.createObjectURL = create;
      if (blob instanceof Blob) (window as Window & { failedSave?: Blob }).failedSave = blob;
      throw Error('Interrupted save');
    };
  });
  await button(p, 'Save PDF').click();
  await expect(
    p.getByText('Could not save the PDF. Check folder access and free space, then try again.', { exact: true }),
  ).toBeVisible();
  await expect(p.getByText('Interrupted save', { exact: true })).toHaveCount(0);
  const before = await p.evaluate(async () => {
    const blob = (window as Window & { failedSave?: Blob }).failedSave;
    if (!blob) throw new Error('Missing interrupted download');
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  const bytes = await download(p);
  expect(bytes.equals(Buffer.from(before))).toBe(true);
  await button(p, 'Change settings').click();
  await expect(count(p)).toHaveCount(1);
  await button(p, 'Undo').click();
  await expect(count(p)).toHaveCount(2);
});
test('manual edits survive a temporary preview failure, move and undo', async ({ page: p }) => {
  await open(p, 2);
  await first(p);
  await button(p, 'Blank page').click();
  await button(p, 'Auto arrange').click();
  await button(p, 'Previous page').click();
  await button(p, 'Select region 1 · Page 1 · Crop 1').click();
  await button(p, 'More actions').click();
  await button(p, 'Move to page').click();
  await button(p, 'Page 2 · Blank').click();
  await expect(p.getByLabel('Output page', { exact: true })).toHaveValue('1');
  await p.evaluate(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (m, ...args: unknown[]) {
      if (m.operation !== 'compose') return Reflect.apply(post, this, [m, ...args]);
      Worker.prototype.postMessage = post;
      setTimeout(
        () =>
          this.dispatchEvent(
            new MessageEvent('message', { data: { ok: false, id: m.id, error: 'Worker timed out' } }),
          ),
        10,
      );
    };
  });
  await button(p, 'Preview').click();
  await expect(p.locator('.intab-toast')).toContainText('Your changes are safe');
  await expect(count(p)).toHaveCount(3);
  await button(p, 'Preview').click();
  await button(p, 'Back to editing').click();
  await button(p, 'Undo').click();
  await expect(p.getByLabel('Output page', { exact: true })).toHaveValue('0');
  await button(p, 'Undo').click();
  await button(p, 'Undo').click();
  await expect(count(p)).toHaveCount(2);
  const doc = await PDFDocument.load(await download(p));
  expect(doc.getPageCount()).toBe(2);
});

test.describe('narrow touch canvas', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 700 } });
  test('tap through 30 to 29, pinch without moving a crop, reorient, preview and save', async ({
    page: p,
  }) => {
    await open(p, 30, true);
    const tap = async (name: string) => button(p, name).tap();
    await tap('Crop');
    await tap('Top');
    await tap('Apply crop');
    await tap('Crop & add another page');
    await tap('Crop & add');
    await tap('Top');
    const check = p.getByRole('checkbox');
    await expect(check).not.toBeChecked();
    await check.tap();
    await expect(p.getByText(/30 → 29 pages/)).toBeInViewport();
    await tap('Add crop');
    await expect(count(p)).toHaveCount(29);
    const paper = p.locator('.cp-paper');
    await expect(paper).toBeInViewport({ ratio: 1 });
    const rect = (await paper.boundingBox())!;
    const region = p.locator('[data-region="1"][aria-pressed]');
    const style = await region.getAttribute('style');
    const c = await p.context().newCDPSession(p);
    const points = (d: number) =>
      [-1, 1].map((sign, i) => ({
        x: rect.x + rect.width / 2 + sign * d,
        y: rect.y + rect.height * 0.7,
        id: i + 1,
      }));
    await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(20) });
    for (let d = 23; d <= 50; d += 3)
      await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(d) });
    await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await c.detach();
    expect((await paper.boundingBox())!.width).toBeGreaterThan(rect.width * 1.5);
    expect(await region.getAttribute('style')).toBe(style);
    await tap('Fit page');
    await p.setViewportSize({ width: 812, height: 375 });
    await expect(button(p, 'Save PDF')).toBeInViewport();
    await expect(paper).toBeInViewport({ ratio: 1 });
    expect(await region.getAttribute('style')).toBe(style);
    await p.setViewportSize({ width: 390, height: 844 });
    await tap('Swap');
    await tap('Undo');
    await tap('Preview');
    await expect(p.locator('[aria-label="Generated PDF"] canvas')).toBeVisible();
    await p.keyboard.press('Escape');
    await expect(button(p, 'Re-crop')).toBeVisible();
    await tap('Preview');
    await button(p, 'Back to editing').waitFor();
    expect((await PDFDocument.load(await download(p))).getPageCount()).toBe(29);
    await expect(p.locator('.app > .hdr')).toBeVisible();
    await expect(p.getByRole('navigation', { name: 'Bottom navigation bar' })).toBeVisible();
  });
});

test('drop a saved crop on paper, nudge, rotate, and verify the printed edge independently', async ({
  page: p,
}) => {
  await open(p, 1);
  await first(p);
  await button(p, 'Blank page').click();
  await button(p, 'Auto arrange').click();
  const paper = p.locator('.cp-paper');
  await button(p, 'Reuse Page 1 · Crop 1').dragTo(paper);
  const region = p.locator('[data-region="0"][aria-pressed=true]');
  await expect(region).toBeVisible();
  const prior = await region.getAttribute('style');
  await region.press('ArrowDown');
  expect(await region.getAttribute('style')).not.toBe(prior);
  await button(p, 'Move & resize').click();
  await p.getByLabel('Top (pt)').fill('0');
  await button(p, 'Apply position').click();
  await button(p, 'More actions').click();
  await button(p, 'Rotate 90°').click();
  await button(p, 'Move & resize').click();
  await p.getByLabel('Left (pt)').fill('112');
  await p.getByLabel('Top (pt)').fill('309');
  await button(p, 'Apply position').click();
  await button(p, 'Preview').click();
  await expect(p.locator('[aria-label="Generated PDF"] canvas')).toBeVisible();
  const bytes = await download(p);
  const raster = render(bytes, 2, 533);
  // Source top stripe rotates to the far right and reaches the bottom of the paper.
  for (let y = 309; y < 842; y++) {
    const offset = y * 533;
    expect(raster[offset + 532]).toBe(0);
    expect(raster[offset + 515]).toBe(0);
    expect(raster[offset + 514]).toBe(255);
  }
  expect(raster[309 * 533 - 1]).toBe(255);
  // Compare both renderers to independently drawn marks. Cairo re-encodes
  // text on the print path, so compare like-for-like with the same renderer.
  const control = await PDFDocument.create();
  const pg = control.addPage([533, 842]);
  pg.pushOperators(pushGraphicsState(), concatTransformationMatrix(0, -1, 1, 0, 441, 495));
  pg.drawText('LECTURE1', { x: 0, y: 0, size: 24 });
  pg.pushOperators(popGraphicsState());
  pg.drawRectangle({ x: 515, y: 0, width: 18, height: 533 });
  const reference = Buffer.from(await control.save());
  const print = (input: Buffer) =>
    execFileSync('pdftocairo', ['-pdf', '-origpagesizes', '-', '-'], { input });
  expect(raster.equals(render(reference, 1, 533))).toBe(true);
  expect(render(print(bytes), 2, 533).equals(render(print(reference), 1, 533))).toBe(true);
});

test.describe('short Android landscape', () => {
  test.use({ hasTouch: true, viewport: { width: 740, height: 360 } });
  test('selection keeps zoom controls accessible and the crop fits the dialog', async ({ page: p }) => {
    await open(p, 3, true);
    await expect(p.getByText('Combine Pages', { exact: true }).filter({ visible: true })).toHaveCount(1);
    await first(p);
    await button(p, 'Crop & add another page').tap();
    await button(p, 'Crop & add').tap();
    await button(p, 'Top').tap();
    await expect(p.locator('[data-handle=n]')).toBeInViewport();
    await expect(button(p, 'Add crop')).toBeInViewport({ ratio: 1 });
    await button(p, 'Add crop').tap();
    for (const name of ['Zoom in', 'Fit page', 'Move & resize', 'Undo', 'Sources', 'Layout']) {
      expect(
        await button(p, name).evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }),
        name,
      ).toBe(true);
    }
  });
});

test.describe('small landscape phone', () => {
  test.use({ hasTouch: true, viewport: { width: 568, height: 320 } });
  test('keeps the output count and crop preview visible without scrolling', async ({ page: p }) => {
    await open(p, 30, true);
    const selector = p.getByLabel('Output page', { exact: true });
    await expect.soft(selector).toBeInViewport({ ratio: 1 });
    expect.soft(await selector.evaluate((el) => el.clientWidth)).toBeGreaterThanOrEqual(72);
    await button(p, 'Crop').tap();
    await expect(button(p, 'Preview output')).toBeInViewport({ ratio: 1 });
    await button(p, 'Top').tap();
    await button(p, 'Apply crop').tap();
    await button(p, 'Crop & add another page').tap();
    await button(p, 'Crop & add').tap();
    await button(p, 'Top').tap();
    await p.getByRole('checkbox').tap();
    await expect(button(p, 'Add crop')).toBeInViewport({ ratio: 1 });
  });
});

for (const platform of ['android', 'electron']) {
  test(`first paint stays behind one loader on fresh and restored ${platform} imports`, async ({
    page: p,
  }) => {
    await p.setViewportSize(
      platform === 'android' ? { width: 392, height: 835 } : { width: 1280, height: 800 },
    );
    await p.goto('/tool/combine-pages?platform=' + platform);
    await p.locator('.dz input').first().waitFor({ state: 'attached' });
    const doc = await PDFDocument.create();
    doc.addPage([300, 600]).drawText('First');
    doc.addPage([300, 600]).drawText('Second');
    const file = { name: 'two.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
    async function inspectTransition(restore: boolean) {
      await p.evaluate((restoring) => {
        const root = document.documentElement;
        const frames: string[] = [];
        let first: Element | null = null;
        const check = () => {
          const visible = (s: string) =>
            Array.from(document.querySelectorAll(s)).some((el) => el.getClientRects().length);
          const overlay = document.querySelector('.processing-full-loading-screen');
          const state = visible('.tp-staged, .tp .spin, .tp .card.opts, .cp-work')
            ? 'staged'
            : overlay
              ? (first ??= overlay) === overlay
                ? 'loading'
                : 'second loader'
              : visible('.desk-stage canvas')
                ? 'ready'
                : 'gap';
          if (frames.at(-1) !== state) frames.push(state);
          root.dataset.entryFrames = frames.join(',');
          if (state !== 'ready') requestAnimationFrame(check);
        };
        const trigger = document.querySelector(restoring ? '.done' : '.dz input')!;
        trigger.addEventListener(restoring ? 'click' : 'change', () => requestAnimationFrame(check), {
          once: true,
          capture: true,
        });
        delete root.dataset.entryFrames;
      }, restore);
      if (restore) await button(p, 'Change settings').click();
      else await p.locator('.dz input').first().setInputFiles(file);
      await expect(p.locator('.desk-stage canvas')).toBeVisible();
      await expect(p.locator('html')).toHaveAttribute('data-entry-frames', 'loading,ready');
      await expect(p.locator('.tp-staged')).toBeHidden();
    }
    await inspectTransition(false);
    if (platform === 'android') await button(p, 'Sources').click();
    await button(p, 'Select pages').click();
    await expect(p.locator('.tp-staged')).toBeHidden();
    await button(p, 'Select all').click();
    await button(p, 'Create PDF').click();
    await button(p, 'Change settings').waitFor();
    await inspectTransition(true);
    await expect(count(p)).toHaveCount(1);
    await expect(p.locator('[data-region][aria-pressed]')).toHaveCount(2);
    await button(p, 'Undo').click();
    await expect(p.getByRole('region', { name: 'Choose PDF content' })).toBeVisible();
  });

  test(`single PDF enters the canvas directly on ${platform} with one continuous import`, async ({
    page: p,
  }) => {
    await p.setViewportSize(
      platform === 'android' ? { width: 392, height: 835 } : { width: 1280, height: 800 },
    );
    await p.route('**/src/viewer/renderPage.ts*', async (route) => {
      if (route.request().url().includes('real-source')) return route.continue();
      await route.fulfill({
        contentType: 'text/javascript',
        body: `
          export * from '/src/viewer/renderPage.ts?real-source';
          import { loadPdf as load } from '/src/viewer/renderPage.ts?real-source';
          export async function loadPdf(...args) {
            await new Promise(resolve => setTimeout(resolve, 350));
            return load(...args);
          }
        `,
      });
    });
    await p.goto('/tool/combine-pages?platform=' + platform);
    await p.locator('.dz input').first().waitFor({ state: 'attached' });
    const initialHistory = await p.evaluate(() => {
      const root = document.documentElement;
      let last: Element | null = null;
      let loaders = 0;
      function frame() {
        const overlay = document.querySelector('.processing-full-loading-screen');
        if (overlay && overlay !== last) root.dataset.imports = String(++loaders);
        last = overlay;
        for (const sel of ['.tp-staged', '.tp .spin', '.tp .card.opts', '.cp-work']) {
          if (document.querySelector(sel)?.getClientRects().length) root.dataset.intermediate = sel;
        }
        if (!document.querySelector('.cp-desk')) requestAnimationFrame(frame);
      }
      frame();
      return history.length;
    });
    const doc = await PDFDocument.create();
    doc.addPage([300, 600]);
    doc.addPage([300, 600]);
    const file = { name: 'first.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
    await p.locator('.dz input').first().setInputFiles(file);
    await expect(p.locator('.cp-desk .cp-paper canvas')).toBeVisible();
    await expect(p.locator('html')).not.toHaveAttribute('data-intermediate', /.+/);
    await expect(p.locator('html')).toHaveAttribute('data-imports', '1');
    expect(await p.evaluate(() => history.length)).toBe(initialHistory);
    await button(p, 'More actions').click();
    await button(p, 'Page settings').click();
    await expect(button(p, 'Page layout')).toBeVisible();
    await button(p, 'Back to workspace').click();
    await button(p, 'Remove first.pdf').click();
    await button(p, 'Close PDF').click();
    await p
      .locator('.dz input')
      .first()
      .setInputFiles({ ...file, name: 'second.pdf' });
    await expect(button(p, 'Remove second.pdf')).toBeVisible();
    await expect(button(p, 'Crop')).toBeVisible();
    await expect(p.locator('.cp-work')).toHaveCount(0);
  });
}

test('inspection and preparation failures release the loader for removal and retry', async ({ page: p }) => {
  await p.route('**/src/viewer/renderPage.ts*', async (route) => {
    if (route.request().url().includes('real-prepare')) return route.continue();
    await route.fulfill({
      contentType: 'text/javascript',
      body: `
        export * from '/src/viewer/renderPage.ts?real-prepare';
        import { loadPdf as load } from '/src/viewer/renderPage.ts?real-prepare';
        let fail = true;
        export async function loadPdf(...args) {
          if (!fail) return load(...args);
          fail = false;
          await new Promise(resolve => setTimeout(resolve, 320));
          throw new Error('simulated failure');
        }
      `,
    });
  });
  await p.goto('/tool/combine-pages?platform=android');
  const input = p.locator('.dz input').first();
  await input.setInputFiles({ name: 'bad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-bad') });
  await expect(p.getByRole('alert')).toBeVisible();
  await button(p, 'Remove bad.pdf').click();
  await input.setInputFiles('e2e/fixtures/sample.pdf');
  await expect(p.locator('.processing-full-loading-screen')).toBeVisible();
  await expect(button(p, 'Retry preview')).toBeVisible();
  await expect(p.locator('.processing-full-loading-screen')).toHaveCount(0);
  await button(p, 'Retry preview').click();
  await expect(p.locator('.cp-desk .cp-paper canvas')).toBeVisible();
  await expect(button(p, 'Remove sample.pdf')).toBeVisible();
  await expect(p.locator('.cp-work')).toHaveCount(0);
});

test.describe('Android document workspace', () => {
  test.use({ hasTouch: true, viewport: { width: 392, height: 835 } });
  test('one finger pans over a zoomed selection without moving it or changing history', async ({
    page: p,
  }) => {
    await open(p, 3, true);
    await first(p);
    await add(p);
    const stage = p.locator('.desk-stage');
    const selected = p.locator('[data-region="1"][aria-pressed="true"]');
    const style = await selected.getAttribute('style');
    await button(p, 'Zoom in').tap();
    await button(p, 'Zoom in').tap();
    const before = await stage.evaluate((s) => [s.scrollLeft, s.scrollTop]);
    const box = (await selected.boundingBox())!;
    const c = await p.context().newCDPSession(p);
    const point = (i: number) => [{ id: 1, x: box.x + box.width / 2 - i * 5, y: box.y + 135 - i * 9 }];
    await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(0) });
    for (let i = 1; i <= 10; i++)
      await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(i) });
    await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await c.detach();
    const after = await stage.evaluate((s) => [s.scrollLeft, s.scrollTop]);
    expect(after[0] - before[0]).toBeGreaterThan(40);
    expect(after[1] - before[1]).toBeGreaterThan(80);
    await expect(p.locator('.desk-warning')).toHaveCount(0);
    await expect(selected).toHaveAttribute('style', style!);
    await button(p, 'Fit page').tap();
    await button(p, 'Undo').tap();
    await expect(count(p)).toHaveCount(3);
    await button(p, 'Redo').tap();
    await expect(selected).toHaveAttribute('style', style!);
  });

  test('a deliberate hold still drags a selected crop when zoomed', async ({ page: p }) => {
    await open(p, 2, true);
    await first(p);
    await button(p, 'Zoom in').tap();
    const selected = p.locator('[data-region="0"][aria-pressed="true"]');
    const before = (await selected.boundingBox())!;
    const c = await p.context().newCDPSession(p);
    const point = (dy: number) => [{ id: 1, x: 180, y: before.y + before.height / 2 + dy }];
    await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(0) });
    await p.waitForTimeout(420);
    for (const dy of [12, 24, 36, 48])
      await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(dy) });
    await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await c.detach();
    expect((await selected.boundingBox())!.y - before.y).toBeCloseTo(48, 0);
    // Chromium suppresses a new tap immediately after releasing a long press.
    await p.waitForTimeout(400);
    await button(p, 'Undo').tap();
    await expect.poll(async () => (await selected.boundingBox())!.y).toBeCloseTo(before.y, 0);
  });

  test('unlocked input keeps the security warning and a usable landscape canvas', async ({ page: p }) => {
    const doc = await PDFDocument.create();
    for (const i of [1, 2]) doc.addPage([533, 842]).drawText('Page ' + i, { x: 30, y: 780 });
    doc.catalog.set(PDFName.of('MarkInfo'), doc.context.obj({ Marked: true }));
    doc.catalog.getOrCreateViewerPreferences().setPrintPageRange({ start: 1, end: 1 });
    const path = test.info().outputPath('input.pdf');
    await writeFile(path, await doc.save());
    const buffer = execFileSync('qpdf', [
      '--object-streams=disable',
      '--encrypt',
      'test',
      'owner',
      '256',
      '--',
      path,
      '-',
    ]);
    await p.goto('/tool/combine-pages?platform=android');
    await p
      .locator('.dz input')
      .first()
      .setInputFiles({ name: 'protected.pdf', mimeType: 'application/pdf', buffer });
    await p.locator('input[type=password]').fill('test');
    await button(p, 'Unlock for editing').tap();
    await first(p);
    await add(p);
    await p.setViewportSize({ width: 568, height: 320 });
    const notice = p.locator('.desk-notices');
    await expect(notice.locator('.notice-banner')).toHaveCount(1);
    await expect(notice.locator('.notice-banner').getByRole('switch')).toHaveCount(1);
    await expect(p.getByText('Output will be unencrypted')).toBeInViewport();
    await expect(button(p, 'Review details')).toBeInViewport({ ratio: 1 });
    await expect(p.getByRole('switch', { name: /Allow removing/ })).toBeInViewport();
    await expect(button(p, 'Save PDF')).toBeDisabled();
    await expect(button(p, 'Fit page')).toBeInViewport({ ratio: 1 });
    await expect.poll(() => p.locator('.cp-paper').evaluate((el) => el.clientHeight)).toBeGreaterThan(45);
  });

  test('multiple removal warnings leave room for paper and details never grant consent', async ({
    page: p,
  }) => {
    const doc = await PDFDocument.create();
    for (const i of [1, 2]) doc.addPage([533, 842]).drawText('Page ' + i, { x: 30, y: 780 });
    doc.catalog.set(PDFName.of('MarkInfo'), doc.context.obj({ Marked: true }));
    doc.catalog.set(PDFName.of('PieceInfo'), doc.context.obj({}));
    doc.catalog.getOrCreateViewerPreferences().setPrintPageRange({ start: 1, end: 1 });
    doc.getPage(0).node.set(PDFName.of('Metadata'), doc.context.register(doc.context.stream('page info')));
    await p.goto('/tool/combine-pages?platform=android');
    await p
      .locator('.dz input')
      .first()
      .setInputFiles({
        name: 'structured.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from(await doc.save()),
      });
    await first(p);
    await add(p);
    const consent = p.getByRole('switch', { name: 'Allow removing affected document structures' });
    await expect(consent).toHaveAttribute('aria-checked', 'false');
    for (const [width, height] of [
      [392, 835],
      [835, 364],
    ]) {
      await p.setViewportSize({ width, height });
      await expect
        .poll(() => p.locator('.desk-stage').evaluate((s) => s.clientHeight))
        .toBeGreaterThan(height > width ? 460 : 130);
      await expect(consent).toBeInViewport({ ratio: 1 });
      await expect(button(p, 'Save PDF')).toBeDisabled();
      const details = button(p, 'Review details');
      const stage = p.locator('.desk-stage');
      const heightBefore = await stage.evaluate((s) => s.clientHeight);
      await expect(p.getByText(/Screen-reader navigation/i)).toHaveCount(0);
      await expect(details).toBeInViewport({ ratio: 1 });
      if (height > width) await details.tap();
      else {
        await details.focus();
        await details.press('Enter');
      }
      const note = p.getByRole('dialog', { name: 'Review details' });
      await expect(note).toBeVisible();
      for (const label of [
        /accessibility/i,
        /page-level metadata/i,
        /editing metadata/i,
        /default print range/i,
      ])
        await expect(note).toContainText(label);
      await expect(p.getByText(/Screen-reader navigation/i)).toBeVisible();
      expect(await stage.evaluate((s) => s.clientHeight)).toBe(heightBefore);
      await p.keyboard.press('Escape');
      if (width > height) await expect(details).toBeFocused();
      await expect(button(p, 'Preview')).toBeDisabled();
      await expect(p.getByText(/Screen-reader navigation/i)).toBeHidden();
      await expect(consent).toHaveAttribute('aria-checked', 'false');
    }
    await consent.tap();
    await expect(button(p, 'Preview')).toBeEnabled();
    await button(p, 'Undo').tap();
    await button(p, 'Redo').tap();
    await expect(consent).toHaveAttribute('aria-checked', 'false');
    await expect(button(p, 'Save PDF')).toBeDisabled();
  });

  test('position fields and page actions fit short landscape dialogs', async ({ page: p }) => {
    await open(p, 3, true);
    await first(p);
    for (const [width, height] of [
      [835, 364],
      [568, 320],
    ]) {
      await p.setViewportSize({ width, height });
      for (const name of ['Move & resize', 'More actions']) {
        await button(p, name).tap();
        const dialog = p.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await dialog.evaluate(async (el) => {
          await Promise.all(el.getAnimations().map((animation) => animation.finished));
        });
        const overflow = await dialog.evaluate((el) => [
          el.scrollHeight - el.clientHeight,
          el.scrollWidth - el.clientWidth,
        ]);
        expect.soft(Math.max(...overflow), name).toBeLessThanOrEqual(1);
        const heights = await dialog
          .locator('input, button:not(.modal-close-btn)')
          .evaluateAll((controls) => controls.map((el) => el.getBoundingClientRect().height));
        expect(heights.length).toBeGreaterThan(0);
        expect.soft(Math.min(...heights), name).toBeGreaterThanOrEqual(44);
        await p.keyboard.press('Escape');
      }
    }
  });

  test('reclaims the shell only while composing and refits on rotation', async ({ page: p }) => {
    const header = p.locator('.app > .hdr');
    const navigation = p.locator('.app > .vt');
    const shell = async () => {
      await expect(header).toBeVisible();
      await expect(navigation).toBeVisible();
    };
    const composing = async () => {
      await expect(header).toHaveCount(0);
      await expect(navigation).toHaveCount(0);
    };
    const fitted = async (axis: 'width' | 'height') => {
      const paper = p.locator('.cp-paper');
      await expect(paper).toBeInViewport({ ratio: 1 });
      await expect
        .poll(() =>
          p.locator('.desk-stage > div').evaluate((area, key) => {
            const available = area.getBoundingClientRect();
            const sheet = area.querySelector('.cp-paper')!.getBoundingClientRect();
            return Math.abs(available[key] - sheet[key]);
          }, axis),
        )
        .toBeLessThan(1);
    };
    await p.goto('/tool/combine-pages?platform=android');
    await shell();
    const pdf = await PDFDocument.create();
    pdf.addPage([533, 842]).drawText('Notes', { x: 40, y: 750 });
    await p
      .locator('.dz input')
      .first()
      .setInputFiles({
        name: 'Notes.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from(await pdf.save()),
      });
    await button(p, 'Crop').waitFor();
    await composing();
    await expect(p.locator('.desk-head strong')).toHaveText('Combine Pages');
    await button(p, 'More actions').tap();
    await expect(p.locator('.desk-file bdi')).toHaveText('Notes.pdf');
    await expect(p.locator('.desk-file')).toBeVisible();
    await p.keyboard.press('Escape');
    await expect
      .poll(() => p.locator('.cp-desk').evaluate((el) => Math.abs(innerHeight - el.clientHeight)))
      .toBeLessThan(2);
    await fitted('width');
    await button(p, 'Sources').tap();
    await composing();
    await p.keyboard.press('Escape');
    await first(p);
    await p.setViewportSize({ width: 835, height: 364 });
    await fitted('height');
    await composing();
    await button(p, 'Re-crop').tap();
    await composing();
    await button(p, 'Cancel').tap();
    await button(p, 'Preview').tap();
    await p.locator('[aria-label="Generated PDF"] canvas').waitFor();
    await composing();
    await p.setViewportSize({ width: 392, height: 835 });
    await fitted('width');
    await button(p, 'Back to editing').tap();
    await composing();
    await button(p, 'Sources').tap();
    await button(p, 'Select pages').tap();
    await composing();
    await button(p, 'Back to workspace').tap();
    await button(p, 'Remove Notes.pdf').tap();
    await button(p, 'Cancel').tap();
    await composing();
    await button(p, 'Remove Notes.pdf').tap();
    await button(p, 'Close PDF').tap();
    await shell();
    await expect(p.locator('.dz')).toBeVisible();
  });
});

test('a preview page-count mismatch releases its PDF.js task exactly once before retry', async ({ page: p }) => {
  await p.route('**/src/viewer/renderPage.ts*', async (route) => {
    if (route.request().url().includes('real-preview')) return route.continue();
    await route.fulfill({
      contentType: 'text/javascript',
      body: `
        export * from '/src/viewer/renderPage.ts?real-preview';
        import { loadPdf as load } from '/src/viewer/renderPage.ts?real-preview';
        export async function loadPdf(bytes, options) {
          const data = document.documentElement.dataset;
          if (!data.simulateMismatch) return load(bytes, options);
          let task;
          const pdf = await load(bytes, { ...options, onLoadingTask(t) {
            task = t;
            options.onLoadingTask(t);
          }});
          const destroy = task.destroy.bind(task);
          task.destroy = () => {
            data.disposals = String(Number(data.disposals || 0) + 1);
            return destroy();
          };
          Object.defineProperty(pdf, 'numPages', { value: pdf.numPages + 1 });
          return pdf;
        }
      `,
    });
  });
  await open(p, 2);
  await first(p);
  await p.evaluate(() => { document.documentElement.dataset.simulateMismatch = 'yes'; });
  await button(p, 'Preview').click();
  await expect(button(p, 'Retry preview')).toBeVisible();
  await expect(p.locator('html')).toHaveAttribute('data-disposals', '1');
  await p.evaluate(() => { delete document.documentElement.dataset.simulateMismatch; });
  await button(p, 'Retry preview').click();
  await expect(p.locator('[aria-label="Generated PDF"] canvas')).toBeVisible();
  await button(p, 'Back to editing').click();
  await expect(p.locator('html')).toHaveAttribute('data-disposals', '1');
});

test('desktop gives the sheet the available window and keeps batch preview beside sources', async ({
  page: p,
}) => {
  await p.goto('/tool/combine-pages?platform=electron');
  await p.locator('.dz input').first().setInputFiles('e2e/fixtures/sample.pdf');
  await expect(p.locator('.desk-stage canvas')).toBeVisible();
  for (const [width, height] of [
    [1280, 800],
    [1024, 680],
  ]) {
    await p.setViewportSize({ width, height });
    await expect(p.locator('.app > .hdr')).toBeHidden();
    await expect(p.locator('.desk-rail')).toBeVisible();
    await expect
      .poll(() =>
        p
          .locator('.desk-stage')
          .evaluate(
            (el) =>
              innerWidth - el.clientWidth < 200 &&
              innerHeight - el.clientHeight < 180 &&
              el.scrollWidth <= el.clientWidth + 1,
          ),
      )
      .toBe(true);
  }
  await button(p, 'Select pages').click();
  await expect(p.locator('.cp-result')).toBeInViewport();
  const left = await p.locator('.cp-choosing').boundingBox();
  const right = await p.locator('.cp-result').boundingBox();
  expect(right!.x).toBeGreaterThan(left!.x + left!.width);
  expect(Math.abs(left!.y - right!.y)).toBeLessThan(4);
  await button(p, 'Remove sample.pdf').click();
  await button(p, 'Cancel').click();
  await button(p, 'Back to workspace').click();
  await button(p, 'Remove sample.pdf').click();
  await button(p, 'Close PDF').click();
  await expect(p.locator('.app > .hdr')).toBeVisible();
});

test('desktop pointer release and keyboard focus keep their own feedback', async ({ page: p }) => {
  await p.goto('/tool/combine-pages?platform=electron');
  await p.locator('.dz input').first().setInputFiles('e2e/fixtures/sample.pdf');
  const back = button(p, 'Remove sample.pdf');
  await back.hover();
  await expect(back).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await p.mouse.down();
  await p.mouse.move(530, 450);
  await p.mouse.up();
  await expect(back).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await back.focus();
  await p.keyboard.press('Tab');
  await p.keyboard.press('Shift+Tab');
  await expect(back).toBeFocused();
  await expect(back).not.toHaveCSS('outline-style', 'none');
  await p.keyboard.press('Enter');
  await p.keyboard.press('Escape');
  await expect(back).toBeFocused();
});

test('failed Combine writes keep generated bytes for retry and hide provider diagnostics', async ({ page: p }) => {
  await open(p, 3, true);
  await first(p);
  await p.evaluate(async () => {
    const modulePath = '/src/platform/index.ts';
    const { platform } = await import(modulePath);
    const attempts: Uint8Array[] = [];
    platform.saveFile = async (bytes: Uint8Array) => {
      attempts.push(bytes);
      document.documentElement.dataset.retained = String(bytes === attempts[0]);
      const message = 'java.io.IOException: content://private-provider/secret';
      if (attempts.length === 1) throw new Error(message);
      if (attempts.length === 2) return { saved: false, outcome: 'failed_original_intact', originalIntact: true, message };
      return { saved: true, outcome: 'saved', fileName: 'notes.pdf' };
    };
  });
  await button(p, 'Save PDF').click();
  await expect(button(p, 'Change settings')).toBeVisible();
  await expect(p.getByText(/Could not save the PDF/)).toBeVisible();
  await expect(p.getByText(/private-provider/)).toHaveCount(0);
  await button(p, 'Save PDF').click();
  await expect(p.getByText(/original file is unchanged/)).toBeVisible();
  await expect(p.getByText(/private-provider/)).toHaveCount(0);
  await button(p, 'Save PDF').click();
  await expect(button(p, 'Download again')).toBeVisible();
  await expect(p.locator('html')).toHaveAttribute('data-retained', 'true');
});
