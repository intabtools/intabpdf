import { expect, test, type Page } from '@playwright/test';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { readFileSync, writeFileSync } from 'node:fs';

async function pdf(name: string, ...markers: string[]) {
  const doc = await PDFDocument.create();
  for (const marker of markers) doc.addPage().drawText(marker);
  return { name, mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
}

async function savePdf(page: Page, name: string) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save PDF', exact: true }).click();
  const path = test.info().outputPath(name);
  await (await download).saveAs(path);
  return PDFDocument.load(readFileSync(path), { updateMetadata: false });
}

// Our fixtures use the standard font with one hex-encoded text marker per page.
function expectPageMarkers(doc: PDFDocument, markers: string[]) {
  expect(doc.getPageCount()).toBe(markers.length);
  doc.getPages().forEach((page, i) => {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
    const commands = streams.map(ref => {
      const stream = doc.context.lookup(ref);
      if (!(stream instanceof PDFRawStream)) throw new Error('Missing page content');
      return new TextDecoder().decode(decodePDFRawStream(stream).decode());
    }).join(' ');
    expect(commands).toContain(`<${Buffer.from(markers[i]).toString('hex').toUpperCase()}> Tj`);
  });
}

async function failOnce(page: Page, names: string[]) {
  await page.evaluate(failures => {
    const read = File.prototype.arrayBuffer;
    const pending = new Set(failures);
    File.prototype.arrayBuffer = function () {
      if (pending.delete(this.name)) {
        return Promise.reject(new DOMException('Synthetic read failure', 'NotReadableError'));
      }
      return read.call(this);
    };
  }, names);
}

test('Merge retains valid files on partial selection failure and retries only failed files', async ({ page }) => {
  await page.goto('/tool/merge');
  await failOnce(page, ['second.pdf']);
  await page.locator('.dz input').setInputFiles([
    await pdf('first.pdf', 'FIRST', 'SECOND'),
    await pdf('second.pdf', 'THIRD', 'FOURTH'),
  ]);
  const failure = page.getByRole('dialog', { name: 'Some files could not be added' });
  await expect(failure).toContainText('second.pdf');
  await expect(failure).toContainText('File could not be read.');
  await expect(page.locator('.fi')).toHaveCount(1);
  await expect(page.locator('.fi')).toHaveText(/first.pdf/);
  await failure.getByRole('button', { name: 'Retry failed files' }).click();
  await expect(page.locator('.fi')).toHaveCount(2);
  await page.getByRole('button', { name: 'Merge 2 files' }).click();
  expectPageMarkers(await savePdf(page, 'complete.pdf'), ['FIRST', 'SECOND', 'THIRD', 'FOURTH']);
});

test('partial Add more retains readable files, reports failures with reasons, and keeps added files on dismiss', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await page.goto('/tool/merge');
  await page.locator('.dz input').setInputFiles(await pdf('original.pdf', 'ORIGINAL'));
  const extra = [await pdf('bad.pdf', 'A'), await pdf('ok.pdf', 'B'), await pdf('last.pdf', 'C')];
  await failOnce(page, ['bad.pdf', 'last.pdf']);
  await page.locator('.dz.add input').setInputFiles(extra);
  const failure = page.getByRole('dialog', { name: 'Some files could not be added' });
  await expect(failure).toContainText('bad.pdf');
  await expect(failure).toContainText('last.pdf');
  await expect(failure).toContainText('File could not be read.');
  await expect(page.locator('.fi')).toHaveCount(2);
  await expect(page.locator('.fi').nth(0)).toHaveText(/original.pdf/);
  await expect(page.locator('.fi').nth(1)).toHaveText(/ok.pdf/);
  await expect(page.locator('.tool-result-actions')).toHaveCount(0);
  await failure.getByRole('button', { name: 'Keep added files' }).click();
  await expect(page.locator('.fi')).toHaveCount(2);
  await page.locator('.dz.add input').setInputFiles([extra[0], extra[2]]);
  await expect(page.locator('.fi')).toHaveCount(4);
  await page.getByRole('button', { name: 'Merge 4 files' }).click();
  expectPageMarkers(await savePdf(page, 'added.pdf'), ['ORIGINAL', 'B', 'A', 'C']);
});

test('Remove pages download excludes deleted content even in unreferenced objects', async ({ page }) => {
  await page.goto('/tool/remove-pages');
  const input = await pdf('plain.pdf', 'KEEP', 'OMITMARKER');
  const doc = await PDFDocument.load(input.buffer);
  const { context } = doc;
  for (const [i, pixels] of ['KEPTIMAGEDATA!!', 'REMOVEDIMAGE'].entries()) {
    const image = context.flateStream(new TextEncoder().encode(pixels), {
      Type: 'XObject', Subtype: 'Image', Width: pixels.length / 3, Height: 1,
      ColorSpace: 'DeviceRGB', BitsPerComponent: 8,
    });
    const leaf = doc.getPage(i).node;
    leaf.setXObject(PDFName.of('Picture'), context.register(image));
    leaf.addContentStream(context.register(context.flateStream('q 50 0 0 10 10 10 cm /Picture Do Q')));
  }
  input.buffer = Buffer.from(await doc.save());
  const original = test.info().outputPath('original.pdf');
  writeFileSync(original, input.buffer);
  await page.locator('.dz input').setInputFiles(input);
  await page.getByPlaceholder('e.g. 1-3, 5').fill('2');
  await page.getByRole('button', { name: 'Remove pages from file' }).click();
  await page.getByRole('button', { name: 'Confirm removal' }).click();
  const output = await savePdf(page, 'removed.pdf');
  expectPageMarkers(output, ['KEEP']);
  const objects = output.context.enumerateIndirectObjects().map(([, obj]) =>
    obj instanceof PDFRawStream ? new TextDecoder().decode(decodePDFRawStream(obj).decode()) : obj.toString(),
  ).join('\n').toUpperCase();
  expect(objects).toContain('KEPTIMAGEDATA!!');
  expect(objects).not.toContain('REMOVEDIMAGE');
  expect(objects).toContain(Buffer.from('KEEP').toString('hex').toUpperCase());
  expect(objects).not.toContain(Buffer.from('OMITMARKER').toString('hex').toUpperCase());
});

test('leaving Merge during a pending read suppresses its late failure and allows a fresh import', async ({ page }) => {
  await page.goto('/');
  await page.locator('a[href="/tool/merge"]').first().click();
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      if (this.name !== 'pending.pdf') return read.call(this);
      document.documentElement.dataset.pending = 'yes';
      return new Promise<ArrayBuffer>((_, reject) => {
        window.addEventListener('fail-read', () => reject(new DOMException('Late failure')), { once: true });
      });
    };
  });
  await page.locator('.dz input').setInputFiles([
    await pdf('first.pdf', 'ONE'), await pdf('pending.pdf', 'TWO'),
  ]);
  await expect(page.locator('html')).toHaveAttribute('data-pending', 'yes');
  await page.evaluate(() => history.back());
  await page.getByRole('button', { name: 'Cancel and leave' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.evaluate(() => window.dispatchEvent(new Event('fail-read')));
  await page.goForward();
  await expect(page.locator('.dz input')).toBeAttached();
  await expect(page.locator('[role="dialog"], .fi, .tool-result-actions')).toHaveCount(0);
  await page.locator('.dz input').setInputFiles(await pdf('fresh.pdf', 'FRESH'));
  await expect(page.locator('.fi')).toHaveText(/fresh.pdf/);
});

test('Merge keeps matching field names independent through a subsequent Reorder', async ({ page }) => {
  const files = [];
  for (const value of ['One', 'Two']) {
    const doc = await PDFDocument.create();
    const field = doc.getForm().createTextField('Project');
    field.setText(value);
    field.addToPage(doc.addPage(), { x: 100, y: 400, width: 150, height: 30 });
    files.push({ name: value + '.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
  }
  await page.goto('/tool/merge');
  await page.locator('.dz input').setInputFiles(files);
  await page.getByRole('button', { name: 'Merge 2 files' }).click();
  const merged = await savePdf(page, 'projects.pdf');
  expect(merged.getForm().getFields().map(field => field.getName())).toEqual(['Project', 'Project_2']);

  await page.goto('/tool/reorder');
  await page.locator('.dz input').setInputFiles(test.info().outputPath('projects.pdf'));
  await page.getByRole('button', { name: 'Reverse' }).click();
  await page.getByRole('button', { name: 'Reorder PDF' }).click();
  const reversed = await savePdf(page, 'reversed.pdf');
  for (const [i, name] of ['Project_2', 'Project'].entries()) {
    const field = reversed.getForm().getTextField(name);
    expect(field.getText()).toBe(['Two', 'One'][i]);
    expect(field.acroField.getWidgets()[0].P()).toBe(reversed.getPage(i).ref);
  }
});

test('Split reports unsupported XFA forms without offering an incomplete archive', async ({ page }) => {
  const doc = await PDFDocument.create();
  doc.addPage();
  doc.addPage();
  doc.catalog.set(PDFName.of('AcroForm'), doc.context.obj({
    Fields: [], XFA: doc.context.register(doc.context.stream('<data/>')),
  }));
  await page.goto('/tool/split');
  await page.locator('.dz input').setInputFiles({
    name: 'xfa.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()),
  });
  await page.getByRole('button', { name: 'Split into 2 files' }).click();
  await expect(page.getByRole('alert')).toContainText(/form.*XFA/);
  await expect(page.locator('.tool-result-actions')).toHaveCount(0);
});
