import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { degrees, PDFArray, PDFDict, PDFDocument, PDFName, PDFStream, PDFString } from 'pdf-lib';
import { expect, it } from 'vitest';
import { openEditor, saveEditor } from '../editor/document';
import { createTextBox } from '../editor/scene';
import { unlockForEditing } from '../editablePdf';
import { composePdf } from './export';
import type { CompositionPlan, Sheet } from './plan';

const n = PDFName.of;
const box = { left: 5, bottom: 10, right: 295, top: 590 };
const original: Sheet = { id: 'original', kind: 'original', page: 0 };
const crop: Sheet = { id: 'crop', kind: 'crop', region: 'a' };
const blank: Sheet = { id: 'blank', kind: 'blank', width: 300, height: 600 };
const placement = { region: 'a', x: 0, y: 0, scale: 1, rotation: 0 as const };
const composed: Sheet = { id: 'placed', kind: 'composed', width: 300, height: 600, placements: [placement] };
function run(
  bytes: Uint8Array,
  sheets: Sheet[],
  regions: CompositionPlan['regions'] = [{ id: 'a', page: 0, box }],
) {
  return composePdf({ id: 'test', bytes }, { sourceId: 'test', regions, sheets });
}
async function fixture() {
  const doc = await PDFDocument.create();
  doc.addPage([300, 600]).drawText('Kept text', { x: 40, y: 450 });
  return doc;
}

it('preserves retained forms, appearance streams, links, outlines, destinations and metadata', async () => {
  const doc = await fixture();
  const page = doc.getPage(0);
  const other = doc.addPage([300, 600]);
  other.drawText('Second', { x: 40, y: 350 });
  const field = doc.getForm().createTextField('answer');
  field.setText('42');
  field.addToPage(page, { x: 30, y: 100, width: 100, height: 25 });
  const c = doc.context;
  const dest = c.register(c.obj([page.ref, 'Fit']));
  const link = c.register(
    c.obj({ Type: 'Annot', Subtype: 'Link', Rect: [40, 450, 160, 480], Dest: dest, P: page.ref }),
  );
  page.node.addAnnot(link);
  const outlines = c.obj({ Type: 'Outlines', Count: 1 });
  const root = c.register(outlines);
  const first = c.register(c.obj({ Title: PDFString.of('Notes'), Parent: root, Dest: dest }));
  outlines.set(n('First'), first);
  outlines.set(n('Last'), first);
  doc.catalog.set(n('Outlines'), root);
  doc.catalog.set(n('Dests'), c.obj({ Start: dest }));
  const metadata = c.register(
    c.stream('<x:xmpmeta xmlns:x="adobe:ns:meta/"/>', { Type: 'Metadata', Subtype: 'XML' }),
  );
  doc.catalog.set(n('Metadata'), metadata);
  doc.setAuthor('Synthetic');
  const bytes = await doc.save();
  const regions = [
    { id: 'a', page: 0, box },
    { id: 'b', page: 1, box },
  ];
  const output = await run(
    bytes,
    [{ ...composed, placements: [{ ...placement, region: 'b' }] }, original],
    regions,
  );
  const reopened = await PDFDocument.load(output, { updateMetadata: false });
  expect(reopened.getPage(1).ref).toBe(page.ref);
  expect(reopened.getAuthor()).toBe('Synthetic');
  expect(reopened.catalog.get(n('Metadata'))).toBe(metadata);
  expect(reopened.context.lookup(metadata, PDFStream).getContents()).toEqual(
    c.lookup(metadata, PDFStream).getContents(),
  );
  expect(reopened.catalog.lookup(n('Outlines'), PDFDict).get(n('First'))).toBe(first);
  expect(reopened.catalog.lookup(n('Dests'), PDFDict).get(n('Start'))).toBe(dest);
  expect(reopened.context.lookup(first, PDFDict).get(n('Dest'))).toBe(dest);
  expect(reopened.context.lookup(link, PDFDict).get(n('Dest'))).toBe(dest);
  expect(reopened.context.lookup(dest, PDFArray).get(0)).toBe(page.ref);
  expect(reopened.getForm().getTextField('answer').getText()).toBe('42');
  const render = (input: Uint8Array, i: string) =>
    execFileSync('pdftoppm', ['-f', i, '-singlefile', '-gray', '-r', '72', '-'], { input });
  expect(render(output, '2').equals(render(bytes, '1'))).toBe(true);
  const cropped = await run(bytes, [crop, { ...original, id: 'other', page: 1 }]);
  expect((await PDFDocument.load(cropped)).getForm().getTextField('answer').getText()).toBe('42');
  await expect(run(bytes, [composed])).rejects.toThrow(/annotations/);
  await expect(run(bytes, [crop], [{ id: 'a', page: 0, box: { ...box, bottom: 200 } }])).rejects.toThrow(
    /hide an annotation/,
  );
});

it('refuses to strand a destination or silently drop page metadata', async () => {
  const doc = await fixture();
  doc.catalog.set(n('OpenAction'), doc.context.obj([doc.getPage(0).ref, 'Fit']));
  await expect(run(await doc.save(), [composed])).rejects.toThrow(/destination/);
  doc.catalog.delete(n('OpenAction'));
  doc.getPage(0).node.set(n('Metadata'), doc.context.register(doc.context.stream('source metadata')));
  await expect(run(await doc.save(), [composed])).rejects.toThrow(/page-level metadata/);
});

it('preserves editable ownership on an untouched page and refuses to transform that scene', async () => {
  const src = await fixture();
  const obj = createTextBox('b'.repeat(32), 40, 60, 'Editable');
  const editable = await saveEditor({
    buffer: await src.save(),
    plain: false,
    scene: { id: 'a'.repeat(32), pages: [{ page: 0, groups: [], objects: [obj] }] },
  });
  const result = await openEditor(await run(editable, [blank, original]));
  expect(result.scene?.pages.find((p) => p.page === 1)?.objects[0]).toMatchObject({
    id: obj.id,
    text: 'Editable',
  });
  for (const s of [crop, composed]) await expect(run(editable, [s])).rejects.toThrow(/editable/);
});

it('keeps group transparency for direct cropping and embedding, while blocking unsupported groups and print box conflicts', async () => {
  const doc = await fixture();
  const page = doc.getPage(0);
  page.node.set(n('Group'), doc.context.obj({ S: 'Transparency', CS: 'DeviceRGB' }));
  const bytes = await doc.save();
  const direct = await PDFDocument.load(await run(bytes, [crop]));
  expect(direct.getPage(0).node.has(n('Group'))).toBe(true);
  const embedded = await PDFDocument.load(await run(bytes, [composed]));
  const xobjs = embedded.getPage(0).node.Resources()!.lookup(n('XObject'), PDFDict);
  const grp = xobjs.lookup(xobjs.keys()[0], PDFStream).dict.lookup(n('Group'), PDFDict);
  expect(grp.lookup(n('S'))).toBe(n('Transparency'));
  page.node.set(n('Group'), doc.context.obj({ S: 'Luminosity' }));
  await expect(run(await doc.save(), [composed])).rejects.toThrow(/transparency/);
  page.node.set(n('Group'), doc.context.obj({ S: 'Transparency', CS: 'DeviceRGB' }));
  page.setTrimBox(0, 0, 300, 600);
  await expect(run(await doc.save(), [crop])).rejects.toThrow(/print boxes/);
});

it('preserves signed input byte-for-byte for a no-op and refuses mutations', async () => {
  const doc = await fixture();
  doc.catalog.set(
    n('AcroForm'),
    doc.context.obj({
      Fields: [
        doc.context.register(doc.context.obj({ FT: 'Sig', V: { Type: 'Sig', ByteRange: [0, 50, 100, 20] } })),
      ],
    }),
  );
  const bytes = await doc.save();
  expect(await run(bytes, [original])).toEqual(bytes);
  await expect(run(bytes, [crop])).rejects.toThrow(/signature/);
});

it('requires explicit unlock, rejects restricted assembly and supports retry after a failed import', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'compose-access-'));
  try {
    const file = join(dir, 'fixture.pdf');
    writeFileSync(file, await (await fixture()).save());
    const locked = (args: string[]) =>
      new Uint8Array(
        execFileSync('qpdf', [
          '--object-streams=disable',
          '--encrypt',
          'user',
          'owner',
          '256',
          ...args,
          '--',
          file,
          '-',
        ]),
      );
    const restricted = locked(['--assemble=n']);
    await expect(run(restricted, [crop])).rejects.toThrow(/restricted permissions/);
    const bytes = locked([]);
    const copy = bytes.slice();
    await expect(run(bytes, [crop])).rejects.toThrow(/Password required/);
    expect(bytes).toEqual(copy);
    const unlocked = await unlockForEditing(bytes, 'user');
    expect((await PDFDocument.load(await run(unlocked, [crop]))).getPage(0).getWidth()).toBe(290);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('preserves shared contents and resources when also placing a retained page', async () => {
  const doc = await fixture();
  const page = doc.getPage(0);
  page.setRotation(degrees(180));
  const source = await doc.save();
  const output = await run(source, [original, composed]);
  const before = (await PDFDocument.load(source)).getPage(0);
  const after = (await PDFDocument.load(output)).getPage(0);
  expect(after.node.Contents()?.toString()).toBe(before.node.Contents()?.toString());
  expect(after.node.Resources()?.toString()).toBe(before.node.Resources()?.toString());
});

it('rejects malformed documents, ambiguous identities, invalid selections and placements', async () => {
  const bytes = await (await fixture()).save();
  await expect(run(new Uint8Array([1, 2]), [crop])).rejects.toThrow(/invalid/);
  await expect(
    composePdf({ id: 'one', bytes }, { sourceId: 'two', regions: [], sheets: [blank] }),
  ).rejects.toThrow(/source/);
  for (const sheets of [
    [],
    [original, original],
    [original, { ...original, id: 'copy' }],
    [{ ...original, page: 1 }],
    [{ ...crop, region: 'missing' }],
    [{ ...blank, width: 0 }],
    [{ ...composed, placements: [] }],
  ]) {
    await expect(run(bytes, sheets)).rejects.toThrow(/Invalid composition/);
  }
  const region = { id: 'a', page: 0, box };
  await expect(run(bytes, [crop], [region, region])).rejects.toThrow(/duplicate/);
  await expect(run(bytes, [crop], [{ ...region, box: { ...box, left: -1 } }])).rejects.toThrow(/outside/);
  for (const p of [{ x: 11 }, { scale: NaN }, { scale: 0 }, { y: -1 }, { rotation: 45 as 90 }]) {
    await expect(run(bytes, [{ ...composed, placements: [{ ...placement, ...p }] }])).rejects.toThrow(
      /Invalid composition/,
    );
  }
});

it('refuses a positional bookmark that would point outside a tightened page', async () => {
  const doc = await fixture();
  doc.catalog.set(n('OpenAction'), doc.context.obj([doc.getPage(0).ref, 'XYZ', 0, 600, 1]));
  await expect(run(await doc.save(), [crop])).rejects.toThrow(/destination/);
});

it('refuses invalid blank-like contents rather than silently dropping the artwork', async () => {
  const doc = await fixture();
  doc.getPage(0).node.set(n('Contents'), doc.context.obj({}));
  await expect(run(await doc.save(), [composed])).rejects.toThrow(/content/i);
});

it('preserves a visible stamp on a standalone crop and blocks embedding its appearance', async () => {
  const doc = await fixture();
  const page = doc.getPage(0);
  const c = doc.context;
  const appearance = c.register(
    c.flateStream('0 g 0 0 40 20 re f', {
      Type: 'XObject',
      Subtype: 'Form',
      BBox: [0, 0, 40, 20],
      Resources: {},
    }),
  );
  page.node.addAnnot(
    c.register(
      c.obj({
        Type: 'Annot',
        Subtype: 'Stamp',
        Rect: [50, 100, 90, 120],
        P: page.ref,
        F: 4,
        AP: { N: appearance },
      }),
    ),
  );
  const bytes = await doc.save();
  const input = await run(bytes, [crop]);
  const render = (hide: boolean) =>
    execFileSync(
      'pdftoppm',
      ['-singlefile', '-gray', '-r', '72', '-cropbox', ...(hide ? ['-hide-annotations'] : []), '-'],
      { input },
    );
  const index = Buffer.byteLength('P5\n290 580\n255\n') + 480 * 290 + 65;
  expect(render(false)[index]).toBe(0);
  expect(render(true)[index]).toBe(255);
  await expect(run(bytes, [composed])).rejects.toThrow(/annotations/);
});

it('keeps explicit destinations inside the crop and remaps page labels for structural edits', async () => {
  const doc = await fixture();
  doc.catalog.set(n('OpenAction'), doc.context.obj([doc.getPage(0).ref, 'XYZ', 40, 450, 1]));
  doc.catalog.set(n('PageLabels'), doc.context.obj({ Nums: [0, { S: 'D' }] }));
  const bytes = await doc.save();
  const result = await PDFDocument.load(await run(bytes, [crop]));
  expect(result.catalog.lookup(n('OpenAction'), PDFArray).get(0)).toBe(doc.getPage(0).ref);
  const reordered = await PDFDocument.load(await run(bytes, [blank, original]));
  const nums = reordered.catalog.lookup(n('PageLabels'), PDFDict).lookup(n('Nums'), PDFArray);
  expect(nums.size()).toBe(4);
  expect(nums.lookup(2)?.toString()).toBe('1');
  expect(nums.lookup(3, PDFDict).lookup(n('S'))).toBe(n('D'));
});

it('keeps scanned page associations on the matching native forms and retained pages', async () => {
  const doc = await fixture();
  doc.addPage([300, 600]).drawText('Second', { x: 35, y: 350 });
  doc.addPage([300, 600]).drawText('Last');
  const c = doc.context;
  const files = doc.getPages().map((page, i) => {
    const stream = c.register(
      c.stream(JSON.stringify({ page: i }), { Type: 'EmbeddedFile', Subtype: 'application/json' }),
    );
    const spec = c.register(
      c.obj({
        Type: 'Filespec',
        F: PDFString.of('scan.json'),
        UF: PDFString.of('scan.json'),
        AFRelationship: 'ADBE_Contact_Private',
        EF: { F: stream },
      }),
    );
    page.node.set(n('AF'), c.obj([spec]));
    return spec;
  });
  const bytes = await doc.save();
  const first = {
    ...composed,
    placements: [placement, { ...placement, region: 'b' }].map((p, i) => ({ ...p, scale: 0.5, y: 300 * i })),
  };
  const sheets = [first, { ...original, id: 'last', page: 2 }];
  const regions = [
    { id: 'a', page: 0, box },
    { id: 'b', page: 1, box },
  ];
  const result = await PDFDocument.load(await run(bytes, sheets, regions));
  const objects = result.getPage(0).node.Resources()!.lookup(n('XObject'), PDFDict);
  const nodes = [...objects.keys().map((k) => objects.lookup(k, PDFStream).dict), result.getPage(1).node];
  expect(nodes).toHaveLength(3);
  nodes.forEach((node, i) => {
    const af = node.lookup(n('AF'), PDFArray);
    expect(af.get(0)).toBe(files[i]);
    const spec = af.lookup(0, PDFDict);
    expect(spec.lookup(n('AFRelationship'))).toBe(n('ADBE_Contact_Private'));
    const data = spec.lookup(n('EF'), PDFDict).lookup(n('F'), PDFStream);
    expect(new TextDecoder().decode(data.getContents())).toBe(JSON.stringify({ page: i }));
  });
  await expect(run(bytes, [first], regions)).rejects.toThrow(/associated files/);
  doc.getPage(0).node.set(n('AF'), c.obj([42]));
  await expect(run(await doc.save(), sheets, regions)).rejects.toThrow(/associated files/);
});

function attachScan(doc: PDFDocument) {
  const c = doc.context;
  const stream = c.register(c.flateStream('scan data', { Type: 'EmbeddedFile' }));
  const spec = c.register(
    c.obj({
      Type: 'Filespec',
      F: PDFString.of('source.txt'),
      EF: { F: stream },
      AFRelationship: 'Source',
    }),
  );
  doc.getPage(0).node.set(n('AF'), c.obj([spec]));
  return spec;
}

it('keeps an associated file even when the placed page has no drawing stream', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 600]);
  const spec = attachScan(doc);
  const output = await run(await doc.save(), [composed]);
  const objects = (await PDFDocument.load(output)).getPage(0).node.Resources()!.lookup(n('XObject'), PDFDict);
  const form = objects.lookup(objects.keys()[0], PDFStream);
  expect(form.dict.lookup(n('AF'), PDFArray).get(0)).toBe(spec);
  expect(form.dict.lookup(n('BBox'), PDFArray).toString()).toBe('[ 5 10 295 590 ]');
});

it('refuses to orphan files nested in artwork when a composed PDF is used again', async () => {
  const doc = await fixture();
  attachScan(doc);
  const combined = await run(await doc.save(), [composed, blank]);
  const last = { ...original, id: 'last', page: 1 };
  await expect(run(combined, [last])).rejects.toThrow(/associated files/);
  const reordered = await PDFDocument.load(await run(combined, [last, original]));
  const objects = reordered.getPage(1).node.Resources()!.lookup(n('XObject'), PDFDict);
  expect(objects.lookup(objects.keys()[0], PDFStream).dict.lookup(n('AF'), PDFArray).size()).toBe(1);
});

it('remaps unambiguous print ranges and requires consent when ambiguous', async () => {
  const doc = await fixture();
  doc.addPage([300, 600]);
  doc.catalog.getOrCreateViewerPreferences().setPrintPageRange({ start: 1, end: 1 });
  const bytes = await doc.save();
  const keptFirst = await PDFDocument.load(await run(bytes, [original]));
  expect(keptFirst.catalog.getOrCreateViewerPreferences().getPrintPageRange()).toEqual([{ start: 1, end: 1 }]);
  const swapped = await PDFDocument.load(await run(bytes, [{ ...original, id: 'p2', page: 1 }, original]));
  expect(swapped.catalog.getOrCreateViewerPreferences().getPrintPageRange()).toEqual([{ start: 2, end: 2 }]);
  const cropped = await PDFDocument.load(await run(bytes, [crop, { ...original, page: 1 }]));
  expect(cropped.catalog.getOrCreateViewerPreferences().getPrintPageRange()).toEqual([{ start: 1, end: 1 }]);
  await expect(run(bytes, [{ ...original, id: 'only2', page: 1 }])).rejects.toThrow(/default print range/);
});

it('retains optional content on unchanged pages and refuses unsupported layer instructions', async () => {
  const doc = await fixture();
  const c = doc.context;
  const layer = c.register(c.obj({ Type: 'OCG', Name: PDFString.of('Notes') }));
  doc.catalog.set(n('OCProperties'), c.obj({ OCGs: [layer], D: { Order: [layer], OFF: [layer] } }));
  const page = doc.getPage(0);
  page.node.Resources()!.set(n('Properties'), c.obj({ Notes: layer }));
  page.node.addContentStream(c.register(c.flateStream('/OC /Notes BDC 10 10 200 100 re f EMC')));
  const bytes = await doc.save();
  const kept = await PDFDocument.load(await run(bytes, [blank, original]));
  const config = kept.catalog.lookup(n('OCProperties'), PDFDict).lookup(n('D'), PDFDict);
  expect(config.lookup(n('OFF'), PDFArray).get(0)).toBe(layer);
  expect(kept.getPage(1).node.Resources()!.lookup(n('Properties'), PDFDict).get(n('Notes'))).toBe(layer);
  await expect(run(bytes, [composed])).rejects.toThrow(/optional content layer/);
});

it('requires explicit consent before removing a tag tree on composed changes and always blocks XFA forms', async () => {
  const doc = await fixture();
  doc.catalog.set(
    n('StructTreeRoot'),
    doc.context.register(doc.context.obj({ Type: 'StructTreeRoot', K: [] })),
  );
  await expect(run(await doc.save(), [composed])).rejects.toThrow(/consent required.*accessibility tags/i);
  doc.catalog.delete(n('StructTreeRoot'));
  doc.catalog.set(
    n('AcroForm'),
    doc.context.obj({ Fields: [], XFA: doc.context.register(doc.context.stream('<xdp/>')) }),
  );
  await expect(run(await doc.save(), [crop])).rejects.toThrow(/XFA/);
});
