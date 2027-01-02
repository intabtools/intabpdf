import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, PDFName, PDFString, PDFDict, degrees } from 'pdf-lib';
import { expect, it } from 'vitest';
import '../../viewer/pdfjs-polyfills';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { composePdf } from './export';
import type { Sheet } from './plan';

const n = PDFName.of;
const box = { left: 0, bottom: 400, right: 300, top: 600 };
const url = 'https://example.org/notes';
function sheet(id: string, page = 0): Sheet {
  return {
    id,
    kind: 'composed',
    width: 300,
    height: 400,
    placements: [{ region: String(page), x: 30, y: 100, rotation: 90, scale: 0.5 }],
  };
}
function fixtureLink(
  doc: PDFDocument,
  entry: Parameters<PDFDocument['context']['stream']>[1],
  rect = [20, 480, 100, 510],
) {
  const p = doc.getPage(0),
    c = doc.context;
  const link = c.obj({ ...entry, Type: 'Annot', Subtype: 'Link', Rect: rect, P: p.ref, Border: [0, 0, 0] });
  p.node.addAnnot(c.register(link));
  return link;
}
async function run(doc: PDFDocument, sheets: Sheet[]) {
  return composePdf(
    { id: 's', bytes: await doc.save() },
    { sourceId: 's', regions: doc.getPages().map((_, page) => ({ id: String(page), page, box })), sheets },
  );
}
async function inspect(bytes: Uint8Array) {
  const task = getDocument({ data: bytes.slice() });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const annotations = await page.getAnnotations();
    return await Promise.all(
      annotations.map(async (a) => ({
        url: a.url,
        rect: a.rect,
        target: a.dest ? [await doc.getPageIndex(a.dest[0]), a.dest[1].name, ...a.dest.slice(2)] : undefined,
      })),
    );
  } finally {
    await task.destroy();
  }
}
it('preserves ordinary URI links on repeated placements and maps XYZ into the unique destination', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 600]);
  const target = doc.addPage([300, 600]);
  fixtureLink(doc, { A: { S: 'URI', URI: PDFString.of(url) } });
  fixtureLink(doc, { Dest: [target.ref, 'XYZ', 60, 500, null] }, [120, 480, 180, 510]);
  const output = await run(doc, [sheet('a'), sheet('b', 1), sheet('repeat')]);
  const links = await inspect(output);
  expect(links[0]).toMatchObject({ url, rect: [70, 250, 85, 290] });
  expect(links[1]).toMatchObject({ rect: [70, 210, 85, 240], target: [1, 'XYZ', 80, 270, null] });
  const loaded = await PDFDocument.load(output);
  for (const i of [0, 2]) {
    const p = loaded.getPage(i);
    expect(p.node.Annots()?.size()).toBe(2);
    expect(p.node.Annots()?.lookup(0, PDFDict).get(n('P'))).toBe(p.ref);
  }
  const dir = mkdtempSync(join(tmpdir(), 'composition-links-'));
  try {
    const file = join(dir, 'links.pdf');
    writeFileSync(file, output);
    execFileSync('qpdf', ['--check', file]);
    expect(execFileSync('pdfinfo', ['-url', file], { encoding: 'utf8' }).split(url)).toHaveLength(3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  await expect(run(doc, [sheet('a'), sheet('b', 1), sheet('c', 1)])).rejects.toThrow(/exactly one/);
});
it('remaps a retained GoTo action and respects source rotation and physical units', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 600]);
  const target = doc.addPage([300, 600]);
  target.setRotation(degrees(270));
  target.node.set(n('UserUnit'), doc.context.obj(2));
  fixtureLink(doc, { A: { S: 'GoTo', D: [target.ref, 'XYZ', 60, 500, 0] } });
  const result = await run(doc, [
    { kind: 'original', id: 's', page: 0 },
    {
      kind: 'composed',
      id: 't',
      width: 400,
      height: 400,
      placements: [{ region: '1', x: 30, y: 100, rotation: 90, scale: 0.5 }],
    },
  ]);
  expect((await inspect(result))[0].target).toEqual([1, 'XYZ', 90, 200, 0]);
});
it('maps a whole-page Fit destination to its placed bounds only for an intact page', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 600]);
  const target = doc.addPage([300, 600]);
  fixtureLink(doc, { Dest: [target.ref, 'Fit'] });
  await expect(run(doc, [sheet('s'), sheet('t', 1)])).rejects.toThrow(/whole-page/);
  target.setCropBox(0, 400, 300, 200);
  expect((await inspect(await run(doc, [sheet('s'), sheet('t', 1)])))[0].target).toEqual([
    1,
    'FitR',
    30,
    150,
    130,
    300,
  ]);
});
it.each(['javascript:alert(1)', 'https://user@example.org', 'file:///test', 'https://example.org/\n'])(
  'blocks unsafe or malformed URI %s only when transforming the link',
  async (value) => {
    const doc = await PDFDocument.create();
    doc.addPage([300, 600]);
    doc.addPage([300, 600]);
    fixtureLink(doc, { A: { S: 'URI', URI: PDFString.of(value) } });
    await expect(run(doc, [sheet('a')])).rejects.toThrow(/HTTP/);
    await expect(
      run(doc, [{ kind: 'original', id: 'a', page: 0 }, sheet('other', 1)]),
    ).resolves.toBeInstanceOf(Uint8Array);
  },
);
it('refuses partial links, omitted annotations and additional actions', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 600]);
  const link = fixtureLink(doc, { A: { S: 'URI', URI: PDFString.of(url) } }, [10, 390, 40, 420]);
  await expect(run(doc, [sheet('s')])).rejects.toThrow(/crosses/);
  link.set(n('Rect'), doc.context.obj([10, 100, 40, 150]));
  await expect(run(doc, [sheet('s')])).rejects.toThrow(/omitted/);
  link.set(n('Rect'), doc.context.obj([10, 410, 40, 450]));
  link.lookup(n('A'), PDFDict).set(n('Next'), doc.context.obj({ S: 'Named', N: 'NextPage' }));
  await expect(run(doc, [sheet('s')])).rejects.toThrow(/action chain/);
});

it('maps a reversed link rectangle but still rejects a crop through it', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 600]);
  const link = fixtureLink(doc, { A: { S: 'URI', URI: PDFString.of(url) } }, [100, 510, 20, 480]);
  expect((await inspect(await run(doc, [sheet('out')])))[0]).toMatchObject({ url, rect: [70, 250, 85, 290] });
  link.set(n('Rect'), doc.context.obj([100, 510, 20, 390]));
  await expect(run(doc, [sheet('out')])).rejects.toThrow(/crosses/);
});

it('maps explicit bookmark points and whole pages, refusing ambiguous or shared unresolved targets', async () => {
  const doc = await PDFDocument.create();
  const target = doc.addPage([300, 600]);
  target.setCropBox(0, 400, 300, 200);
  target.drawText('Chapter', { x: 40, y: 490 });
  const c = doc.context;
  const outlines = c.obj({ Type: 'Outlines', Count: 2 });
  const root = c.register(outlines);
  doc.catalog.set(n('Outlines'), root);
  const first = c.obj({ Title: PDFString.of('Page'), Parent: root, Dest: [target.ref, 'Fit'], Count: 1 });
  const ref = c.register(first);
  outlines.set(n('First'), ref);
  outlines.set(n('Last'), ref);
  const action = c.register(c.obj({ S: 'GoTo', D: [target.ref, 'XYZ', 60, 500, null] }));
  const child = c.register(c.obj({ Title: PDFString.of('Point'), Parent: ref, A: action }));
  first.set(n('First'), child);
  first.set(n('Last'), child);
  const task = getDocument({ data: await run(doc, [sheet('s')]) });
  try {
    const pdf = await task.promise;
    const [bookmark] = (await pdf.getOutline())!;
    const page = (await pdf.getPage(1)).ref;
    expect(bookmark.dest).toEqual([page, { name: 'FitR' }, 30, 150, 130, 300]);
    expect(bookmark.items[0].dest).toEqual([page, { name: 'XYZ' }, 80, 270, null]);
  } finally {
    await task.destroy();
  }
  await expect(run(doc, [sheet('s'), sheet('copy')])).rejects.toThrow(/one output/);
  doc.catalog.set(n('OpenAction'), action);
  await expect(run(doc, [sheet('s')])).rejects.toThrow(/reference/);
});

it('only maps explicit zero-width border styles and simple mail addresses', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 600]);
  const action = doc.context.obj({ S: 'URI', URI: PDFString.of('mailto:info@example.org') });
  const link = fixtureLink(doc, { A: action, BS: { S: 'S' } });
  await expect(run(doc, [sheet('out')])).rejects.toThrow(/border style/);
  link.set(n('BS'), doc.context.obj({ W: 0 }));
  action.set(n('URI'), PDFString.of('mailto:info%0d%0a@example.org'));
  await expect(run(doc, [sheet('out')])).rejects.toThrow(/mailto/);
});
