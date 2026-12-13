import { expect, test, type Page } from '@playwright/test';
import { encryptPDF } from '@pdfsmaller/pdf-encrypt';
import { PDFDocument, PDFName, PDFDict, PDFRawStream } from 'pdf-lib';
import { readFile } from 'node:fs/promises';

async function fixture(name: string, width: number, password?: string, restricted = false) {
  const doc = await PDFDocument.create();
  for (const offset of [0, 1]) {
    doc.addPage([width + offset, 600]).drawText(`Page${width + offset}`, { x: 50, y: 510 });
  }
  const plain = await doc.save({ useObjectStreams: false });
  const bytes = password ? await encryptPDF(plain, password, {
    algorithm: width === 400 ? 'RC4' : 'AES-256', allowModifying: !restricted,
  }) : plain;
  return { name, mimeType: 'application/pdf', buffer: Buffer.from(bytes) };
}

async function unlock(page: Page, name: string, password: string) {
  const form = page.locator('form').filter({ hasText: name });
  await form.locator('input').fill(password);
  await form.getByRole('button', { name: 'Unlock for editing' }).click();
}

async function download(page: Page, file: string) {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: file.endsWith('.zip') ? 'Save ZIP' : 'Save PDF' }).click();
  const path = test.info().outputPath(file);
  await (await pending).saveAs(path);
  return readFile(path);
}

async function inspect(bytes: Buffer, widths: number[]) {
  const doc = await PDFDocument.load(bytes, { throwOnInvalidObject: true });
  expect(doc.isEncrypted).toBe(false);
  expect(doc.getPages().map(p => p.getWidth())).toEqual(widths);
  return doc;
}

test('Merge requires each password and retains order across retries and reordering', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await page.goto('/tool/merge');
  await page.locator('.dz input').setInputFiles([
    await fixture('first.pdf', 400, 'first-pass'),
    await fixture('plain.pdf', 450),
    await fixture('last.pdf', 500, 'last-pass'),
  ]);
  const run = page.getByRole('button', { name: 'Merge 3 files' });
  await expect(page.getByText('Output will be unencrypted')).toBeVisible();
  await expect(page.locator('input[type=password]')).toHaveCount(2);
  await expect(run).toBeDisabled();
  await unlock(page, 'last.pdf', 'wrong');
  await expect(page.getByRole('alert')).toContainText('Incorrect password');
  await expect(page.locator('.tool-result-actions')).toHaveCount(0);
  await unlock(page, 'first.pdf', 'first-pass');
  await expect(page.getByText(/first.pdf unlocked for editing/)).toBeVisible();
  await expect(run).toBeDisabled();
  await page.getByRole('button', { name: 'Move last.pdf up' }).click();
  await unlock(page, 'last.pdf', 'last-pass');
  await run.click();
  await inspect(await download(page, 'merged.pdf'), [400, 401, 500, 501, 450, 451]);
});

test('Sign cannot bypass a failed unlock and stamps the correct page', async ({ page }) => {
  await page.goto('/tool/sign');
  await page.locator('.dz input').setInputFiles(await fixture('protected.pdf', 500, 'sign-pass'));
  await page.getByRole('tab', { name: 'Type' }).click();
  const run = page.getByRole('button', { name: 'Sign PDF' });
  await unlock(page, 'protected.pdf', 'wrong');
  await expect(page.getByRole('alert')).toContainText('Incorrect password');
  await expect(run).toBeDisabled();
  await unlock(page, 'protected.pdf', 'sign-pass');
  await run.click();
  const doc = await inspect(await download(page, 'signed.pdf'), [500, 501]);
  const images = doc.getPages().map(p => {
    const objects = p.node.Resources()?.lookupMaybe(PDFName.XObject, PDFDict);
    return objects?.values().filter(ref => {
      const stream = doc.context.lookup(ref);
      return stream instanceof PDFRawStream && stream.dict.get(PDFName.of('Subtype')) === PDFName.of('Image');
    }).length ?? 0;
  });
  expect(images).toEqual([0, 1]);
});

test('Batch Rotate with a locked first and last file exports every document in order', async ({ page }) => {
  await page.goto('/tool/rotate');
  await page.locator('.dz input').setInputFiles([
    await fixture('one.pdf', 500, 'a'), await fixture('two.pdf', 450), await fixture('three.pdf', 400, 'b'),
  ]);
  const run = page.getByRole('button', { name: /Rotate all pages/ });
  await unlock(page, 'one.pdf', 'a');
  await unlock(page, 'three.pdf', 'wrong');
  await expect(page.getByRole('alert')).toContainText('Incorrect password');
  await expect(run).toBeDisabled();
  await expect(page.locator('.tool-result-actions')).toHaveCount(0);
  await unlock(page, 'three.pdf', 'b');
  await run.click();
  const zip = await download(page, 'rotated.zip');
  let offset = 0;
  for (const [name, width] of [['one', 500], ['two', 450], ['three', 400]] as const) {
    expect(zip.readUInt32LE(offset)).toBe(0x04034b50);
    const end = offset + 30 + zip.readUInt16LE(offset + 26);
    expect(zip.toString('utf8', offset + 30, end)).toBe(`rotated-${name}.pdf`);
    const start = end + zip.readUInt16LE(offset + 28);
    offset = start + zip.readUInt32LE(offset + 18);
    const doc = await inspect(zip.subarray(start, offset), [width, width + 1]);
    expect(doc.getPages().map(p => p.getRotation().angle)).toEqual([90, 90]);
  }
  expect(zip.readUInt32LE(offset)).toBe(0x02014b50);
});

test('individual failures block output, and removal releases the unlocked copy', async ({ page }) => {
  await page.goto('/tool/merge');
  const file = await fixture('reuse.pdf', 500, 'secret');
  await page.locator('.dz input').setInputFiles([
    file, await fixture('restricted.pdf', 410, 'limited', true),
    { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('invalid') },
  ]);
  await expect(page.getByRole('alert').filter({ hasText: 'restricted.pdf' })).toContainText('restricted permissions');
  await expect(page.getByRole('alert').filter({ hasText: 'broken.pdf' })).toContainText('Cannot read');
  await unlock(page, 'reuse.pdf', 'secret');
  await expect(page.getByText(/reuse.pdf unlocked for editing/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Merge 3 files' })).toBeDisabled();
  await page.getByRole('button', { name: 'Remove reuse.pdf' }).click();
  await page.locator('.dz.add input').setInputFiles(file);
  await expect(page.locator('input[type=password]')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Merge 3 files' })).toBeDisabled();
});

test('cancelling an unlock prevents output and permits a clean retry', async ({ page }) => {
  await page.goto('/tool/rotate');
  await page.locator('.dz input').setInputFiles(await fixture('cancel.pdf', 500, 'test'));
  await expect(page.getByRole('button', { name: 'Unlock for editing' })).toBeDisabled();
  await page.evaluate(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message) {
      Worker.prototype.postMessage = post;
      if (message.operation !== 'unlock') throw new Error('Unexpected worker job');
      // Hold the first request open until its worker is terminated.
      document.documentElement.dataset.unlock = 'pending';
    };
  });
  await unlock(page, 'cancel.pdf', 'test');
  await expect(page.locator('html')).toHaveAttribute('data-unlock', 'pending');
  await page.getByRole('button', { name: 'Cancel unlocking' }).click();
  await expect(page.locator('input[type=password]')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Rotate all pages' })).toBeDisabled();
  await expect(page.locator('.tool-result-actions')).toHaveCount(0);
  await unlock(page, 'cancel.pdf', 'test');
  await page.getByRole('button', { name: 'Rotate all pages' }).click();
  const output = await inspect(await download(page, 'single.pdf'), [500, 501]);
  expect(output.getPages().map(p => p.getRotation().angle)).toEqual([90, 90]);
});
