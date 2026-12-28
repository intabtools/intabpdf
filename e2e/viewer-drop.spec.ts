import { expect, test, type Locator } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

async function drop(target: Locator, marker: string, count = 1) {
  const doc = await PDFDocument.create();
  doc.addPage().drawText(marker);
  doc.addPage().drawText('Second');
  const bytes = Buffer.from(await doc.save()).toString('base64');
  await target.evaluate((el, { bytes, count }) => {
    const dataTransfer = new DataTransfer();
    for (let i = 0; i < count; i++) {
      const data = Uint8Array.from(atob(bytes), ch => ch.charCodeAt(0));
      dataTransfer.items.add(new File([data], 'drop.pdf', { type: 'application/pdf' }));
    }
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  }, { bytes, count });
}

test.beforeEach(async ({ page }) => {
  await page.goto('/viewer?platform=electron');
  await page.locator('.empty-card .dz').waitFor();
  await page.evaluate(() => {
    const stats = document.documentElement.dataset;
    stats.reads = stats.loads = stats.terminated = '0';
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      stats.reads = String(Number(stats.reads) + 1);
      return read.call(this);
    };
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args: [message: unknown, options?: StructuredSerializeOptions | Transferable[]]) {
      if ((args[0] as { action?: string })?.action === 'GetDocRequest') stats.loads = String(Number(stats.loads) + 1);
      return Reflect.apply(post, this, args);
    };
    const terminate = Worker.prototype.terminate;
    Worker.prototype.terminate = function () {
      stats.terminated = String(Number(stats.terminated) + 1);
      terminate.call(this);
    };
  });
});

test('empty card reads once and replacement releases the old worker', async ({ page }) => {
  const stats = page.locator('html');
  await drop(page.locator('.empty-card .dz'), 'Beacon');
  await expect(page.locator('.textLayer').getByText('Beacon')).toBeAttached();
  await page.keyboard.press('Control+f');
  await page.locator('.viewer-search-bar input').fill('Beacon');
  await expect(page.locator('.search-count')).toHaveText('1 of 1');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(page.locator('.vtb-page-badge')).toHaveText('2 / 2');
  await expect(stats).toHaveAttribute('data-reads', '1', { timeout: 1000 });
  await expect(stats).toHaveAttribute('data-loads', '1');
  await drop(page.locator('.cvs'), 'Updated');
  await expect(page.locator('.textLayer').getByText('Updated')).toBeAttached();
  await expect(stats).toHaveAttribute('data-reads', '2');
  await expect(stats).toHaveAttribute('data-loads', '2');
  await expect(stats).toHaveAttribute('data-terminated', '1');
});

test('multiple files dropped on the empty card are rejected before reading', async ({ page }) => {
  await drop(page.locator('.empty-card .dz'), 'Invalid selection', 2);
  await expect(page.locator('html')).toHaveAttribute('data-reads', '0', { timeout: 1000 });
  await expect(page.locator('.intab-toast')).toContainText(/one PDF/i);
  await expect(page.locator('html')).toHaveAttribute('data-loads', '0');
  await expect(page.locator('.empty-card .dz')).toBeVisible();
});

test('a failed external open keeps the current document and reading position', async ({ page }) => {
  await drop(page.locator('.empty-card .dz'), 'Original');
  await expect(page.locator('.textLayer').getByText('Original')).toBeAttached();
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(page.locator('.vtb-page-badge')).toHaveText('2 / 2');

  await page.evaluate(async () => {
    const modulePath = '/src/platform/index.ts';
    const { notifyFileOpenError } = await import(modulePath);
    notifyFileOpenError('Could not read the incoming PDF.');
  });

  await expect(page.locator('.intab-toast')).toContainText('Could not read the incoming PDF.');
  await expect(page.locator('.vtb-page-badge')).toHaveText('2 / 2');
  await expect(page.locator('html')).toHaveAttribute('data-terminated', '0');
  await page.getByRole('button', { name: 'Previous page', exact: true }).click();
  await expect(page.locator('.textLayer').getByText('Original')).toBeAttached();
});
