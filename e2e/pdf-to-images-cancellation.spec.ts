import { test, expect } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

test('cancelling final-page PNG encoding discards the result and allows retry', async ({ page }) => {
  await page.addInitScript(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      if (this.width !== 180 || this.height !== 240 || type !== 'image/png') {
        return encode.call(this, callback, type, quality);
      }

      HTMLCanvasElement.prototype.toBlob = encode;
      encode.call(this, (blob) => {
        const release = () => {
          callback(blob);
          document.documentElement.dataset.encoderReleased = 'yes';
        };
        window.addEventListener('release-final-page-encoder', release, { once: true });
        document.documentElement.dataset.encoderWaiting = 'yes';
      }, type, quality);
    };
  });

  const pdf = await PDFDocument.create();
  pdf.addPage([90, 120]);
  await page.goto('/tool/pdf-to-images');
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'one-page.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()),
  });

  const convert = page.getByRole('button', { name: /^Convert / });
  const result = page.getByRole('region', { name: 'Processing results' });
  await convert.click();
  await expect(page.locator('html')).toHaveAttribute('data-encoder-waiting', 'yes');
  await page.getByRole('button', { name: 'Cancel processing' }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('release-final-page-encoder')));
  await expect(page.locator('html')).toHaveAttribute('data-encoder-released', 'yes');
  await expect(convert).toBeEnabled();
  await expect(result).toBeHidden();

  await convert.click();
  await expect(result.getByRole('button', { name: 'Save PNG' })).toBeVisible();
});
