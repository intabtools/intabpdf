import { expect, test } from '@playwright/test';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { inflateSync } from 'node:zlib';

async function samplePdf(text = 'Original Print Base') {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawText(text, { x: 60, y: 760, size: 18 });
  return {
    name: 'print-test.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await doc.save()),
  };
}

function sampleQuadrantPng() {
  const canvas = createCanvas(200, 120);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#2563eb';
  ctx.fillRect(0, 0, 100, 60);
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(100, 0, 100, 60);
  ctx.fillStyle = '#16a34a';
  ctx.fillRect(0, 60, 100, 60);
  ctx.fillStyle = '#eab308';
  ctx.fillRect(100, 60, 100, 60);
  return {
    name: 'quadrants.png',
    mimeType: 'image/png',
    buffer: canvas.encodeSync('png'),
  };
}

test('direct Editor printing prints unsaved edits & cropped image while preserving session and Ctrl+P', async ({ page }) => {
  const printedBytes: number[][] = [];
  await page.exposeFunction('__capturePrintPdf', (arr: number[]) => {
    printedBytes.push(arr);
  });
  await page.addInitScript(() => {
    window.intab = {
      ...(window.intab ?? {}),
      previewPrintPdf: async (bytes: Uint8Array) => {
        const w = window as unknown as { __capturePrintPdf: (arr: number[]) => Promise<void> };
        await w.__capturePrintPdf(Array.from(bytes));
        return true;
      },
    } as typeof window.intab;
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/editor');
  await page.locator('.ed input[type=file]').first().setInputFiles(await samplePdf());

  // Add an unsaved text edit
  await page.getByRole('button', { name: 'Add text' }).click();
  const inline = page.getByLabel('Inline text editor');
  await inline.fill('Printed Unsaved Edit');

  // Inline-editing isolation: Ctrl+P while focused in textarea must NOT trigger printing
  await inline.press('Control+p');
  await page.waitForTimeout(150);
  expect(printedBytes).toHaveLength(0);

  // Commit inline text
  await inline.press('Control+Enter');
  await expect(page.locator('.ed-topbar')).toContainText('Unsaved');

  // Insert and crop a 4-quadrant PNG image strictly inside top-left blue quadrant
  await page.getByRole('button', { name: 'Insert image' }).click();
  await page.locator('.ed-media input[type=file]').setInputFiles(sampleQuadrantPng());
  await page.getByRole('button', { name: 'Crop image' }).click();
  const overlay = page.locator('[data-crop-overlay]');
  await expect(overlay).toBeVisible();
  const frame = (await overlay.locator('[data-crop-frame="true"]').boundingBox())!;
  const se = (await overlay.locator('[data-crop-handle="se"]').boundingBox())!;
  await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2);
  await page.mouse.down();
  await page.mouse.move(frame.x + frame.width * 0.35, frame.y + frame.height * 0.35, { steps: 5 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: 'Reset crop' })).toBeVisible();

  // Print via Editor More menu -> Print PDF
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Print PDF' }).click();
  await expect.poll(() => printedBytes.length).toBe(1);

  // Inspect actual printed PDF bytes (PDF emits WinAnsi text as uppercase hex string)
  const out = Buffer.from(printedBytes[0]);
  const expectedHex = Buffer.from('Printed Unsaved Edit', 'latin1').toString('hex').toUpperCase();
  expect(out.toString('latin1')).toContain(`<${expectedHex}>`);
  const doc = await PDFDocument.load(out);
  const embedded: { width: number; height: number; rgb: Buffer }[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    if (obj.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
    if (obj.dict.get(PDFName.of('ColorSpace')) !== PDFName.of('DeviceRGB')) continue;
    const width = Number(obj.dict.get(PDFName.of('Width')));
    const height = Number(obj.dict.get(PDFName.of('Height')));
    embedded.push({ width, height, rgb: inflateSync(Buffer.from(obj.contents)) });
  }
  expect(embedded).toHaveLength(1);
  expect(embedded[0].width).toBeLessThan(100);
  expect(embedded[0].height).toBeLessThan(60);
  for (let i = 0; i < embedded[0].rgb.length; i += 3) {
    expect(embedded[0].rgb[i + 2]).toBeGreaterThan(150);
    expect(embedded[0].rgb[i]).toBeLessThan(100);
  }

  // Dirty state, undo/redo history, and reversible Reset crop remain intact after printing
  await expect(page.locator('.ed-topbar')).toContainText('Unsaved');
  await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Reset crop' })).toBeVisible();

  // Trigger Print via Ctrl+P shortcut outside inline editing
  await page.locator('.ed-paper').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press('Control+p');
  await expect.poll(() => printedBytes.length).toBe(2);
});

test('Editor printing enforces drafts, undo/redo stack, Cmd+P, modal isolation, and popup-block feedback', async ({ page }) => {
  const printedBytes: number[][] = [];
  await page.exposeFunction('__capturePrintPdf2', (arr: number[]) => {
    printedBytes.push(arr);
  });
  await page.addInitScript(() => {
    // Web mode: intercept window.open so we can test both print handoff and popup blocking
    const w = window as unknown as {
      __blockPopup?: boolean;
      __capturePrintPdf2: (arr: number[]) => Promise<void>;
    };
    window.open = ((url?: string | URL) => {
      if (w.__blockPopup) return null;
      if (typeof url === 'string' && url.startsWith('blob:')) {
        fetch(url).then((r) => r.arrayBuffer()).then((buf) => w.__capturePrintPdf2(Array.from(new Uint8Array(buf))));
      }
      return { closed: false, close() {}, focus() {} } as unknown as Window;
    }) as typeof window.open;
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/editor');
  await page.locator('.ed input[type=file]').first().setInputFiles(await samplePdf());

  // 1. Valid pending inline draft is included in printed output via More -> Print PDF
  await page.getByRole('button', { name: 'Add text' }).click();
  const inline = page.getByLabel('Inline text editor');
  await inline.fill('Pending Valid Draft');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Print PDF' }).click();
  await expect.poll(() => printedBytes.length).toBe(1);
  const validHex = Buffer.from('Pending Valid Draft', 'latin1').toString('hex').toUpperCase();
  expect(Buffer.from(printedBytes[0]).toString('latin1')).toContain(`<${validHex}>`);

  // 2. Invalid active draft (unsupported non-WinAnsi char) blocks printing and stays editable
  await page.getByRole('button', { name: 'Add text' }).click();
  const inline2 = page.getByLabel('Inline text editor');
  await inline2.fill('Bad 🎉 Draft');
  await page.getByRole('button', { name: 'More actions' }).click();
  const printItem = page.getByRole('menuitem', { name: 'Print PDF' });
  await expect(printItem).toBeDisabled();
  await page.keyboard.press('Escape');
  expect(printedBytes).toHaveLength(1);
  await expect(inline2).toHaveValue('Bad 🎉 Draft');

  // Fix and commit the draft so undo/redo stack has clean entries
  await inline2.fill('Committed Print Text');
  await inline2.press('Control+Enter');

  // 3. Popup blocked returns clear recovery feedback without crashing or losing edits
  await page.evaluate(() => {
    (window as unknown as { __blockPopup: boolean }).__blockPopup = true;
  });
  await page.locator('.ed-paper').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press('Meta+p'); // Cmd+P shortcut
  await expect(page.getByText(/Allow a new PDF tab to print/i)).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __blockPopup: boolean }).__blockPopup = false;
  });

  // 4. Undo and redo history remain completely intact after printing
  await expect(page.locator('.ed-topbar')).toContainText('Unsaved');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: 'Redo' })).toBeEnabled();
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(page.locator('.ed-paper svg text').last()).toContainText('Committed Print Text');

  // 5. Open modal ([aria-modal="true"]) blocks Cmd+P / Ctrl+P
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('[aria-modal="true"]')).toBeVisible();
  await page.keyboard.press('Control+p');
  await page.waitForTimeout(150);
  expect(printedBytes).toHaveLength(1);
  await page.keyboard.press('Escape');
});
