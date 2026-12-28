import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

for (const touch of [false, true]) {
  test(`selected text box reopens for editing by ${touch ? 'tap' : 'click'} without moving it`, async ({ browser }) => {
    const page = await browser.newPage({
      viewport: touch ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      hasTouch: touch, isMobile: touch,
    });
    try {
      const pdf = await PDFDocument.create();
      pdf.addPage([500, 640]);
      await page.goto('/editor');
      await page.locator('.ed-start input[type=file]').first().setInputFiles({
        name: 'text.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()),
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await button('Add text').click();
      const field = page.getByLabel(touch ? 'Text content' : 'Inline text editor');
      await expect(field).toBeFocused();
      await field.fill('Original');
      if (touch) await button('Done').tap();
      else await field.press('Control+Enter');
      const canvas = page.locator('.ed-paper svg').first();
      const box = page.locator('.ed-paper [data-object-id]').first();
      const activate = touch ? 'tap' : 'click';
      await canvas[activate]({ position: { x: 195, y: 320 } });
      await expect(page.locator('[data-handle]')).toHaveCount(0);
      await box[activate]();
      await expect(page.locator('[data-handle]').first()).toBeVisible();
      await expect(field).toHaveCount(0);
      const before = await box.boundingBox();
      // Use distinct points so editing does not depend on a synthesized double-click.
      await box[activate]({ position: { x: 18, y: 12 } });
      await expect(field).toBeFocused({ timeout: 2000 });
      await expect(field).toHaveValue('Original');
      await field.fill('Revised');
      if (touch) await button('Done').tap();
      else await field.press('Control+Enter');
      await expect(box).toContainText('Revised');
      expect(await box.boundingBox()).toEqual(before);
      await button('Undo').click();
      await expect(box).toContainText('Original');
      await button('Redo').click();
      await expect(box).toContainText('Revised');
    } finally {
      await page.close();
    }
  });
}
