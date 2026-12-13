import { describe, expect, it } from 'vitest';
import {
  decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream,
  PDFString, type PDFPage,
} from 'pdf-lib';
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
