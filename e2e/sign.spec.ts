import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { decodePDFRawStream, degrees, PDFArray, PDFDocument, PDFRawStream } from 'pdf-lib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const samplePdf = path.resolve(__dirname, 'fixtures/sample.pdf');

test.describe('Sign PDF End-to-End Workflow', () => {
  test('Workflow 1: Uploads PDF, types a signature, signs and downloads valid PDF', async ({ page }) => {
    await page.goto('/tool/sign');

    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles(samplePdf);

    // Verify signature creator is visible
    await expect(page.locator('text=Create Signature')).toBeVisible({ timeout: 10000 });

    // Switch to Type tab
    await page.locator('button:has-text("Type")').click();

    // Type a signature name
    const nameInput = page.locator('input[placeholder="Type your name..."]');
    await expect(nameInput).toBeVisible();
    await nameInput.fill('Alex Rivera');

    // Sign PDF CTA button should become enabled
    const signBtn = page.locator('button.cta:has-text("Sign PDF")');
    await expect(signBtn).toBeEnabled();
    await signBtn.click();

    // Wait for the Save PDF button
    const savePdfBtn = page.locator('button:has-text("Save PDF")');
    await expect(savePdfBtn).toBeVisible({ timeout: 15000 });

    // Download the signed PDF
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      savePdfBtn.click(),
    ]);

    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    expect(fs.existsSync(downloadPath!)).toBe(true);

    const fileBytes = fs.readFileSync(downloadPath!);
    expect(fileBytes.byteLength).toBeGreaterThan(100);

    // Verify %PDF header
    const header = fileBytes.subarray(0, 4).toString('utf-8');
    expect(header).toBe('%PDF');

    // Parse and verify page count is preserved (sample.pdf has 5 pages)
    const doc = await PDFDocument.load(fileBytes);
    expect(doc.getPageCount()).toBe(5);
  });
});

test.describe('Signature date', () => {
  test.use({ timezoneId: 'Asia/Kolkata' });

  for (const { action, states } of [
    { action: 'enable', states: [true] },
    { action: 'enable then disable', states: [true, false] },
    { action: 'enable, disable then re-enable', states: [true, false, true] },
  ]) {
    test(`${action} the date on a cropped, rotated page`, async ({ page }) => {
      // Just after local midnight, while the UTC date is still January 1.
      await page.clock.setFixedTime(new Date('2026-01-01T19:00:00Z'));
      const source = await PDFDocument.create();
      const first = source.addPage([600, 800]);
      first.setCropBox(100, 140, 400, 540);
      first.setRotation(degrees(90));
      source.addPage();
      await page.goto('/tool/sign');
      await page.locator('.dz input').setInputFiles({
        name: 'rotated.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await source.save()),
      });
      const toggle = page.getByRole('switch', { name: 'Add today date' });
      await expect(toggle).not.toBeChecked();
      for (const checked of states) {
        if (checked) await toggle.click();
        else await toggle.press('Space');
        await expect(toggle).toBeChecked({ checked });
      }

      const enabled = states[states.length - 1];
      await page.getByRole('tab', { name: 'Type' }).click();
      await page.getByLabel('Sign Page').click();
      await page.getByRole('option', { name: /First page/ }).click();
      await page.getByRole('radio', { name: 'Bottom Left' }).click();
      await expect(toggle).toBeChecked({ checked: enabled });
      await page.getByRole('button', { name: 'Sign PDF', exact: true }).click();
      const pending = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Save PDF', exact: true }).click();
      const output = test.info().outputPath('signed.pdf');
      await (await pending).saveAs(output);

      const doc = await PDFDocument.load(fs.readFileSync(output));
      const [signed, untouched] = doc.getPages();
      expect(signed.getCropBox()).toEqual(first.getCropBox());
      expect(signed.getRotation().angle).toBe(90);
      expect(untouched.node.Contents()).toBeUndefined();
      // The input is blank. Only the signature image and optional Helvetica label draw ink.
      const contents = signed.node.Contents();
      const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
      const commands = streams.map(ref => {
        const stream = doc.context.lookup(ref);
        if (!(stream instanceof PDFRawStream)) throw new Error('Missing signature content stream');
        return new TextDecoder().decode(decodePDFRawStream(stream).decode());
      }).join('\n');
      expect(commands).toContain(' Do');
      const labels = Array.from(commands.matchAll(/<([0-9A-F]+)> Tj/gi), m => Buffer.from(m[1], 'hex').toString());
      expect(labels).toEqual(enabled ? ['Signed: 2026-01-02'] : []);
    });
  }
});
