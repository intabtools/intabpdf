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
  await expect(run(await doc.save(), [composed])).rejects.toThrow(/page information/);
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

it('keeps group transparency for direct cropping but blocks unsupported embedding and print box conflicts', async () => {
  const doc = await fixture();
  const page = doc.getPage(0);
  page.node.set(n('Group'), doc.context.obj({ S: 'Transparency', CS: 'DeviceRGB' }));
  const bytes = await doc.save();
  const direct = await PDFDocument.load(await run(bytes, [crop]));
  expect(direct.getPage(0).node.has(n('Group'))).toBe(true);
  await expect(run(bytes, [composed])).rejects.toThrow(/transparency/);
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

it('keeps explicit destinations inside the crop and refuses conflicting page labels only for structural edits', async () => {
  const doc = await fixture();
  doc.catalog.set(n('OpenAction'), doc.context.obj([doc.getPage(0).ref, 'XYZ', 40, 450, 1]));
  doc.catalog.set(n('PageLabels'), doc.context.obj({ Nums: [0, { S: 'D' }] }));
  const bytes = await doc.save();
  const result = await PDFDocument.load(await run(bytes, [crop]));
  expect(result.catalog.lookup(n('OpenAction'), PDFArray).get(0)).toBe(doc.getPage(0).ref);
  await expect(run(bytes, [blank, original])).rejects.toThrow(/labels/);
});
