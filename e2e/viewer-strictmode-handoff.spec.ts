import { test, expect } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

async function createSamplePdf(text: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([400, 500]).drawText(text, { x: 40, y: 400, size: 16 });
  return Buffer.from(await doc.save());
}

test.describe('Viewer StrictMode generated-PDF handoff', () => {
  test('renders generated PDF on initial Viewer mount under StrictMode, preserves across About/Back, and supports close/reopen and active replacement', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        errors.push(msg.text());
      }
    });

    await page.addInitScript(() => {
      const baseUa = navigator.userAgent;
      Object.defineProperty(navigator, 'userAgent', {
        get: () => `${baseUa} Electron`,
        configurable: true,
      });
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/tool/text-to-pdf');

    // 1. Generate a PDF and hand off to Viewer (mounts ViewerPage with currentFile already set)
    await page.locator('textarea').first().fill('StrictMode Handoff Alpha');
    await page.locator('button.cta').first().click();

    const resultsRegion = page.getByRole('region', { name: 'Processing results' });
    await expect(resultsRegion).toBeVisible();
    await resultsRegion.getByRole('button', { name: 'Open in Viewer' }).click();
    await page.getByRole('dialog', { name: 'Leave this tool?' }).getByRole('button', { name: 'Leave tool' }).click();

    await expect(page).toHaveURL(/\/viewer$/);
    await expect(page.locator('.pg-item[data-page="1"] .textLayer')).toContainText('StrictMode Handoff Alpha', {
      timeout: 10000,
    });
    await expect(page.locator('.pdf-loading-view, .pdf-full-loading-screen')).toHaveCount(0);
    await expect(page.locator('.pg-item[data-page="1"] canvas')).toHaveCount(1);

    // 2. Navigate to About via Command Palette and return via Back; active Viewer session must stay intact
    await page.getByRole('button', { name: 'More document actions' }).click();
    await page.getByRole('menuitem', { name: 'Search tools' }).click();
    const paletteInput = page.getByRole('dialog', { name: 'Search tools' }).locator('input');
    await paletteInput.fill('About');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/about(?:\?platform=electron)?$/);

    await page.goBack();
    await expect(page).toHaveURL(/\/viewer(?:\?platform=electron)?$/);
    await expect(page.locator('.pg-item[data-page="1"] .textLayer')).toContainText('StrictMode Handoff Alpha');
    await expect(page.locator('.pdf-loading-view, .pdf-full-loading-screen')).toHaveCount(0);

    // 3. Replace the active Viewer document directly with a Rotate result (without Close PDF)
    await page.keyboard.press('Control+k');
    await page.getByRole('dialog', { name: 'Search tools' }).locator('input').fill('Rotate pages');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/tool\/rotate(?:\?platform=electron)?$/);

    const rotatePdf = await createSamplePdf('StrictMode Rotate Replacement');
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'rotate-handoff.pdf',
      mimeType: 'application/pdf',
      buffer: rotatePdf,
    });
    await expect(page.getByRole('button', { name: 'Remove rotate-handoff.pdf' })).toBeVisible();
    await page.locator('button.cta').first().click();

    await expect(resultsRegion).toBeVisible();
    await resultsRegion.getByRole('button', { name: 'Open in Viewer' }).click();
    await page.getByRole('dialog', { name: 'Leave this tool?' }).getByRole('button', { name: 'Leave tool' }).click();

    await expect(page).toHaveURL(/\/viewer(?:\?platform=electron)?$/);
    await expect(page.locator('.pg-item[data-page="1"] .textLayer')).toContainText('StrictMode Rotate Replacement', {
      timeout: 10000,
    });
    await expect(page.locator('.pdf-loading-view, .pdf-full-loading-screen')).toHaveCount(0);
    await expect(page.locator('.pg-item[data-page="1"] canvas')).toHaveCount(1);

    // 4. Close PDF, then reopen a fresh generated PDF from Text to PDF
    await page.getByRole('button', { name: 'Close PDF' }).click();
    await expect(page).toHaveURL(/\/(?:\?platform=electron)?$/);

    await page.locator('a[href*="/tool/text-to-pdf"]').first().click();
    await expect(page).toHaveURL(/\/tool\/text-to-pdf(?:\?platform=electron)?$/);
    await page.locator('textarea').first().fill('StrictMode Reopen Gamma');
    await page.locator('button.cta').first().click();

    await expect(resultsRegion).toBeVisible();
    await resultsRegion.getByRole('button', { name: 'Open in Viewer' }).click();
    await page.getByRole('dialog', { name: 'Leave this tool?' }).getByRole('button', { name: 'Leave tool' }).click();

    await expect(page).toHaveURL(/\/viewer(?:\?platform=electron)?$/);
    await expect(page.locator('.pg-item[data-page="1"] .textLayer')).toContainText('StrictMode Reopen Gamma', {
      timeout: 10000,
    });
    await expect(page.locator('.pdf-loading-view, .pdf-full-loading-screen')).toHaveCount(0);
    await expect(page.locator('.pg-item[data-page="1"] canvas')).toHaveCount(1);

    expect(errors).toEqual([]);
  });
});
