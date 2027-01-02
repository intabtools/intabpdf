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

async function checkHeader(page: Page) {
  const head = page.locator('.desk-head');
  await expect(head.locator('strong')).toHaveText('Combine Pages');
  await expect(head.locator('strong')).toBeVisible();
  await expect(head).not.toContainText(name);
  await expect(button(page, 'Save PDF')).toBeInViewport({ ratio: 1 });
  expect(await head.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
}

for (const platform of ['android', 'web', 'electron']) {
  test('stable Combine toolbar and complete source name on ' + platform, async ({ page }) => {
    await page.setViewportSize(
      platform === 'android' ? { width: 320, height: 680 } : { width: 1024, height: 680 },
    );
    await page.goto('/tool/combine-pages?platform=' + platform);
    await importPdf(page);
    await checkHeader(page);
    await button(page, 'More actions').click();
    await expect(page.getByRole('dialog').getByText(name, { exact: true })).toBeVisible();
    await expect(page.getByRole('dialog').getByLabel('Output file name')).toBeVisible();
    await page.keyboard.press('Escape');
    for (const action of ['Crop', 'Top', 'Apply crop', 'Preview']) await button(page, action).click();
    await page.locator('[aria-label="Generated PDF"] canvas').waitFor();
    await checkHeader(page);
    const back = button(page, 'Back to editing');
    await expect(back.locator('svg')).toBeVisible();
    if (platform === 'android') {
      for (const width of [369, 370, 371, 392]) {
        await page.setViewportSize({ width, height: 680 });
        await checkHeader(page);
        await expect(back.locator('svg')).toBeVisible();
      }
    }
    await back.click();
    await checkHeader(page);
  });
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

test('desktop publishes the result title before starting even an immediate download', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      intab: {
        setDocumentState(state: unknown) {
          document.documentElement.dataset.titleState = JSON.stringify(state);
        },
      },
    });
    document.addEventListener(
      'click',
      (event) => {
        if (event.target instanceof HTMLAnchorElement && event.target.download) {
          document.documentElement.dataset.atDownload = document.documentElement.dataset.titleState;
          event.preventDefault();
        }
      },
      true,
    );
  });
  await page.goto('/tool/combine-pages?platform=electron');
  const state = (attribute = 'titleState') =>
    page.evaluate((key) => JSON.parse(document.documentElement.dataset[key] ?? 'null'), attribute);
  const workspace = 'combine-pages';
  await expect.poll(() => state()).toEqual({ workspace });
  await importPdf(page);
  await expect.poll(() => state()).toEqual({ workspace, name, dirty: false, result: false });
  for (const action of ['Crop', 'Top', 'Apply crop']) await button(page, action).click();
  await expect.poll(() => state()).toEqual({ workspace, name, dirty: true, result: false });
  await button(page, 'More actions').click();
  await page.getByLabel('Output file name').fill('Notes');
  await page.keyboard.press('Escape');
  await button(page, 'Save PDF').click();
  await button(page, 'Change settings').waitFor();
  expect(await state('atDownload')).toEqual({ workspace, name: 'Notes.pdf', dirty: true, result: true });
  await button(page, 'Choose another PDF').click();
  await expect.poll(() => state()).toEqual({ workspace });
});
