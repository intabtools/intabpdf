import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream,
  PDFString, type PDFPage,
} from 'pdf-lib';
import { mergePdfs } from './merge';
import { removePdfPages } from './remove-pages';

const name = PDFName.of;

// Inspect every object after reloading, including objects outside the page tree.
function inspect(doc: PDFDocument) {
  const parts: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      parts.push(obj.dict.toString(), new TextDecoder().decode(decodePDFRawStream(obj).decode()));
    } else {
      parts.push(obj.toString());
    }
  }
  return parts.join('\n');
}

function imageRef({ context }: PDFDocument, pixels: string) {
  const image = context.flateStream(new TextEncoder().encode(pixels), {
    Type: 'XObject', Subtype: 'Image', Width: pixels.length / 3, Height: 1,
    ColorSpace: 'DeviceRGB', BitsPerComponent: 8,
  });
  return context.register(image);
}

function addImage(page: PDFPage, key: string, pixels: string) {
  const { context } = page.doc;
  page.node.setXObject(name(key), imageRef(page.doc, pixels));
  page.node.addContentStream(context.register(context.flateStream('q 30 0 0 10 20 20 cm /' + key + ' Do Q')));
}

describe('Remove pages output privacy', () => {
  it.each([false, true])('removes text and image bytes with shared resources (object streams %s)', async useObjectStreams => {
    const doc = await PDFDocument.create();
    const pages = [100, 200, 300, 400].map(width => doc.addPage([width, 500]));
    const resources = doc.context.register(doc.context.obj({}));
    for (const page of pages) page.node.set(PDFName.Resources, resources);
    pages[0].drawText('KEEP');
    // The same name in another resource category is not a use of the image.
    pages[0].node.addContentStream(doc.context.register(doc.context.flateStream('/Deleted BMC EMC % /Deleted Do\n')));
    pages[1].drawText('OMITMARKER');
    addImage(pages[1], 'Deleted', 'REMOVEDIMAGE');
    addImage(pages[2], 'Kept', 'RETAINEDDATA');
    pages[3].drawText('ALSOHIDDEN');
    doc.setSubject('OMITMARKER');
    doc.catalog.set(name('Metadata'), doc.context.register(doc.context.stream('SECRET-XMP')));
    const source = await doc.save({ useObjectStreams });
    const before = inspect(await PDFDocument.load(source));
    expect(before).toContain('REMOVEDIMAGE');
    expect(before).toContain('4F4D49544D41524B4552');
    const bytes = await removePdfPages(source, [3, 1, 1]);
    const output = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(output.getPages().map(p => p.getWidth())).toEqual([100, 300]);
    const after = inspect(output);
    expect(after).toContain('4B454550');
    expect(after).toContain('RETAINEDDATA');
    expect(after).not.toMatch(/REMOVEDIMAGE|4F4D49544D41524B4552|414C534F48494444454E|SECRET-XMP/i);
    expect(output.getSubject()).toBeUndefined();
  });

  it('preserves live fields and annotations and removes deleted widgets, values and links', async () => {
    const doc = await PDFDocument.create();
    const first = doc.addPage();
    const removed = doc.addPage();
    const last = doc.addPage();
    const { context } = doc;
    const form = doc.getForm();
    const kept = form.createTextField('group.kept');
    kept.setText('RETAINED');
    kept.addToPage(first);
    kept.addToPage(removed);
    const deleted = form.createTextField('group.deleted');
    deleted.setText('PRIVATEFIELD');
    deleted.addToPage(removed);
    for (const page of [last, removed]) {
      first.node.addAnnot(context.register(context.obj({
        Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 12, 12], P: first.ref,
        A: context.register(context.obj({ S: 'GoTo', D: [page.ref, 'Fit'] })),
      })));
    }
    removed.node.addAnnot(context.register(context.obj({
      Subtype: 'Text', Rect: [10, 10, 20, 20], Contents: PDFString.of('PRIVATEANNOTATION'),
    })));
    doc.catalog.set(name('OpenAction'), context.obj([removed.ref, 'Fit']));
    const output = await PDFDocument.load(await removePdfPages(await doc.save(), [1]));
    const fields = output.getForm().getFields();
    expect(fields.map(field => field.getName())).toEqual(['group.kept']);
    expect(fields[0].acroField.getWidgets()).toHaveLength(1);
    expect(output.getForm().getTextField('group.kept').getText()).toBe('RETAINED');
    const annots = output.getPage(0).node.Annots()!;
    expect(annots.size()).toBe(2);
    const link = annots.lookup(1, PDFDict).lookup(name('A'), PDFDict);
    expect(link.lookup(name('D'), PDFArray).get(0)).toBe(output.getPage(1).ref);
    expect(output.catalog.has(name('OpenAction'))).toBe(false);
    expect(output.context.lookup(removed.ref)).toBeUndefined();
    expect(inspect(output)).not.toMatch(/PRIVATEANNOTATION|505249564154454649454C44|0050005200490056004100540045/i);
  });

  it('retains valid bookmarks and named destinations without linking back to removed pages', async () => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const deleted = doc.addPage();
    const live = doc.addPage();
    const root = context.obj({ Type: 'Outlines', Count: 2 });
    const parent = context.register(root);
    doc.catalog.set(name('Outlines'), parent);
    const one = context.obj({ Parent: parent, Title: PDFString.of('DROPBOOKMARK'), Dest: [deleted.ref, 'Fit'] });
    const two = context.obj({ Parent: parent, Title: PDFString.of('LIVEBOOKMARK'), Dest: [live.ref, 'Fit'] });
    const a = context.register(one);
    const b = context.register(two);
    root.set(name('First'), a);
    root.set(name('Last'), b);
    one.set(name('Next'), b);
    two.set(name('Prev'), a);
    doc.catalog.set(name('Names'), context.obj({ Dests: { Names: [
      PDFString.of('dead'), [deleted.ref, 'Fit'], PDFString.of('live'), [live.ref, 'Fit'],
    ] } }));
    const output = await PDFDocument.load(await removePdfPages(await doc.save(), [0]));
    const outline = output.catalog.lookup(name('Outlines'), PDFDict);
    expect(outline.get(name('First'))).toBe(b);
    expect(outline.get(name('Last'))).toBe(b);
    expect(outline.lookup(name('Count'))?.toString()).toBe('1');
    expect(outline.lookup(name('First'), PDFDict).get(name('Prev'))).toBeUndefined();
    expect(inspect(output)).not.toMatch(/DROPBOOKMARK|\(dead\)/);
    expect(inspect(output)).toContain('LIVEBOOKMARK');
    expect(output.context.lookup(deleted.ref)).toBeUndefined();
  });

  it('drops unused inherited resources, removed tags and obsolete label ranges', async () => {
    const doc = await PDFDocument.create();
    const { context, catalog } = doc;
    const deleted = doc.addPage();
    const retained = doc.addPage();
    addImage(deleted, 'Hidden', 'REMOVEDIMAGE');
    deleted.node.Parent()!.set(PDFName.Resources, deleted.node.Resources()!);
    deleted.node.delete(PDFName.Resources);
    retained.drawText('KEEP');
    const tags = [deleted, retained].map((page, i) => {
      page.node.set(name('StructParents'), context.obj(i));
      return context.register(context.obj({
        Type: 'StructElem', S: 'P', Pg: page.ref, Alt: PDFString.of(i ? 'VISIBLETAG' : 'DELETEDTAG'),
      }));
    });
    catalog.set(name('StructTreeRoot'), context.obj({
      Type: 'StructTreeRoot', K: tags, ParentTree: { Nums: [0, [tags[0]], 1, [tags[1]]] },
    }));
    catalog.set(name('PageLabels'), context.obj({ Nums: [0, { S: 'D', St: 5 }] }));
    const output = await PDFDocument.load(await removePdfPages(await doc.save(), [0]));
    const contents = inspect(output);
    expect(contents).not.toMatch(/REMOVEDIMAGE|DELETEDTAG/);
    expect(contents).toContain('VISIBLETAG');
    const labels = output.catalog.lookup(name('PageLabels'), PDFDict).lookup(name('Nums'), PDFArray);
    expect(labels.lookup(1, PDFDict).lookup(name('St'))?.toString()).toBe('6');
  });

  it('rejects ambiguous indices and honors cancellation without changing the input', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.addPage();
    const source = await doc.save();
    const original = source.slice();
    await expect(removePdfPages(source, [0, 3])).rejects.toThrow(/Invalid page index/);
    const controller = new AbortController();
    const job = removePdfPages(source, [0], controller.signal);
    controller.abort();
    await expect(job).rejects.toMatchObject({ name: 'AbortError' });
    expect(source).toEqual(original);
    const retry = await removePdfPages(source, [0]);
    expect((await PDFDocument.load(retry)).getPageCount()).toBe(1);
  });
});

describe('shared resource safety', () => {
  it.each(['page', 'stamp'])('prunes images shared through distinct Form XObjects on a deleted %s', async kind => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const resources = context.register(context.obj({ XObject: {
      First: imageRef(doc, 'FIRSTIMAGE!!'),
      Private: imageRef(doc, 'REMOVEDIMAGE'),
      Last: imageRef(doc, 'FINALIMAGE!!'),
    } }));
    for (const picture of ['First', 'Private', 'Last']) {
      const page = doc.addPage();
      const form = context.register(context.flateStream('/' + picture + ' Do', {
        Type: 'XObject', Subtype: 'Form', Resources: resources, BBox: [0, 0, 1, 1],
      }));
      if (picture === 'Private' && kind === 'stamp') {
        page.node.addAnnot(context.register(context.obj({
          Type: 'Annot', Subtype: 'Stamp', Rect: [0, 0, 10, 10], AP: { N: form },
        })));
      } else {
        page.node.setXObject(name('Layer'), form);
        page.node.addContentStream(context.register(context.flateStream('/Layer Do')));
      }
    }
    const source = await doc.save();
    expect(inspect(await PDFDocument.load(source))).toContain('REMOVEDIMAGE');
    const contents = inspect(await PDFDocument.load(await removePdfPages(source, [1])));
    expect(contents).toContain('FIRSTIMAGE!!');
    expect(contents).toContain('FINALIMAGE!!');
    expect(contents).not.toContain('REMOVEDIMAGE');
  });

  it('keeps an image used only by a surviving stamp and discards the other image', async () => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const kept = doc.addPage();
    const removed = doc.addPage();
    const resources = context.register(context.obj({}));
    for (const page of [kept, removed]) page.node.set(PDFName.Resources, resources);
    addImage(removed, 'Private', 'REMOVEDIMAGE');
    addImage(removed, 'Stamp', 'RETAINEDDATA');
    const appearance = context.register(context.flateStream('/Stamp Do', {
      Type: 'XObject', Subtype: 'Form', Resources: resources, BBox: [0, 0, 1, 1],
    }));
    kept.node.addAnnot(context.register(context.obj({
      Type: 'Annot', Subtype: 'Stamp', Rect: [0, 0, 10, 10], AP: { N: appearance },
    })));
    const output = await PDFDocument.load(await removePdfPages(await doc.save(), [1]));
    expect(inspect(output)).toContain('RETAINEDDATA');
    expect(inspect(output)).not.toContain('REMOVEDIMAGE');
  });

  it('fails closed for independent XFA data or ambiguous binary inline images in shared resources', async () => {
    const doc = await PDFDocument.create();
    const { context } = doc;
    const kept = doc.addPage();
    const removed = doc.addPage();
    const resources = context.register(context.obj({}));
    for (const page of [kept, removed]) page.node.set(PDFName.Resources, resources);
    addImage(removed, 'Private', 'REMOVEDIMAGE');
    kept.node.addContentStream(context.register(context.stream('BI /W 1 /H 1 /BPC 8 /CS /RGB ID abc EI')));
    await expect(removePdfPages(await doc.save(), [1])).rejects.toThrow(/inline images/);
    doc.catalog.set(name('AcroForm'), context.obj({ XFA: context.register(context.stream('data')) }));
    await expect(removePdfPages(await doc.save(), [1])).rejects.toThrow(/XFA/);
  });
});

async function linkedPages() {
  const doc = await PDFDocument.create();
  const { context } = doc;
  const first = doc.addPage();
  const deleted = doc.addPage();
  const last = doc.addPage();
  deleted.drawText('PURGELINK', { x: 50, y: 300 });
  addImage(deleted, 'Blob', 'DROPLINKXXXX');
  const link = { Subtype: 'Link', Rect: [10, 10, 50, 50], Border: [0, 0, 0] };
  first.node.addAnnot(context.register(context.obj({ ...link, Dest: [deleted.ref, 'Fit'] })));
  first.node.addAnnot(context.register(context.obj({
    ...link, P: first.ref, A: context.register(context.obj({ S: 'GoTo', D: context.register(context.obj([last.ref, 'Fit'])) })),
  })));
  last.node.addAnnot(context.register(context.obj({ ...link, Dest: [first.ref, 'Fit'] })));
  return doc;
}

function checkPages(doc: PDFDocument) {
  const refs = doc.context.enumerateIndirectObjects()
    .filter(([, obj]) => obj instanceof PDFDict && obj.get(PDFName.Type) === PDFName.Page)
    .map(([ref]) => ref);
  expect(new Set(refs)).toEqual(new Set(doc.getPages().map(p => p.ref)));
}

describe('merged page identities', () => {
  it('keeps circular links local to each copy and drops all traces of both deleted targets', async () => {
    const source = await (await linkedPages()).save();
    const merged = await mergePdfs([source, source], { addPageNumbers: true });
    const before = await PDFDocument.load(merged);
    expect(inspect(before)).toMatch(/50555247454C494E4B/);
    expect(inspect(before)).toContain('DROPLINKXXXX');
    const output = await removePdfPages(merged, [1, 4]);
    const doc = await PDFDocument.load(output, { updateMetadata: false });
    expect(inspect(doc)).not.toMatch(/50555247454C494E4B|DROPLINKXXXX/);
    const dir = mkdtempSync(join(tmpdir(), 'intabpdf-links-'));
    try {
      const path = join(dir, 'removed.pdf');
      writeFileSync(path, output);
      execFileSync('qpdf', ['--check', path]);
      const decoded = execFileSync('qpdf', [
        '--preserve-unreferenced', '--object-streams=disable', '--stream-data=uncompress', path, '-',
      ]);
      expect(decoded.toString('latin1')).not.toMatch(/50555247454C494E4B|DROPLINKXXXX/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    checkPages(before);
    checkPages(doc);
    expect(doc.getPageCount()).toBe(4);
    for (const offset of [0, 2]) {
      const first = doc.getPage(offset), last = doc.getPage(offset + 1);
      const links = first.node.Annots()!;
      expect(links.size()).toBe(1);
      const link = links.lookup(0, PDFDict);
      expect(link.get(name('P'))).toBe(first.ref);
      expect(link.lookup(name('A'), PDFDict).lookup(name('D'), PDFArray).get(0)).toBe(last.ref);
      expect(last.node.Annots()!.lookup(0, PDFDict).lookup(name('Dest'), PDFArray).get(0)).toBe(first.ref);
    }
  });

  it('cleans out-of-tree targets in older copyPages output while keeping a valid link', async () => {
    const old = await PDFDocument.create();
    for (const page of await old.copyPages(await linkedPages(), [0, 1, 2])) old.addPage(page);
    old.getPage(0).node.addAnnot(old.context.register(old.context.obj({
      Subtype: 'Link', Rect: [5, 5, 15, 15], Dest: [old.getPage(2).ref, 'Fit'],
    })));
    old.context.register(old.context.stream('UNREACHABLE'));
    const bytes = await removePdfPages(await old.save(), [1]);
    const result = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(inspect(result)).not.toMatch(/50555247454C494E4B|DROPLINKXXXX|UNREACHABLE/);
    checkPages(result);
    const links = result.getPage(0).node.Annots()!;
    expect(links.size()).toBe(1);
    expect(links.lookup(0, PDFDict).lookup(name('Dest'), PDFArray).get(0)).toBe(result.getPage(1).ref);
  });

  it('resolves identical named destinations within their own input before merging', async () => {
    const doc = await linkedPages();
    const target = PDFString.of('start');
    doc.catalog.set(name('Names'), doc.context.obj({ Dests: { Kids: [
      { Names: [target, { D: [doc.getPage(0).ref, 'Fit'] }] },
    ] } }));
    doc.getPage(2).node.Annots()!.lookup(0, PDFDict).set(name('Dest'), target);
    doc.catalog.set(name('Dests'), doc.context.obj({ end: [doc.getPage(2).ref, 'Fit'] }));
    const root = doc.context.obj({ Type: 'Outlines' });
    const parent = doc.context.register(root);
    doc.catalog.set(name('Outlines'), parent);
    const item = doc.context.register(doc.context.obj({
      Parent: parent, Title: PDFString.of('Last'), A: doc.context.register(doc.context.obj({ S: 'GoTo', D: 'end' })),
    }));
    root.set(name('First'), item);
    root.set(name('Last'), item);
    const input = await doc.save();
    const merged = await mergePdfs([input, input]);
    const result = await PDFDocument.load(merged);
    const outlines = result.catalog.lookup(name('Outlines'), PDFDict);
    for (const [i, key] of ['First', 'Last'].entries()) {
      expect(outlines.lookup(name(key), PDFDict).lookup(name('Dest'), PDFArray).get(0)).toBe(result.getPage(3 * i + 2).ref);
    }
    for (const i of [0, 3]) {
      const link = result.getPage(i + 2).node.Annots()!.lookup(0, PDFDict);
      expect(link.lookup(name('Dest'), PDFArray).get(0)).toBe(result.getPage(i).ref);
    }
  });
});

it.each([false, true])('preserves shared pattern tiles and prunes private images (nested forms %s)', async nested => {
  const doc = await PDFDocument.create();
  const { context } = doc;
  const objects = context.register(context.obj({
    Tile: imageRef(doc, 'RETAINEDDATA'), Private: imageRef(doc, 'REMOVEDIMAGE'),
  }));
  const images = context.register(context.obj({ XObject: objects }));
  const form = context.register(context.flateStream('/Tile Do', {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1], Resources: images,
  }));
  const pattern = context.register(context.flateStream('q 16 0 0 16 0 0 cm /Tile Do Q', {
    Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1,
    BBox: [0, 0, 16, 16], XStep: 16, YStep: 16,
    Resources: nested ? { XObject: { Tile: form } } : images,
  }));
  const resources = context.register(context.obj({ XObject: objects, Pattern: { Grid: pattern } }));
  for (const i of [0, 1, 2]) {
    const page = doc.addPage([120, 120]);
    page.node.set(PDFName.Resources, i === 1 ? images : resources);
    const paint = i === 1 ? '/Private Do /Tile Do' : '/Pattern cs /Grid scn 10 10 96 96 re f';
    page.node.set(PDFName.Contents, context.register(context.flateStream(paint)));
  }
  const input = await doc.save();
  const output = await removePdfPages(input, [1]);
  const contents = inspect(await PDFDocument.load(output));
  expect(contents).toContain('RETAINEDDATA');
  expect(contents).not.toContain('REMOVEDIMAGE');
  function pixels(bytes: Uint8Array, page: string) {
    return execFileSync('pdftoppm', ['-singlefile', '-r', '72', '-f', page, '-'], { input: bytes });
  }
  expect(pixels(output, '1').equals(pixels(input, '1'))).toBe(true);
  expect(pixels(output, '2').equals(pixels(input, '3'))).toBe(true);
});
