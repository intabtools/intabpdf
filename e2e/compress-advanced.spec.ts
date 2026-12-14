import { test, expect, type Page } from '@playwright/test';
import { PDFDocument, PDFName } from 'pdf-lib';
import { imageOnlyFixture } from './fixtures/imageOnly';

const consent = (p: Page) => p.getByRole('checkbox', { name: /I accept/ });
const run = (p: Page) => p.getByRole('button', { name: /Create image-only/ });
const result = (p: Page) => p.getByRole('region', { name: 'Processing results' });
const file = (name: string, bytes: Uint8Array) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.from(bytes),
});

async function start(page: Page) {
  await page.goto('/tool/compress');
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(file('Office.pdf', await imageOnlyFixture()));
  await expect(page.getByRole('button', { name: 'Preserve text' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await page.getByRole('button', { name: /Image-only/ }).click();
}

test('mobile image-only settings, consent scope, exact bytes, preview and saved geometry', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await start(page);
  await expect(run(page)).toBeDisabled();
  await consent(page).check();
  await page.getByRole('switch', { name: /extreme/ }).click();
  await expect(consent(page)).not.toBeChecked();
  await consent(page).check();
  await page.getByRole('button', { name: 'Set target to 50 KB' }).click();
  await expect(page.getByText('50,000 bytes per PDF.')).toBeVisible();
  await expect(run(page)).toBeDisabled();
  await page.getByLabel('Target size unit').click();
  await page.getByRole('option', { name: 'KiB' }).click();
  await expect(page.getByText('51,200 bytes per PDF.')).toBeVisible();
  await page.getByLabel('Target per PDF').fill('-1');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByLabel('Target per PDF').fill('50');
  await consent(page).focus();
  await page.keyboard.press('Space');
  await run(page).click();
  await expect(result(page)).toContainText('51,200 bytes requested');
  await expect(result(page)).toContainText('No size reduction');
  await page.getByRole('button', { name: 'Preview output' }).click();
  await expect(page.getByText('Page 1 of 6')).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('Page 2 of 6')).toBeVisible();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save PDF' }).click();
  const bytes = await (await saved).createReadStream().then(async (stream) => {
    const parts: Buffer[] = [];
    for await (const part of stream) parts.push(part);
    return Buffer.concat(parts);
  });
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(6);
  await expect(result(page)).toContainText(
    bytes.length <= 51200 ? 'Target met' : 'Target not reached'
  );
  await page.getByRole('button', { name: 'Change settings' }).click();
  await expect(consent(page)).not.toBeChecked();
  await page.getByRole('button', { name: 'Preserve text' }).click();
  await expect(page.getByRole('tab', { name: /Recommended/ })).toBeVisible();
});

test('batch rechecks consent on adding files, names failures, previews stored members and separates ZIP size', async ({
  page,
}) => {
  await start(page);
  await consent(page).check();
  const doc = await PDFDocument.create();
  doc.addPage([100, 100]);
  const blank = await doc.save();
  doc.catalog.set(PDFName.of('AcroForm'), doc.context.obj({ XFA: [] }));
  await page
    .locator('input[type=file]')
    .last()
    .setInputFiles([
      file('corrupt.pdf', new Uint8Array([1, 2, 3])),
      file('Office.pdf', blank),
      file('xfa.pdf', await doc.save()),
    ]);
  await expect(consent(page)).not.toBeChecked();
  await page.getByLabel('Target per PDF').fill('10');
  await consent(page).check();
  await run(page).click();
  for (const text of [
    '2 of 4 created',
    'ZIP size',
    'Target met',
    'Target not reached',
    'smallest complete PDF tested',
    'corrupt.pdf',
    'xfa.pdf',
    'image-only-Office-2.pdf',
  ]) {
    await expect(result(page)).toContainText(text);
  }
  await page.getByRole('button', { name: 'Preview image-only-Office-2.pdf' }).click();
  await expect(page.getByText('Page 1 of 1')).toBeVisible();
  await page.getByRole('button', { name: 'Close preview' }).click();
  await expect(page.getByRole('button', { name: 'Save ZIP' })).toBeVisible();
});

test('cancel during conversion, retry and leave during a pending encode', async ({ page }) => {
  await page.goto('/');
  await page.locator('a[href="/tool/compress"]').first().click();
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(file('office.pdf', await imageOnlyFixture()));
  await page.getByRole('button', { name: /Image-only/ }).click();
  await consent(page).check();
  for (const leave of [false, true]) {
    await page.evaluate(() => {
      const encode = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (cb, type, q) {
        HTMLCanvasElement.prototype.toBlob = encode;
        encode.call(
          this,
          (b) => {
            document.documentElement.dataset.pending = 'yes';
            window.addEventListener(
              'resume-encode',
              () => {
                delete document.documentElement.dataset.pending;
                cb(b);
              },
              { once: true }
            );
          },
          type,
          q
        );
      };
    });
    await run(page).click();
    await expect(page.locator('html')).toHaveAttribute('data-pending', 'yes');
    if (leave) {
      await page.evaluate(() => history.back());
      await page.getByRole('button', { name: 'Cancel and leave' }).click();
    } else await page.getByRole('button', { name: 'Cancel processing', exact: true }).click();
    await page.evaluate(() => window.dispatchEvent(new Event('resume-encode')));
    await expect(page.getByRole('button', { name: 'Cancel processing', exact: true })).toBeHidden();
    await expect(result(page)).toHaveCount(0);
  }
  await expect(page).toHaveURL(/\/$/);
  await start(page);
  await consent(page).check();
  await run(page).click();
  await expect(result(page)).toBeVisible();
  await page.getByRole('button', { name: 'Preview output' }).click();
  await page.getByRole('button', { name: 'Close preview' }).click();
  await expect(result(page)).toBeVisible();
});
