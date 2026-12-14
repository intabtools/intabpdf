import { expect, test } from '@playwright/test';
import { degrees, PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { readFile, writeFile } from 'node:fs/promises';

test('download preserves mixed fonts, column order, blank pages, rotated runs and Unicode', async ({ page }, info) => {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const sheet = doc.addPage();
  sheet.drawText('One ', { x: 50, y: 600, font: regular, size: 12 });
  sheet.drawText('two', { x: 50 + regular.widthOfTextAtSize('One ', 12), y: 600, font: bold, size: 12 });
  sheet.drawText('Next', { x: 50, y: 586, font: bold, size: 12 });
  sheet.drawText('Right', { x: 350, y: 600, font: regular, size: 12 });
  sheet.drawText('column', { x: 350, y: 586, font: regular, size: 12 });
  doc.addPage();
  const rotated = doc.addPage();
  rotated.drawText('Café ', { x: 80, y: 20, size: 12, font: regular, rotate: degrees(90) });
  rotated.drawText('fin', { x: 80, y: 20 + regular.widthOfTextAtSize('Café ', 12), size: 12, font: bold, rotate: degrees(90) });

  // Map the encoded glyphs explicitly to exercise non-Latin text without a system font.
  const last = doc.addPage();
  const mapping = doc.context.register(doc.context.stream(`/CIDInit /ProcSet findresource begin
12 dict begin begincmap
/CMapName /Fixture def /CMapType 2 def
1 begincodespacerange <00> <FF> endcodespacerange
3 beginbfchar <41> <03A9> <42> <6F22> <43> <FB01> endbfchar
endcmap CMapName currentdict /CMap defineresource pop end end`));
  const font = doc.context.register(doc.context.obj({
    Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', ToUnicode: mapping,
  }));
  last.node.setFontDictionary(PDFName.of('F1'), font);
  last.node.addContentStream(doc.context.register(doc.context.stream('BT /F1 12 Tf 50 500 Td (ABC) Tj ET')));
  const path = info.outputPath('layout.pdf');
  await writeFile(path, await doc.save());
  await page.goto('/tool/extract-text');
  await page.locator('.dz input').setInputFiles(path);
  await page.locator('button.cta').filter({ hasText: /Extract text/i }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save TXT' }).click();
  const dest = info.outputPath('layout.txt');
  await (await pending).saveAs(dest);
  expect(await readFile(dest, 'utf8')).toBe('One two\nNext\n\nRight\ncolumn\n\n\n\nCafé fin\n\nΩ漢ﬁ');
});

test('image-only and blank files are named in a partial text batch', async ({ page }) => {
  const files = [];
  for (const name of ['blank', 'scan', 'text']) {
    const doc = await PDFDocument.create();
    const sheet = doc.addPage();
    if (name === 'scan') sheet.drawImage(await doc.embedPng(await readFile('e2e/fixtures/sample.png')));
    if (name === 'text') sheet.drawText('Extract me');
    files.push({ name: name + '.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
  }
  await page.goto('/tool/extract-text');
  await page.locator('.dz input').setInputFiles(files);
  await page.locator('button.cta').filter({ hasText: /Extract text/i }).click();
  const results = page.getByRole('region', { name: 'Processing results' });
  await expect(results).toContainText('1 of 3 files processed');
  await expect(results).toContainText(/blank.pdf.*No selectable text.*scan.pdf.*OCR/);
  const pending = page.waitForEvent('download');
  await results.getByRole('button', { name: 'Save ZIP' }).click();
  const zip = await readFile((await (await pending).path())!);
  expect(zip.toString('utf8', 30, 38)).toBe('text.txt');
  expect(zip.toString('utf8', 38, 48)).toBe('Extract me');
  expect(zip.readUInt32LE(48)).toBe(0x02014b50);
});
