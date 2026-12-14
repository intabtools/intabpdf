import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { degrees, PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { mergePdfs } from './merge';
import { removePdfPages } from './remove-pages';
import { reorderPdfPages } from './reorder';
import { splitPdfPages } from './split';

const key = PDFName.of;

async function fixture(value = 'First') {
  const doc = await PDFDocument.create();
  const pages = [1, 2, 3].map(i => {
    const page = doc.addPage([500, 640]);
    page.drawText('Source' + i, { x: 80, y: 540 });
    return page;
  });
  pages[1].setCropBox(20, 30, 440, 570);
  pages[1].setRotation(degrees(90));
  const form = doc.getForm();
  const text = form.createTextField('client.name');
  text.setText(value);
  for (const page of pages.slice(0, 2)) text.addToPage(page, { x: 55, y: 420, width: 170, height: 32 });
  const check = form.createCheckBox('client.accept');
  check.addToPage(pages[0], { x: 55, y: 350, width: 20, height: 20 });
  check.check();
  const radio = form.createRadioGroup('plan');
  radio.addOptionToPage('A', pages[0], { x: 55, y: 280, width: 20, height: 20 });
  radio.addOptionToPage('B', pages[0], { x: 115, y: 280, width: 20, height: 20 });
  radio.select('B');
  const choice = form.createDropdown('city');
  choice.addOptions(['Lima', 'Paris']);
  choice.select('Paris');
  choice.addToPage(pages[0], { x: 55, y: 200, width: 140, height: 30 });
  const other = form.createTextField('client.private');
  other.setText('Confidential');
  other.addToPage(pages[1], { x: 55, y: 300, width: 170, height: 32 });
  return doc.save();
}

function render(pdf: Uint8Array, page: number) {
  return execFileSync('pdftoppm', ['-cropbox', '-gray', '-r', '72', '-f', String(page), '-singlefile', '-'],
    { input: pdf, timeout: 5000 });
}

function checkObjects(bytes: Uint8Array) {
  const dir = mkdtempSync(join(tmpdir(), 'intabpdf-forms-'));
  try {
    const file = join(dir, 'output.pdf');
    writeFileSync(file, bytes);
    execFileSync('qpdf', ['--check', file], { timeout: 5000 });
    return execFileSync('qpdf', ['--preserve-unreferenced', '--object-streams=disable', file, '-'],
      { encoding: 'latin1', timeout: 5000 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function inspect(pdf: Uint8Array, names: string[]) {
  const doc = await PDFDocument.load(pdf, { throwOnInvalidObject: true });
  const fields = doc.getForm().getFields();
  expect(fields.map(f => f.getName()).sort()).toEqual([...names].sort());
  const widgets = fields.flatMap(f => f.acroField.getWidgets());
  const pages = doc.getPages();
  expect(widgets.length).toBe(pages.reduce((n, p) => n + (p.node.Annots()?.size() ?? 0), 0));
  for (const widget of widgets) {
    const owner = pages.find(p => p.ref === widget.P());
    expect(owner?.node.Annots()?.asArray().some(ref => doc.context.lookup(ref) === widget.dict)).toBe(true);
    expect(widget.getAppearances()?.normal).toBeDefined();
  }
  return doc.getForm();
}

const first = ['client.name', 'client.accept', 'plan', 'city'];
const all = [...first, 'client.private'];

describe('interactive page copies', () => {
  it('reorders the original widgets, appearances and editable values with their pages', async () => {
    const input = await fixture();
    const output = await reorderPdfPages(input, [1, 2, 0]);
    const form = await inspect(output, all);
    expect(form.getTextField('client.name').getText()).toBe('First');
    expect(form.getCheckBox('client.accept').isChecked()).toBe(true);
    expect(form.getRadioGroup('plan').getSelected()).toBe('B');
    expect(form.getDropdown('city').getSelected()).toEqual(['Paris']);
    for (const [i, page] of [2, 3, 1].entries()) expect(render(output, i + 1).equals(render(input, page))).toBe(true);
  });

  it('merges colliding hierarchies independently and permits edits after reopening', async () => {
    const a = await fixture(), b = await fixture('Second');
    const output = await mergePdfs([a, b]);
    const names = [...all, 'client_2.name', 'client_2.accept', 'client_2.private', 'plan_2', 'city_2'];
    const form = await inspect(output, names);
    expect(form.getTextField('client_2.name').getText()).toBe('Second');
    expect(render(output, 4).equals(render(b, 1))).toBe(true);
    form.getTextField('client_2.name').setText('Edited');
    form.getCheckBox('client_2.accept').uncheck();
    form.getRadioGroup('plan_2').select('A');
    form.getDropdown('city_2').select('Lima');
    const edited = await inspect(await form.doc.save(), names);
    for (const suffix of ['', '_2']) {
      expect(edited.getTextField('client' + suffix + '.name').getText()).toBe(suffix ? 'Edited' : 'First');
      expect(edited.getCheckBox('client' + suffix + '.accept').isChecked()).toBe(!suffix);
      expect(edited.getRadioGroup('plan' + suffix).getSelected()).toBe(suffix ? 'A' : 'B');
      expect(edited.getDropdown('city' + suffix).getSelected()).toEqual([suffix ? 'Lima' : 'Paris']);
    }
  });

  it('splits shared text widgets and excludes omitted siblings from serialized objects', async () => {
    const input = await fixture();
    const { outputs } = await splitPdfPages(input, [1, 2, 3].map(start => ({ start, end: start })));
    for (const [i, names] of [first, ['client.name', 'client.private'], []].entries()) {
      const { bytes } = outputs[i];
      const form = await inspect(bytes, names);
      if (i < 2) expect(form.getTextField('client.name').acroField.getWidgets()).toHaveLength(1);
      expect(render(bytes, 1).equals(render(input, i + 1))).toBe(true);
      const objects = checkObjects(bytes);
      expect(objects.match(/\/Type \/Page\b/g)).toHaveLength(1);
      if (i !== 1) expect(objects).not.toMatch(/Confidential|436f6e666964656e7469616c|0043006f006e0066006900640065006e007400690061006c/i);
    }
  });

  it('retains live fields through numbered Merge, Reorder, Remove and Split', async () => {
    const input = await fixture();
    const merged = await mergePdfs([input, input], { addPageNumbers: true });
    const reordered = await reorderPdfPages(merged, [3, 4, 5, 2, 1, 0]);
    const removed = await removePdfPages(reordered, [1, 4]);
    await inspect(removed, [...first, 'client_2.name', 'client_2.accept', 'plan_2', 'city_2']);
    const { outputs } = await splitPdfPages(removed, [{ start: 4, end: 4 }]);
    await inspect(outputs[0].bytes, first);
    expect(render(outputs[0].bytes, 1).equals(render(merged, 1))).toBe(true);
  });

  it('does not recover omitted form pages through links from a split range', async () => {
    const doc = await PDFDocument.load(await fixture());
    const [kept, omitted] = doc.getPages();
    kept.node.addAnnot(doc.context.register(doc.context.obj({
      Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 20, 20], Dest: [omitted.ref, 'Fit'],
    })));
    const { outputs } = await splitPdfPages(await doc.save(), [{ start: 1, end: 1 }]);
    await inspect(outputs[0].bytes, first);
    const objects = checkObjects(outputs[0].bytes);
    expect(objects.match(/\/Type \/Page\b/g)).toHaveLength(1);
    expect(objects).not.toMatch(/\/Link\b|0043006f006e0066006900640065006e007400690061006c/i);
  });

  it('avoids reserved names and rejects incompatible default font bindings', async () => {
    const create = async (font: string, names: string[]) => {
      const doc = await PDFDocument.create();
      const page = doc.addPage();
      for (const name of names) doc.getForm().createTextField(name).addToPage(page);
      const form = doc.catalog.lookup(key('AcroForm'), PDFDict);
      form.set(key('DR'), doc.context.obj({ Font: { F1: { Type: 'Font', Subtype: 'Type1', BaseFont: font } } }));
      return doc.save();
    };
    const a = await create('Helvetica', ['Project']);
    const b = await create('Helvetica', ['Project', 'Project_2']);
    await inspect(await mergePdfs([a, b]), ['Project', 'Project_3', 'Project_2']);
    await expect(mergePdfs([a, await create('Courier', ['Other'])])).rejects.toThrow(/File 2.*conflicting form resources/);
  });

  it('keeps radio group exports together while allowing repeated checkboxes to be separated', async () => {
    const doc = await PDFDocument.create();
    const [a, b, c] = [doc.addPage(), doc.addPage(), doc.addPage()];
    const radio = doc.getForm().createRadioGroup('plan');
    radio.addOptionToPage('A', a);
    radio.addOptionToPage('B', b);
    radio.select('B');
    const check = doc.getForm().createCheckBox('repeated');
    check.addToPage(b);
    check.addToPage(c);
    check.check();
    const input = await doc.save();
    await expect(removePdfPages(input, [1])).rejects.toThrow(/button group/);
    await expect(splitPdfPages(input, [{ start: 3, end: 3 }, { start: 2, end: 2 }])).rejects.toThrow(/button group/);
    await expect(removePdfPages(input, [0])).rejects.toThrow(/button group/);
    await expect(splitPdfPages(input, [{ start: 1, end: 1 }])).rejects.toThrow(/button group/);
    const { outputs } = await splitPdfPages(input, [{ start: 1, end: 2 }, { start: 3, end: 3 }]);
    const form = await inspect(outputs[0].bytes, ['plan', 'repeated']);
    expect(form.getRadioGroup('plan').getSelected()).toBe('B');
    expect((await inspect(outputs[1].bytes, ['repeated'])).getCheckBox('repeated').isChecked()).toBe(true);
    await inspect(await removePdfPages(input, [0, 1]), ['repeated']);
  });

  it.each(['XFA', 'Sig', 'unknown', 'orphan', 'action'])('reports unsupported %s forms before output', async kind => {
    const doc = await PDFDocument.load(await fixture());
    const form = doc.catalog.lookup(key('AcroForm'), PDFDict);
    const field = form.lookup(key('Fields'), PDFArray).lookup(1, PDFDict);
    if (kind === 'XFA') form.set(key('XFA'), doc.context.register(doc.context.stream('data')));
    if (kind === 'Sig' || kind === 'unknown') field.set(key('FT'), key(kind));
    if (kind === 'orphan') doc.catalog.delete(key('AcroForm'));
    if (kind === 'action') field.set(key('AA'), doc.context.obj({}));
    const source = await doc.save();
    await expect(mergePdfs([source])).rejects.toThrow(/form/i);
    await expect(reorderPdfPages(source, [1, 0, 2])).rejects.toThrow(/form/i);
    await expect(removePdfPages(source, [1])).rejects.toThrow(/form/i);
    await expect(splitPdfPages(source, [{ start: 1, end: 1 }])).rejects.toThrow(/form/i);
  });

  it('rejects ambiguous page assignments and duplicate names within a form', async () => {
    const doc = await PDFDocument.load(await fixture());
    const extra = doc.getForm().createTextField('extra');
    extra.setText('Unplaced');
    const input = await doc.save();
    await expect(removePdfPages(input, [1])).rejects.toThrow(/without widgets/);
    await expect(splitPdfPages(input, [{ start: 1, end: 1 }])).rejects.toThrow(/without widgets/);
    extra.addToPage(doc.getPage(1));
    extra.acroField.setPartialName('city');
    const duplicate = await doc.save();
    await expect(mergePdfs([duplicate])).rejects.toThrow(/duplicate/);
    await expect(removePdfPages(duplicate, [1])).rejects.toThrow(/duplicate/);
  });

  it('keeps a combined field/widget with inherited default appearance and no page pointer', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    const ref = doc.context.register(doc.context.obj({
      Subtype: 'Widget', FT: 'Tx', T: PDFString.of('Combined'), V: PDFString.of('Value'), Rect: [1, 2, 90, 18],
    }));
    page.node.addAnnot(ref);
    doc.catalog.set(key('AcroForm'), doc.context.obj({
      Fields: [ref], NeedAppearances: true, DA: PDFString.of('/Helv 10 Tf 0 g'),
      DR: { Font: { Helv: { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' } } },
    }));
    const source = await doc.save();
    const output = await PDFDocument.load(await mergePdfs([source, source]));
    const form = output.catalog.lookup(key('AcroForm'), PDFDict);
    expect(form.lookup(key('DR'), PDFDict).lookup(key('Font'), PDFDict).has(key('Helv'))).toBe(true);
    expect(form.get(key('NeedAppearances'))?.toString()).toBe('true');
    const second = output.getForm().getTextField('Combined_2');
    expect(second.getText()).toBe('Value');
    expect(second.acroField.getWidgets()[0].P()).toBe(output.getPage(1).ref);
  });
});
