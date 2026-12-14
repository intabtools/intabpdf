import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { PDFBool, PDFDict, PDFDocument, PDFName, PDFNumber } from 'pdf-lib';
import { inspectImageOnlySource } from './image-only';

const name = PDFName.of;

async function formFixture() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  const form = doc.getForm();
  const text = form.createTextField('name');
  text.setText('Sample');
  text.addToPage(page, { x: 10, y: 20, width: 160, height: 30 });
  const box = form.createCheckBox('box');
  box.addToPage(page, { x: 200, y: 20, width: 25, height: 25 });
  box.check();
  form.updateFieldAppearances();
  return { doc, page, form: doc.catalog.lookup(name('AcroForm'), PDFDict) };
}

describe('image-only preflight', () => {
  it('accepts normal appearances without mutating the source', async () => {
    const { doc } = await formFixture();
    const bytes = await doc.save();
    const copy = bytes.slice();
    expect(await inspectImageOnlySource(bytes)).toMatchObject([{ widgets: 2 }]);
    expect(bytes).toEqual(copy);
  });

  it.each(['XFA', 'NeedAppearances', 'missing', 'stale', 'empty state'])(
    'rejects unreliable form data (%s)',
    async (issue) => {
      const { doc, page, form } = await formFixture();
      const widgets = page.node.Annots()!;
      if (issue === 'missing') widgets.lookup(0, PDFDict).delete(name('AP'));
      else if (issue === 'stale') widgets.lookup(1, PDFDict).set(name('AS'), name('Off'));
      else if (issue === 'empty state') widgets.lookup(1, PDFDict).delete(name('AS'));
      else form.set(name(issue), PDFBool.True);
      await expect(
        inspectImageOnlySource(await doc.save({ updateFieldAppearances: false }))
      ).rejects.toThrow(/form|XFA/);
    }
  );

  it.each(['rotation', 'crop', 'unit', 'inverted'])('rejects invalid %s', async (issue) => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([100, 200]);
    if (issue === 'rotation') page.node.set(name('Rotate'), PDFNumber.of(45));
    if (issue === 'unit') page.node.set(name('UserUnit'), PDFNumber.of(0));
    if (issue === 'crop') page.setCropBox(-5, 0, 100, 100);
    if (issue === 'inverted') page.setMediaBox(0, 0, -10, 20);
    await expect(inspectImageOnlySource(await doc.save())).rejects.toThrow(/geometry|box/);
  });

  it('rejects empty, malformed and encrypted PDFs', async () => {
    await expect(inspectImageOnlySource(new Uint8Array())).rejects.toThrow(/empty/);
    await expect(inspectImageOnlySource(new Uint8Array([4, 5]))).rejects.toThrow(/invalid/);
    const locked = new Uint8Array(
      execFileSync('qpdf', [
        '--object-streams=disable',
        '--encrypt',
        'user',
        'owner',
        '256',
        '--',
        'e2e/fixtures/sample.pdf',
        '-',
      ])
    );
    await expect(inspectImageOnlySource(locked)).rejects.toThrow(/encrypted/);
  });

  it('bounds source decodes even on small pages', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([50, 50]);
    doc.context.register(doc.context.stream('', { Subtype: 'Image', Width: 5001, Height: 5000 }));
    await expect(inspectImageOnlySource(await doc.save())).rejects.toThrow(/decode limit/);
  });
});
