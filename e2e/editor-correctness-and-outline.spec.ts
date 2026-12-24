import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { readFile } from 'node:fs/promises';

async function samplePdf() {
  const doc = await PDFDocument.create();
  doc.addPage([420, 595]).drawText('Acceptance base text', { x: 40, y: 500 });
  return { name: 'acceptance.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
}

test('Pencil stroke color persists across consecutive strokes when edited in Draw mode', async ({ page }) => {
  await page.goto('/editor');
  await page.locator('.ed-start input[type="file"]').setInputFiles(await samplePdf());
  await expect(page.getByRole('button', { name: 'Draw', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  const drawStroke = async (y: number) => {
    const svg = page.locator('.ed-paper svg');
    const box = (await svg.boundingBox())!;
    await page.mouse.move(box.x + 80, box.y + y);
    await page.mouse.down();
    await page.mouse.move(box.x + 180, box.y + y + 12);
    await page.mouse.up();
  };

  // Stroke 1 in default blue
  await drawStroke(140);
  const paths = page.locator('.ed-paper svg g path[pointer-events="none"]');
  await expect(paths).toHaveCount(1);
  await expect(paths.nth(0)).toHaveAttribute('stroke', '#2556cb');

  // Change selected stroke color to Red while staying in Draw mode
  await page.getByRole('button', { name: 'Stroke color #dc2626' }).click();
  await expect(paths.nth(0)).toHaveAttribute('stroke', '#dc2626');

  // Stroke 2 must keep Red instead of reverting to default blue
  await drawStroke(200);
  await expect(paths).toHaveCount(2);
  await expect(paths.nth(0)).toHaveAttribute('stroke', '#dc2626');
  await expect(paths.nth(1)).toHaveAttribute('stroke', '#dc2626');

  // Switching to Select and back to Draw preserves Red pen color
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  await drawStroke(260);
  await expect(paths).toHaveCount(3);
  await expect(paths.nth(2)).toHaveAttribute('stroke', '#dc2626');
});

test('Text box outline, save, reopen without restore notice, and plain export', async ({ page }) => {
  await page.goto('/editor');
  await page.locator('.ed-start input[type="file"]').setInputFiles(await samplePdf());
  await page.getByRole('button', { name: 'Add text' }).click();
  const inline = page.getByLabel('Inline text editor');
  await inline.fill('Boxed heading');
  await inline.press('Control+Enter');

  // Default text box has no outline
  await expect(page.locator('[data-text-outline="true"]')).toHaveCount(0);

  // Enable outline and configure color + width
  await page.getByRole('checkbox', { name: 'Outline' }).check();
  await page.getByRole('button', { name: 'Outline color #dc2626' }).click();
  await page.getByLabel('Outline width (pt)').fill('3');
  await page.getByLabel('Outline width (pt)').blur();
  await expect(page.locator('[data-text-outline="true"]')).toHaveAttribute('stroke', '#dc2626');
  await expect(page.locator('[data-text-outline="true"]')).toHaveAttribute('stroke-width', '3');

  // Undo & redo preserve outline
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(page.locator('[data-text-outline="true"]')).toHaveAttribute('stroke-width', '3');

  // Save editable PDF
  const editDl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save PDF' }).click();
  const editedBytes = await readFile(await (await editDl).path());

  // Close & reopen editable PDF: no redundant "Editable objects restored." notification
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await page.locator('.ed-start input[type="file"]').setInputFiles({
    name: 'boxed-edited.pdf',
    mimeType: 'application/pdf',
    buffer: editedBytes,
  });
  await expect(page.locator('[data-text-outline="true"]')).toHaveAttribute('stroke', '#dc2626');
  await expect(page.locator('[data-text-outline="true"]')).toHaveAttribute('stroke-width', '3');
  await expect(page.getByText('Editable objects restored.')).toHaveCount(0);

  // Export plain PDF succeeds
  const plainDl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export plain PDF' }).click();
  const plainBytes = await readFile(await (await plainDl).path());
  const plainDoc = await PDFDocument.load(plainBytes);
  expect(plainDoc.getPageCount()).toBe(1);
});

test('Theme switch updates file picker card atomically without intermediate oklab frames', async ({ page }) => {
  await page.goto('/tool/merge');
  const dz = page.locator('.dz.tool-file-picker');
  await expect(dz).toBeVisible();
  const steps = await page.evaluate(() => new Promise<string[]>((resolve) => {
    const start = performance.now();
    const seen: string[] = [];
    const tick = () => {
      const el = document.querySelector('.dz.tool-file-picker');
      if (el) seen.push(getComputedStyle(el).backgroundColor);
      if (performance.now() - start < 220) requestAnimationFrame(tick);
      else resolve([...new Set(seen)]);
    };
    tick();
    document.querySelector<HTMLButtonElement>('[aria-label="Toggle light/dark theme"], [aria-label="Toggle theme"]')?.click();
  }));
  expect(steps.length).toBeLessThanOrEqual(2);
  expect(steps.some((c) => c.startsWith('oklab('))).toBe(false);
});
