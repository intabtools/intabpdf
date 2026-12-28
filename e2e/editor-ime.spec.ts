import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

for (const action of ['Done', 'Save PDF', 'Inline save']) {
  test(`Editor finalizes active composition on ${action} and saves the final text once`, async ({ browser }) => {
    const mobile = action !== 'Inline save';
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      isMobile: mobile, hasTouch: mobile,
    });
    try {
      const doc = await PDFDocument.create();
      doc.addPage([500, 640]);
      await page.goto('/editor');
      await page.locator('.ed-start input[type=file]').first().setInputFiles({
        name: 'ime.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()),
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await button('Add text').click();
      const field = page.getByLabel(mobile ? 'Text content' : 'Inline text editor');
      await expect(field).toBeFocused();
      await field.selectText();
      const cdp = await page.context().newCDPSession(page);
      for (const text of ['Caf', 'Café']) {
        await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
      }
      await expect(field).toHaveValue('Café');
      await expect(page.getByRole('alert')).toHaveCount(0, { timeout: 1000 });
      if (action === 'Done') {
        await button('Done').tap();
        await expect(field).toHaveCount(0);
      }
      await expect(button('Save PDF')).toBeEnabled();
      const downloaded = page.waitForEvent('download', { timeout: 6000 });
      if (mobile) await button('Save PDF').tap();
      else await button('Save PDF').click();
      const bytes = await readFile(await (await downloaded).path());
      // Check the rendered PDF separately from the editable scene below.
      try {
        const text = execFileSync('pdftotext', ['-', '-'], { input: bytes, encoding: 'utf8' });
        expect(text.trim()).toBe('Café');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto('/editor');
      await page.locator('.ed-start input[type=file]').first().setInputFiles({
        name: 'saved.pdf', mimeType: 'application/pdf', buffer: bytes,
      });
      await expect(page.locator('.ed-paper [data-object-id]')).toHaveCount(1);
      await expect(page.getByLabel('Text content')).toHaveValue('Café');
    } finally {
      await page.close();
    }
  });
}
