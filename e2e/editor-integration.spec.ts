import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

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

test('a failed local font load can be retried without choosing the document again', async ({ page }) => {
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
    .setInputFiles(await sample());
  await expect(page.getByRole('alert')).toContainText('Liberation Sans');
  await expect(button(page, 'Shapes')).toHaveCount(0);
  await button(page, 'Retry').click();
  await expect(button(page, 'Shapes')).toBeEnabled();
  await expect(page.locator('.ed-page-loading,.ed-start .busy')).toHaveCount(0);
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
  await expect(page.locator('.ed-start .busy')).toBeVisible();
  await expect(button(page, 'Shapes')).toHaveCount(0);
  await button(page, 'Cancel').click();
  await input.setInputFiles(await sample());
  await expect(button(page, 'Shapes')).toBeEnabled();
});
