import { test, expect, type Page } from '@playwright/test';
import {
  PDFDocument,
  PDFDict,
  PDFName,
  PDFString,
  degrees,
  rgb,
  TextRenderingMode,
  setTextRenderingMode,
} from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { createCanvas } from '@napi-rs/canvas';
import { verifyVisibleSelection } from './composition-clipboard';

const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
const choose = (p: Page, name: string) => p.getByRole('radio', { name, exact: true }).click();
const field = (p: Page, name: string) => p.getByLabel(name, { exact: true });
const menu = (p: Page, name: string) => p.getByRole('combobox', { name, exact: true });
const action = (p: Page) => btn(p, 'Create PDF');
async function notes(n = 6) {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= n; i++) {
    const page = doc.addPage([300, 600]);
    page.drawText('NOTE' + i, { x: 25, y: 520, size: 15 });
    page.drawText('KEY' + i, { x: 25, y: 80, size: 15 });
  }
  return doc;
}
async function open(p: Page, buffer: Buffer, android = false) {
  await p.goto('/tool/combine-pages' + (android ? '?platform=android' : ''));
  await p
    .locator('.dz input')
    .first()
    .setInputFiles({ name: 'class.pdf', buffer, mimeType: 'application/pdf' });
}
async function stage(p: Page, doc: PDFDocument, android = false) {
  const bytes = Buffer.from(await doc.save());
  await open(p, bytes, android);
  if (android) await btn(p, 'Sources').click();
  await btn(p, 'Select pages').click();
  await btn(p, 'Crop Page 1').waitFor();
  return bytes;
}
async function crop(p: Page, n: number, side = 'Top') {
  await btn(p, 'Crop Page ' + n).click();
  await p.locator('[data-handle=n]').waitFor();
  await btn(p, side).click();
  await btn(p, 'Use crop').click();
}
async function empty(p: Page) {
  await btn(p, 'Start empty').click();
  await btn(p, 'Confirm').click();
}
async function place(p: Page) {
  await btn(p, 'Edit result').click();
  await btn(p, 'More actions').click();
  await btn(p, 'Page settings').click();
}
async function expand(p: Page, label: string) {
  const summary = p.locator('summary').filter({ hasText: label });
  if (!(await summary.evaluate((el) => (el.parentElement as HTMLDetailsElement).open))) await summary.click();
}
async function editItem(p: Page, i: number) {
  const row = p.locator('.cp-contents details').nth(i - 1);
  await row.waitFor();
  if (!(await row.evaluate((el) => (el as HTMLDetailsElement).open))) await row.locator('summary').click();
}
async function save(p: Page) {
  await action(p).click();
  const waiting = p.waitForEvent('download');
  await btn(p, 'Save PDF').click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe('combined-class.pdf');
  const path = test.info().outputPath('combined.pdf');
  await download.saveAs(path);
  execFileSync('qpdf', ['--check', path]);
  const bytes = await readFile(path);
  const doc = await PDFDocument.load(bytes);
  const text = execFileSync('pdftotext', ['-cropbox', path, '-'], { encoding: 'utf8' }).trim().split(/\s+/);
  return { doc, path, bytes, text };
}
function pixels(buffer: Buffer, page: number) {
  return execFileSync('pdftoppm', ['-f', String(page), '-singlefile', '-gray', '-r', '144', '-'], {
    input: buffer,
    maxBuffer: 3000000,
  }).subarray(-600 * 1200);
}
test('six to four keeps original, compact pairs, an independent cropped leaf and links', async ({
  page: p,
}) => {
  const src = await notes();
  const link = src.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [15, 510, 110, 546],
    Border: [0, 0, 0],
    A: { S: 'URI', URI: PDFString.of('https://example.org/notes') },
  });
  src.getPage(1).node.addAnnot(src.context.register(link));
  const original = await stage(p, src);
  for (const a of [2, 5]) {
    await crop(p, a);
    await crop(p, a + 1);
    await expect(action(p)).toBeEnabled();
    await expect(menu(p, 'Output page').locator('option')).toHaveCount(a === 2 ? 5 : 4);
    await place(p);
    await expect(p.getByText('100%', { exact: true }).last()).toBeVisible();
    if (a === 2) {
      await menu(p, 'Output page').selectOption('2');
      await editItem(p, 1);
      await btn(p, 'Crop item 1').click();
      await btn(p, 'Top').click();
      await btn(p, 'Apply crop').click();
      await btn(p, 'Choose pages').click();
    }
  }
  await expect(p.getByRole('status').filter({ hasText: '6 pages → 4 pages' })).toBeVisible();
  const { doc, bytes, text } = await save(p);
  expect(doc.getPages().map((x) => x.getHeight())).toEqual([600, 600, 300, 600]);
  expect(text).toEqual(['NOTE1', 'KEY1', 'NOTE2', 'NOTE3', 'NOTE4', 'NOTE5', 'NOTE6']);
  expect(doc.getPage(1).node.Annots()?.size()).toBe(1);
  for (const [out, a] of [
    [2, 2],
    [4, 5],
  ]) {
    const top = (n: number) => pixels(original, n).subarray(0, 360000);
    expect(pixels(bytes, out).equals(Buffer.concat([top(a), top(a + 1)]))).toBe(true);
  }
  expect(pixels(bytes, 1).equals(pixels(original, 1))).toBe(true);
  await btn(p, 'Change settings').click();
  await expect(field(p, 'Output page').locator('option')).toHaveCount(4);
});
test('nonadjacent replacement, explicit position, overflow, independent layout and history', async ({
  page: p,
}) => {
  await stage(p, await notes());
  await btn(p, 'Page range').click();
  await field(p, 'Source page range').fill('1,3,5');
  await btn(p, 'Select').click();
  await expand(p, 'Layout and position');
  await menu(p, 'Insert at position').selectOption('1');
  await choose(p, 'Grid');
  await place(p);
  await expect(field(p, 'Output page').locator('option')).toHaveCount(5);
  await btn(p, 'Page layout').click();
  await choose(p, '4');
  await expect(field(p, 'Output page').locator('option')).toHaveCount(4);
  await choose(p, 'Horizontal');
  await menu(p, 'Paper').selectOption('Letter');
  await menu(p, 'Orientation').selectOption('Landscape');
  await expand(p, 'Size, spacing and alignment');
  await field(p, 'Margin (mm)').fill('500');
  await expect(p.getByRole('alert')).toContainText('Reduce');
  await expect(action(p)).toBeDisabled();
  await field(p, 'Margin (mm)').fill('5');
  await field(p, 'Gap (mm)').fill('3');
  await btn(p, 'Undo').click();
  await btn(p, 'Redo').click();
  const { doc, text } = await save(p);
  expect(doc.getPages().map((x) => x.getWidth())).toEqual([300, 792, 300, 300]);
  expect(text.slice(0, 2)).toEqual(['NOTE2', 'KEY2']);
  expect(text.slice(-4)).toEqual(['NOTE4', 'KEY4', 'NOTE6', 'KEY6']);
  expect(text.filter((s) => s.startsWith('NOTE')).sort()).toEqual([
    'NOTE1',
    'NOTE2',
    'NOTE3',
    'NOTE4',
    'NOTE5',
    'NOTE6',
  ]);
});
test('independent nonadjacent cutouts, repeated copies, move, blank and duplicate sheets', async ({
  page: p,
}) => {
  await stage(p, await notes(2));
  await empty(p);
  for (const edge of ['bottom', 'top']) {
    await btn(p, 'Crop Page 1').click();
    await expand(p, 'Exact margins');
    await menu(p, 'Margin units').selectOption('pt');
    await field(p, edge + ' margin').fill('450');
    await btn(p, 'Use crop').click();
  }
  await place(p);
  await editItem(p, 1);
  await btn(p, 'Duplicate item 1').click();
  await editItem(p, 3);
  await btn(p, 'Move earlier 3').click();
  await expand(p, 'Manage pages');
  await btn(p, 'Blank page').click();
  await expand(p, 'Size, spacing and alignment');
  await field(p, 'Width (mm)').fill('150');
  await field(p, 'Height (mm)').fill('180');
  await btn(p, 'Page layout').click();
  await expand(p, 'Manage pages');
  await btn(p, 'Duplicate page').click();
  await expand(p, 'Manage pages');
  await btn(p, 'Remove page').click();
  await btn(p, 'Confirm').click();
  await btn(p, 'Previous page').click();
  await editItem(p, 2);
  await p.locator('.cp-contents details').nth(1).getByRole('button', { name: 'Move to page…' }).click();
  await menu(p, 'Move to page').selectOption('1');
  await expand(p, 'Manage pages');
  await menu(p, 'Page position').selectOption('0');
  const { doc, text } = await save(p);
  expect(doc.getPage(0).getWidth()).toBeCloseTo((150 * 72) / 25.4, 5);
  expect(text).toEqual(['KEY1', 'NOTE1', 'NOTE1']);
});
test('native output survives cancellation and retry with searchable, selectable and copyable text', async ({
  page: p,
}) => {
  const doc = await PDFDocument.create();
  const src = doc.addPage([300, 600]);
  src.drawText('VISIBLE', { x: 20, y: 480, size: 12 });
  src.drawText('HIDDEN', { x: 20, y: 120, size: 12 });
  await stage(p, doc);
  await empty(p);
  await crop(p, 1);
  await place(p);
  await editItem(p, 1);
  await btn(p, 'Duplicate item 1').click();
  await p.evaluate(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest: unknown[]) {
      if (message.operation !== 'compose') return Reflect.apply(post, this, [message, ...rest]);
      Worker.prototype.postMessage = post;
      document.documentElement.dataset.pending = 'true';
    };
  });
  await action(p).click();
  await expect(p.locator('html')).toHaveAttribute('data-pending', 'true');
  await btn(p, 'Cancel processing').click();
  await expect(action(p)).toBeEnabled();
  const { bytes } = await save(p);
  await verifyVisibleSelection(p, bytes);
});
test('protected, certified and unsafe sources refuse changes and recover', async ({ page: p }) => {
  const doc = await notes(2);
  const file = test.info().outputPath('class.pdf');
  await writeFile(file, await doc.save());
  await open(
    p,
    execFileSync('qpdf', [
      '--object-streams=disable',
      '--encrypt',
      'test',
      'owner',
      '256',
      '--assemble=n',
      '--',
      file,
      '-',
    ]),
  );
  await expect(p.getByRole('alert')).toContainText('restricted permissions');
  doc.catalog.set(PDFName.of('Perms'), doc.context.obj({}));
  await stage(p, doc);
  await btn(p, 'Select all').click();
  await expand(p, 'Layout and position');
  await choose(p, 'Grid');
  await place(p);
  await expect(action(p)).toBeDisabled();
  await expect(p.getByRole('alert')).toContainText('certified');
  doc.catalog.delete(PDFName.of('Perms'));
  doc
    .getPage(0)
    .node.addContentStream(
      doc.context.register(doc.context.flateStream('BI /W 1 /H 1 /BPC 8 /CS /G /F /AHx ID 80> EI')),
    );
  await stage(p, doc);
  await btn(p, 'Select all').click();
  await expand(p, 'Layout and position');
  await choose(p, 'Grid');
  await place(p);
  await action(p).click();
  await expect(p.getByRole('alert')).toContainText('standalone page');
  await expect(btn(p, 'Try again')).toHaveCount(0);
  await expect(action(p)).toBeDisabled();
  await expect(p.getByRole('alert')).toHaveCount(1);
  await expect(menu(p, 'Output page').locator('option')).toHaveCount(1);
  await expand(p, 'Manage pages');
  await btn(p, 'Reset output').click();
  await btn(p, 'Confirm').click();
  await btn(p, 'Edit page 1').click();
  await expand(p, 'Manage pages');
  await btn(p, 'Blank page').click();
  expect((await save(p)).doc.getPageCount()).toBe(3);
});
for (const ocr of [true, false])
  test('scan pixels and optional searchable OCR layer ' + ocr, async ({ page: p }) => {
    const doc = await PDFDocument.create();
    const canvas = createCanvas(300, 600),
      ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 300, 600);
    ctx.fillStyle = 'black';
    ctx.fillRect(30, 50, 230, 20);
    const jpeg = canvas.toBuffer('image/jpeg', 90);
    const img = await doc.embedJpg(jpeg);
    const pg = doc.addPage([300, 600]);
    pg.drawImage(img, { x: 0, y: 0, width: 300, height: 600 });
    if (ocr) {
      pg.pushOperators(setTextRenderingMode(TextRenderingMode.Invisible));
      pg.drawText('SEARCH', { x: 30, y: 530, size: 12 });
      pg.drawText('SECRET', { x: 30, y: 40, size: 12 });
    }
    const original = await stage(p, doc);
    await crop(p, 1);
    await place(p);
    await editItem(p, 1);
    await btn(p, 'Duplicate item 1').click();
    const { bytes, text } = await save(p);
    expect(bytes.includes(jpeg)).toBe(true);
    if (ocr) expect(text).toEqual(['SEARCH', 'SEARCH']);
    const top = pixels(original, 1).subarray(0, 360000);
    expect(pixels(bytes, 1).equals(Buffer.concat([top, top]))).toBe(true);
  });
test.describe('compact mobile layout', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 700 } });
  test('touch crop, cancel, saved region and accessible navigation', async ({ page: p }) => {
    await stage(p, await notes(2), true);
    await btn(p, 'Crop Page 1').tap();
    const handle = p.locator('[data-handle=n]');
    await handle.scrollIntoViewIfNeeded();
    const box = (await handle.boundingBox())!;
    const c = await p.context().newCDPSession(p);
    const pt = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    // End the resize at rest. A single high-speed move followed by an
    // immediate lift triggers Chromium's post-fling tap suppression.
    await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
    for (let i = 1; i <= 11; i++)
      await c.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ ...pt, y: pt.y + 5 * i }],
      });
    await p.waitForTimeout(200);
    await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await c.detach();
    await expand(p, 'Exact margins');
    expect(Number(await field(p, 'top margin').inputValue())).toBeGreaterThan(0);
    await btn(p, 'Use crop').tap();
    await btn(p, 'Edit result').tap();
    await btn(p, 'More actions').tap();
    await btn(p, 'Page settings').tap();
    await btn(p, 'Next page').tap();
    await expect(field(p, 'Output page')).toHaveValue('1');
    await btn(p, 'Previous page').tap();
    await editItem(p, 1);
    await btn(p, 'Crop item 1').tap();
    await btn(p, 'Cancel').tap();
    await expect(field(p, 'Output page')).toHaveValue('0');
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });
});

test('replacement preserves separately inserted and duplicated page copies', async ({ page: p }) => {
  await stage(p, await notes(2));
  await btn(p, 'Select Page 1').click();
  await expand(p, 'Layout and position');
  await menu(p, 'Destination').selectOption('insert');
  await choose(p, 'Separate');
  await place(p);
  await expand(p, 'Manage pages');
  await btn(p, 'Duplicate page').click();
  await btn(p, 'Choose pages').click();
  await crop(p, 1);
  await place(p);
  await expect(field(p, 'Output page').locator('option')).toHaveCount(4);
  expect((await save(p)).text).toEqual(['NOTE1', 'NOTE2', 'KEY2', 'NOTE1', 'KEY1', 'NOTE1', 'KEY1']);
});

test('editing one repeat leaves the first copy and reusable saved region unchanged', async ({ page: p }) => {
  await stage(p, await notes(1));
  await empty(p);
  await crop(p, 1);
  await place(p);
  await editItem(p, 1);
  await btn(p, 'Duplicate item 1').click();
  await editItem(p, 2);
  await btn(p, 'Crop item 2').click();
  await btn(p, 'Bottom').click();
  await btn(p, 'Apply crop').click();
  await btn(p, 'Choose pages').click();
  await btn(p, 'Saved crops (2)').click();
  await btn(p, 'Select Page 1 · Crop 1').click();
  await expand(p, 'Layout and position');
  await menu(p, 'Destination').selectOption('append');
  await place(p);
  await expect(field(p, 'Output page').locator('option')).toHaveCount(2);
  await btn(p, 'Next page').click();
  await btn(p, 'Page layout').click();
  await btn(p, 'Edit pages independently').click();
  await menu(p, 'Paper').selectOption('Letter');
  const { doc, text } = await save(p);
  expect(doc.getPages().map((x) => x.getSize())).toEqual([
    { width: 300, height: 600 },
    { width: 612, height: 792 },
  ]);
  expect(text).toEqual(['NOTE1', 'KEY1', 'NOTE1']);
});

test('inserting inside an overflow layout keeps both sides in reading order', async ({ page: p }) => {
  await stage(p, await notes(6));
  await btn(p, 'Select all').click();
  await expand(p, 'Layout and position');
  await choose(p, 'Grid');
  await place(p);
  const more = btn(p, 'Choose pages');
  // The fixed app header must not obscure the next action after a long selection panel closes.
  await expect
    .poll(() =>
      more.evaluate((button) => {
        const { x, y, width, height } = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }),
    )
    .toBe(true);
  await more.click();
  await crop(p, 5);
  await expand(p, 'Layout and position');
  await menu(p, 'Insert at position').selectOption('1');
  await choose(p, 'Separate');
  await place(p);
  const { path, doc } = await save(p);
  expect(doc.getPages().map((x) => x.getHeight())).toEqual([600, 300, 600, 600]);
  const perPage = execFileSync('pdftotext', ['-cropbox', path, '-'], { encoding: 'utf8' }).trim().split('\f');
  expect(perPage.map((x) => x.match(/NOTE\d/g))).toEqual([
    ['NOTE1', 'NOTE2'],
    ['NOTE5'],
    ['NOTE3', 'NOTE4'],
    ['NOTE5', 'NOTE6'],
  ]);
});

test('authorized unlock, interrupted save and retry keep the same output and release preview workers', async ({
  page: p,
}) => {
  const file = test.info().outputPath('plain.pdf');
  await writeFile(file, await (await notes(2)).save());
  const encrypted = execFileSync('qpdf', [
    '--object-streams=disable',
    '--encrypt',
    'test',
    'owner',
    '256',
    '--',
    file,
    '-',
  ]);
  await open(p, encrypted);
  const password = p.locator('input[type=password]');
  await password.fill('wrong');
  await btn(p, 'Unlock for editing').click();
  await expect(password).toHaveValue('');
  await expect(btn(p, 'Crop Page 1')).toHaveCount(0);
  await password.fill('test');
  await btn(p, 'Unlock for editing').click();
  await expect(p.getByText('Output will be unencrypted')).toBeVisible();
  await btn(p, 'Select pages').click();
  await btn(p, 'Select all').click();
  await expand(p, 'Layout and position');
  await choose(p, 'Grid');
  await place(p);
  await expect.poll(() => p.workers().length).toBe(1);
  await action(p).click();
  await btn(p, 'Save PDF').waitFor();
  await expect.poll(() => p.workers().length).toBe(0);
  await p.evaluate(() => {
    const create = URL.createObjectURL;
    URL.createObjectURL = (blob) => {
      URL.createObjectURL = create;
      if (blob instanceof Blob) (window as Window & { attempt?: Blob }).attempt = blob;
      throw new Error('Save interrupted');
    };
  });
  await btn(p, 'Save PDF').click();
  await expect(
    p.getByText('Could not save the PDF. Check folder access and free space, then try again.', { exact: true }),
  ).toBeVisible();
  await expect(p.getByText('Save interrupted', { exact: true })).toHaveCount(0);
  const attempt = await p.evaluate(async () => {
    const blob = (window as Window & { attempt?: Blob }).attempt;
    if (!blob) throw new Error('Missing interrupted save data');
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  const download = p.waitForEvent('download');
  await btn(p, 'Save PDF').click();
  const path = await (await download).path();
  const bytes = await readFile(path);
  expect(bytes.equals(Buffer.from(attempt))).toBe(true);
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  expect(execFileSync('qpdf', ['--show-encryption', path], { encoding: 'utf8' })).toContain('not encrypted');
  await btn(p, 'Change settings').click();
  await expect(password).toHaveValue('');
  await expect(btn(p, 'Crop Page 1')).toHaveCount(0);
});

test('rotated offset vectors reach all grid edges and the browser print handoff intact', async ({
  page: p,
}) => {
  const src = await PDFDocument.create();
  for (const angle of [0, 90, 180, 270]) {
    const [w, h] = angle % 180 ? [600, 300] : [300, 600];
    const page = src.addPage([w + 40, h + 60]);
    page.setCropBox(20, 30, w, h);
    page.setRotation(degrees(angle));
    page.drawRectangle({ x: 0, y: 0, width: w + 40, height: h + 60, color: rgb(0, 0, 0) });
    page.drawRectangle({ x: 24, y: 34, width: w - 8, height: h - 8, color: rgb(1, 1, 1) });
    page.drawRectangle({ x: 30, y: 50, width: 60, height: 20, color: rgb(0, 0, 0) });
  }
  const original = await stage(p, src);
  await btn(p, 'Select all').click();
  await expand(p, 'Layout and position');
  await choose(p, 'Grid');
  await place(p);
  await btn(p, 'Page layout').click();
  await choose(p, '4');
  await choose(p, 'Horizontal');
  const { doc, path, bytes } = await save(p);
  expect(doc.getPageCount()).toBe(1);
  const page = doc.getPage(0);
  for (const box of [page.getMediaBox(), page.getCropBox(), page.getTrimBox(), page.getBleedBox()]) {
    expect(box).toEqual({ x: 0, y: 0, width: 300, height: 600 });
  }
  expect(page.getRotation().angle).toBe(0);
  expect(execFileSync('pdfimages', ['-list', path], { encoding: 'utf8' }).trim().split('\n')).toHaveLength(2);
  const expected = Buffer.alloc(600 * 1200);
  for (let i = 0; i < 4; i++) {
    const image = execFileSync(
      'pdftoppm',
      ['-cropbox', '-f', String(i + 1), '-singlefile', '-gray', '-r', '72', '-'],
      { input: original },
    ).subarray(-300 * 600);
    for (let row = 0; row < 600; row++)
      image.copy(expected, (Math.floor(i / 2) * 600 + row) * 600 + (i % 2) * 300, row * 300, (row + 1) * 300);
  }
  expect(pixels(bytes, 1).equals(expected)).toBe(true);
  // Capture the actual blob handed to the browser PDF tab, before any driver settings.
  await p.evaluate(() => {
    window.open = (url) => {
      document.documentElement.dataset.preview = String(url);
      return window;
    };
  });
  await btn(p, 'View on Web').click();
  const handoff = await p.evaluate(async () =>
    Array.from(new Uint8Array(await (await fetch(document.documentElement.dataset.preview!)).arrayBuffer())),
  );
  expect(bytes.equals(Buffer.from(handoff))).toBe(true);
  const printed = test.info().outputPath('printed.pdf');
  execFileSync('pdftocairo', ['-pdf', '-origpagesizes', path, printed]);
  expect(pixels(await readFile(printed), 1).equals(expected)).toBe(true);
});

test('adding pages and regions keeps an explicit insert position without removing originals', async ({
  page: p,
}) => {
  await stage(p, await notes(3));
  await btn(p, 'Select Page 1').click();
  await expand(p, 'Layout and position');
  await menu(p, 'Destination').selectOption('insert');
  await menu(p, 'Insert at position').selectOption('1');
  await btn(p, 'Select Page 3').click();
  await expect(menu(p, 'Destination')).toHaveValue('insert');
  await crop(p, 2);
  await expand(p, 'Layout and position');
  await expect(menu(p, 'Destination')).toHaveValue('insert');
  await expect(menu(p, 'Insert at position')).toHaveValue('1');
  await choose(p, 'Separate');
  await place(p);
  expect((await save(p)).text).toEqual([
    'NOTE1',
    'KEY1',
    'NOTE1',
    'KEY1',
    'NOTE3',
    'KEY3',
    'NOTE2',
    'NOTE2',
    'KEY2',
    'NOTE3',
    'KEY3',
  ]);
});

test('two full pages fit on a single sheet by default and preview matches the download', async ({
  page: p,
}) => {
  await stage(p, await notes(2));
  await btn(p, 'Select all').click();
  await expect(p.getByRole('status').filter({ hasText: '2 pages → 1 page' })).toBeVisible();
  await expect(p.getByText('Replaces pages 1, 2 in the new PDF.')).toBeVisible();
  await expect(menu(p, 'Destination')).toBeHidden();
  await expect(p.getByRole('radio', { name: 'Stacked' })).toBeChecked();
  await expect(field(p, 'Output page').locator('option')).toHaveCount(1);
  const { doc, text } = await save(p);
  expect(doc.getPageCount()).toBe(1);
  expect(text).toEqual(['NOTE1', 'KEY1', 'NOTE2', 'KEY2']);
});

test('cropping later pages preserves the place in the page picker', async ({ page: p }) => {
  await stage(p, await notes(9));
  await btn(p, 'Next sources').click();
  await crop(p, 7);
  await expect(btn(p, 'Crop Page 8')).toBeVisible();
  await btn(p, 'Crop Page 8').click();
  await btn(p, 'Cancel').click();
  await expect(btn(p, 'Crop Page 8')).toBeVisible();
  await crop(p, 8);
  await expect(p.getByText('Replaces pages 7, 8 in the new PDF.')).toBeVisible();
  await place(p);
  await expect(menu(p, 'Output page')).toHaveValue('6');
});

test.describe('phone page picker', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('preview, return, clear and change pages per sheet before applying', async ({ page: p }) => {
    await stage(p, await notes(4), true);
    await expect(btn(p, 'Select Page 1')).toBeInViewport();
    await btn(p, 'Select Page 1').tap();
    await btn(p, 'Select Page 3').tap();
    await expect(btn(p, 'Preview')).toBeInViewport({ ratio: 1 });
    await btn(p, 'Preview').tap();
    await expect(p.getByText('PDF preview')).toBeInViewport();
    await expect(menu(p, 'Output page').locator('option')).toHaveCount(3);
    await btn(p, 'Next page').tap();
    await expect(menu(p, 'Output page')).toHaveValue('1');
    await btn(p, 'Back to selection').tap();
    await expect(btn(p, 'Select Page 3')).toBeInViewport();
    await btn(p, 'Clear selection').tap();
    await expect(p.getByText('Original PDF', { exact: true })).toBeVisible();
    await expect(menu(p, 'Output page').locator('option')).toHaveCount(4);
    await btn(p, 'Select all').tap();
    await expand(p, 'Layout and position');
    await choose(p, '4');
    await expect(menu(p, 'Output page').locator('option')).toHaveCount(1);
    await place(p);
    await expect(p.getByText('PDF preview', { exact: true })).toBeInViewport();
    await expect(action(p)).toBeInViewport();
    await expect(p.locator('.cp-contents summary')).toHaveCount(4);
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});

test('select all and 4 in 1 export four pages directly without opening the editor', async ({ page: p }) => {
  await stage(p, await notes(4));
  await btn(p, 'Select all').click();
  await expect(p.getByText('4 selected', { exact: true })).toBeVisible();
  await choose(p, '4 in 1');
  await expect(menu(p, 'Output page').locator('option')).toHaveCount(1);
  const { doc, text } = await save(p);
  expect(doc.getPageCount()).toBe(1);
  expect(text.filter((s) => s.startsWith('NOTE')).sort()).toEqual(['NOTE1', 'NOTE2', 'NOTE3', 'NOTE4']);
});

test('only selected pages previews and exports a side by side pair with no clipped controls', async ({
  page: p,
}) => {
  await stage(p, await notes(4));
  await btn(p, 'Select Page 1').click();
  await btn(p, 'Select Page 3').click();
  await expect(p.locator('.cp-arrange')).toBeVisible();
  expect(await p.locator('.cp-arrange').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await expect(menu(p, 'Output page').locator('option')).toHaveCount(3);
  await expect(p.getByRole('switch', { name: 'Keep other pages' })).toBeChecked();
  await p.getByRole('switch', { name: 'Keep other pages' }).click();
  await choose(p, 'Side by side');
  await expect(menu(p, 'Output page').locator('option')).toHaveCount(1);
  const { doc, path } = await save(p);
  expect(doc.getPageCount()).toBe(1);
  const words = execFileSync('pdftotext', ['-bbox', path, '-'], { encoding: 'utf8' });
  const x = (n: number) => Number(words.match(new RegExp('<word xMin="([0-9.]+)"[^>]*>NOTE' + n + '<'))?.[1]);
  expect(x(1)).toBeLessThan(150);
  expect(x(3)).toBeGreaterThan(150);
  expect(words).not.toMatch(/NOTE[24]/);
});

test('scanned lecture attachments follow both crops and require consent only for omitted pages', async ({
  page: p,
}) => {
  const source = await notes(3);
  const c = source.context;
  source.getPages().forEach((pg, i) => {
    const stream = c.register(
      c.stream(JSON.stringify({ source: i }), { Type: 'EmbeddedFile', Subtype: 'application/json' }),
    );
    const spec = c.register(
      c.obj({
        Type: 'Filespec',
        F: PDFString.of('page.json'),
        UF: PDFString.of('page.json'),
        AFRelationship: 'ADBE_Contact_Private',
        EF: { F: stream },
      }),
    );
    pg.node.set(PDFName.of('AF'), c.obj([spec]));
  });
  await stage(p, source);
  await btn(p, 'Select Page 1').click();
  await crop(p, 1);
  await crop(p, 2);
  await expect(p.getByText('2 selected', { exact: true })).toBeVisible();
  await expect(action(p)).toBeEnabled();
  const only = p.getByRole('switch', { name: 'Keep other pages' });
  await only.click();
  await expect(action(p)).toBeDisabled();
  const consent = p.getByRole('switch', { name: 'Exclude attached files' });
  await consent.click();
  await expect(action(p)).toBeEnabled();
  await only.click();
  await expect(consent).toHaveCount(0);
  await only.click();
  await expect(consent).not.toBeChecked();
  await consent.click();
  const { doc, text } = await save(p);
  expect(doc.getPageCount()).toBe(1);
  expect(text).toEqual(['NOTE1', 'NOTE2']);
  const files = doc.context
    .enumerateIndirectObjects()
    .filter(([, v]) => v instanceof PDFDict && v.get(PDFName.of('Type')) === PDFName.of('Filespec'));
  expect(files).toHaveLength(2);
});

test('known page restrictions show a single inline recovery before export', async ({ page: p }) => {
  const doc = await notes(2);
  doc.getPage(0).node.set(PDFName.of('UnknownPageData'), PDFString.of('keep'));
  await stage(p, doc);
  await btn(p, 'Select all').click();
  await expect(action(p)).toBeDisabled();
  await expect(p.getByRole('alert')).toHaveCount(1);
  await expect(p.getByRole('alert')).toContainText('Page 1');
  await btn(p, 'Keep originals').click();
  await expect(p.getByRole('alert')).toHaveCount(0);
  const { doc: output } = await save(p);
  expect(output.getPageCount()).toBe(3);
  expect(output.getPage(0).node.lookup(PDFName.of('UnknownPageData'), PDFString).decodeText()).toBe('keep');
});

test('page metadata consent resets after leaving and returning to the same plan', async ({ page: p }) => {
  const doc = await notes(2);
  doc.getPage(0).node.set(PDFName.of('Metadata'), doc.context.register(doc.context.stream('page info')));
  await stage(p, doc);
  await btn(p, 'Select all').click();
  await expect(action(p)).toBeDisabled();
  const consent = p.getByRole('switch', { name: 'Allow removing affected document structures' });
  await expect(consent).toHaveAttribute('aria-checked', 'false');
  await expect(p.locator('#cp-structure-note')).toContainText(/page-level metadata/i);
  await expand(p, 'Layout and position');
  await consent.click();
  await expect(action(p)).toBeEnabled();
  await menu(p, 'Destination').selectOption('insert');
  await expect(consent).toHaveCount(0);
  await menu(p, 'Destination').selectOption('replace');
  await expect(consent).toHaveAttribute('aria-checked', 'false');
  await expect(action(p)).toBeDisabled();
  await menu(p, 'Destination').selectOption('Keep pages and insert copies');
  await expect(consent).toHaveCount(0);
  const { doc: result } = await save(p);
  expect(result.getPageCount()).toBe(3);
  expect(result.getPage(0).node.has(PDFName.of('Metadata'))).toBe(true);
});

test('export failure preserves scroll, layout, choices and crops for a safe change', async ({ page: p }) => {
  await p.setViewportSize({ width: 1280, height: 720 });
  const doc = await notes(4);
  doc
    .getPage(0)
    .node.addContentStream(
      doc.context.register(doc.context.flateStream('BI /W 1 /H 1 /BPC 8 /CS /G /F /AHx ID 80> EI')),
    );
  await stage(p, doc);
  await crop(p, 1);
  await crop(p, 2);
  await choose(p, 'Side by side');
  await action(p).evaluate((b) => b.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const top = () => p.locator('.cp-choosing').evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const before = await top();
  await action(p).click();
  await expect(p.getByRole('alert')).toContainText('Page 1');
  await expect(p.getByRole('alert')).toHaveCount(1);
  await expect(btn(p, 'Try again')).toHaveCount(0);
  await expect(p.locator('.intab-toast')).toHaveCount(0);
  await expect(action(p)).toBeDisabled();
  expect(await top()).toBe(before);
  await expect(btn(p, 'Saved crops (2)')).toBeVisible();
  await expect(p.getByText('2 selected', { exact: true })).toBeVisible();
  await expect(p.getByRole('radio', { name: 'Side by side' })).toBeChecked();
  await expand(p, 'Layout and position');
  await choose(p, 'Separate');
  await expect(p.getByRole('alert')).toHaveCount(0);
  const saved = await save(p);
  expect(saved.doc.getPages().map((pg) => pg.getHeight())).toEqual([300, 300, 600, 600]);
});

test('a temporary worker error offers one toast and preserves the preview for retry', async ({ page: p }) => {
  await stage(p, await notes(2));
  await btn(p, 'Select all').click();
  await p.evaluate(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args: unknown[]) {
      if (message.operation !== 'compose') return Reflect.apply(post, this, [message, ...args]);
      Worker.prototype.postMessage = post;
      setTimeout(
        () =>
          this.dispatchEvent(
            new MessageEvent('message', { data: { ok: false, id: message.id, error: 'Worker timed out' } }),
          ),
        10,
      );
    };
  });
  await action(p).click();
  await expect(p.locator('.intab-toast')).toContainText('Create PDF');
  await expect(p.getByRole('alert')).toHaveCount(0);
  await expect(action(p)).toBeEnabled();
  expect((await save(p)).doc.getPageCount()).toBe(1);
});

test('omitting an association warns about shared files and preserves the document attachment', async ({
  page: p,
}) => {
  const doc = await notes(3);
  const c = doc.context;
  const stream = c.register(c.stream('shared bytes', { Type: 'EmbeddedFile' }));
  const name = PDFString.of('notes.txt');
  const spec = c.register(c.obj({ Type: 'Filespec', F: name, EF: { F: stream }, AFRelationship: 'Data' }));
  doc.getPage(2).node.set(PDFName.of('AF'), c.obj([spec]));
  doc.catalog.set(PDFName.of('Names'), c.obj({ EmbeddedFiles: { Names: [name, spec] } }));
  await stage(p, doc);
  await btn(p, 'Select Page 1').click();
  await btn(p, 'Select Page 2').click();
  await p.getByRole('switch', { name: 'Keep other pages' }).click();
  const consent = p.getByRole('switch', { name: 'Exclude attached files' });
  await expect(action(p)).toBeDisabled();
  await consent.click();
  await expect(action(p)).toBeEnabled();
  await p.getByRole('switch', { name: 'Keep other pages' }).click();
  await expect(consent).toHaveCount(0);
  await p.getByRole('switch', { name: 'Keep other pages' }).click();
  await expect(consent).toHaveAttribute('aria-checked', 'false');
  await expect(action(p)).toBeDisabled();
  await consent.click();
  const { path } = await save(p);
  const attachment = test.info().outputPath('shared.txt');
  execFileSync('pdfdetach', ['-save', '1', '-o', attachment, path]);
  expect(await readFile(attachment, 'utf8')).toBe('shared bytes');
  await btn(p, 'Change settings').click();
  await expect(p.locator('.cp-desk')).toBeVisible();
  await expect(p.getByText(/shared files may remain/i)).toBeVisible();
  await expect(btn(p, 'Save PDF')).toBeDisabled();
  await expect(consent).toHaveAttribute('aria-checked', 'false');
  await btn(p, 'More actions').click();
  await btn(p, 'Page settings').click();
  await expect(action(p)).toBeDisabled();
});

test('saved print ranges require consent when ambiguous and stay intact on Separate or in-place crop', async ({
  page: p,
}) => {
  const doc = await notes(2);
  doc.catalog.getOrCreateViewerPreferences().setPrintPageRange({ start: 1, end: 1 });
  await stage(p, doc);
  await crop(p, 1);
  await btn(p, 'Select Page 2').click();
  await expect(action(p)).toBeDisabled();
  const consent = p.getByRole('switch', { name: 'Allow removing affected document structures' });
  await expect(consent).toHaveAttribute('aria-checked', 'false');
  await expect(p.locator('#cp-structure-note')).toContainText(/default print range/i);
  await expand(p, 'Layout and position');
  await choose(p, 'Separate');
  await expect(consent).toHaveCount(0);
  const { doc: output } = await save(p);
  expect(output.getPages().map((page) => page.getHeight())).toEqual([300, 600]);
  expect(output.catalog.getOrCreateViewerPreferences().getPrintPageRange()).toEqual([{ start: 1, end: 1 }]);
  // Now verify explicit consent path on ambiguous 2-up composition
  await stage(p, doc);
  await crop(p, 1);
  await btn(p, 'Select Page 2').click();
  await expect(action(p)).toBeDisabled();
  await consent.click();
  await expect(consent).toHaveAttribute('aria-checked', 'true');
  await expect(action(p)).toBeEnabled();
  await consent.click();
  await expect(action(p)).toBeDisabled();
  await consent.click();
  const { doc: combined } = await save(p);
  expect(combined.getPageCount()).toBe(1);
  expect(combined.catalog.getOrCreateViewerPreferences().dict.has(PDFName.of('PrintPageRange'))).toBe(false);
});

test('reopening a combined sheet protects nested files and recovers by keeping other pages', async ({
  page: p,
}) => {
  const doc = await notes(4);
  const c = doc.context;
  const stream = c.register(c.stream('blank page data', { Type: 'EmbeddedFile' }));
  const spec = c.register(
    c.obj({ Type: 'Filespec', F: PDFString.of('data.txt'), EF: { F: stream }, AFRelationship: 'Data' }),
  );
  doc.getPage(0).node.delete(PDFName.Contents);
  doc.getPage(0).node.set(PDFName.of('AF'), c.obj([spec]));
  await stage(p, doc);
  await btn(p, 'Select Page 1').click();
  await btn(p, 'Select Page 2').click();
  const { bytes } = await save(p);
  await open(p, bytes);
  await btn(p, 'Select pages').click();
  await btn(p, 'Select Page 2').click();
  await btn(p, 'Select Page 3').click();
  const keep = p.getByRole('switch', { name: 'Keep other pages' });
  await keep.click();
  await action(p).click();
  await expect(p.getByRole('alert')).toContainText('attached files inside its artwork');
  await expect(p.getByText('2 selected', { exact: true })).toBeVisible();
  await keep.click();
  const recovered = await save(p);
  expect(recovered.doc.getPageCount()).toBe(2);
  expect(recovered.text).toEqual(['NOTE2', 'KEY2', 'NOTE3', 'KEY3', 'NOTE4', 'KEY4']);
});
