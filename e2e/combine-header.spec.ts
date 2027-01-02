import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

const name = 'Field notes ' + 'A'.repeat(104) + '.pdf';
const button = (page: Page, label: string) => page.getByRole('button', { name: label, exact: true });

async function importPdf(page: Page) {
  await page
    .locator('.dz input')
    .first()
    .setInputFiles({
      name,
      mimeType: 'application/pdf',
      buffer: await readFile('e2e/fixtures/sample.pdf'),
    });
  await button(page, 'Crop').waitFor();
}

test('touch picker retains the chosen page and keyboard navigation restores focus feedback', async ({
  page,
}) => {
  await page.goto('/tool/combine-pages?platform=android');
  await importPdf(page);
  for (const action of ['Crop', 'Top', 'Apply crop', 'Preview']) await button(page, action).click();
  await page.locator('[aria-label="Generated PDF"] canvas').waitFor();
  const picker = page.getByLabel('Output page', { exact: true });
  // Reproduce Android WebView retaining :focus-visible when the native picker closes.
  await expect(page.locator('.processing-full-loading-screen')).toHaveCount(0);
  await button(page, 'Next page').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(picker).toBeFocused();
  await expect(picker).toHaveCSS('outline-style', 'solid');
  await picker.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true });
  await picker.dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true });
  // Picking the current page leaves the same native control mounted.
  await picker.selectOption('0');
  await expect(picker).toBeFocused();
  await expect(picker).toHaveValue('0');
  expect(await picker.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');
  await picker.press('ArrowDown');
  await expect(picker).toHaveValue('1');
  await expect(picker).toBeFocused();
  await expect(picker).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(picker).toBeFocused();
  await expect(picker).toHaveCSS('outline-style', 'solid');
});
