import { it, expect } from 'vitest';
import { PDFDocument, degrees, PDFName } from 'pdf-lib';
import { pageGeometry } from '../../../core/pageGeometry';
import { resolvePlan } from '../../../core/composition/plan';
import { full, presets } from '../crop/model';
import { layoutFor, output, original, plan, check, initial, single, splitAt, type Piece } from './model';

async function source() {
  const doc = await PDFDocument.create();
  const a = doc.addPage([300, 600]);
  const b = doc.addPage([640, 340]);
  b.setCropBox(20, 20, 600, 300);
  b.setRotation(degrees(90));
  const c = doc.addPage([400, 400]);
  c.node.set(PDFName.of('UserUnit'), doc.context.obj(2));
  const leaves = [a, b, c];
  return { leaves, pages: leaves.map(pageGeometry) };
}
const cut = (page: number, id: string, margins = presets.top): Piece => ({ ...original(page), id, margins });
it('preserves physical size for two halves and three different nonadjacent cuts', async () => {
  const { pages, leaves } = await source();
  const layout = layoutFor(pages[0]);
  const top = cut(0, 'a'),
    bottom = cut(0, 'b', { ...full, top: 0.75 }),
    other = cut(1, 'c', { ...full, bottom: 0.75 });
  const sheets = output(pages, [
    { layout, items: [top, cut(1, 'd')] },
    { layout, items: [top, other, bottom] },
  ]);
  expect(sheets.map((s) => s.items.map((i) => [i.y, i.height, i.scale]))).toEqual([
    [
      [0, 300, 1],
      [300, 300, 1],
    ],
    [
      [0, 300, 1],
      [300, 150, 1],
      [450, 150, 1],
    ],
  ]);
  const native = plan('x', pages, sheets);
  expect(native.regions).toHaveLength(4);
  expect(resolvePlan(leaves, native).sheets).toHaveLength(2);
});
it.each([2, 4, 6] as const)('paginates a %i-slot grid in either direction with no overlap', async (cells) => {
  const { pages, leaves } = await source();
  for (const across of [true, false]) {
    const layout = { ...layoutFor(pages[1], 'Grid'), cells, across, margin: 10, gap: 5 };
    const items = Array.from({ length: 13 }, (_, i) => original(i % 3));
    const sheets = output(pages, [{ layout, items }]);
    expect(sheets).toHaveLength(Math.ceil(items.length / cells));
    expect(sheets.flatMap((s) => s.items.map((x) => x.piece))).toEqual(items);
    for (const s of sheets) {
      s.items.forEach((a, i) => {
        expect(a.x).toBeGreaterThanOrEqual(10);
        expect(a.y).toBeGreaterThanOrEqual(10);
        expect(a.x + a.width).toBeLessThanOrEqual(290.000001);
        expect(a.y + a.height).toBeLessThanOrEqual(590.000001);
        for (const b of s.items.slice(i + 1))
          expect(a.x + a.width + 4.99999 <= b.x || a.y + a.height + 4.99999 <= b.y).toBe(true);
      });
    }
    expect(output(pages, splitAt([{ layout, items }], sheets, 1).groups).map((s) => s.items)).toEqual(
      sheets.map((s) => s.items),
    );
    resolvePlan(leaves, plan('src', pages, sheets));
  }
});
it('aligns horizontal compact cuts, respects explicit scale and flows oversized content', async () => {
  const { pages, leaves } = await source();
  const layout = {
    ...layoutFor({ width: 340, height: 340 }),
    across: true,
    align: 'End' as const,
    margin: 10,
    gap: 20,
    percent: 50,
  };
  const items = [original(0), original(0), original(2)];
  const out = output(pages, [{ layout, items }]);
  expect(out.map((s) => s.items.map((i) => [i.x, i.y, i.scale]))).toEqual([
    [
      [10, 30, 0.5],
      [180, 30, 0.5],
    ],
    [[10, 10, 0.4]],
  ]);
  resolvePlan(leaves, plan('x', pages, out));
});
it('prioritizes original page identity when an independent crop precedes a retained original', async () => {
  const { pages, leaves } = await source();
  const out = output(pages, [single(cut(0, 'cut')), ...initial(pages).groups]);
  const native = plan('s', pages, out);
  expect(native.sheets.map((s) => s.kind)).toEqual(['composed', 'original', 'original', 'original']);
  resolvePlan(leaves, native);
});
it('rejects invalid dimensions, gutters or scales before sheet creation', () => {
  const l = layoutFor({ width: 300, height: 600 }, 'Grid');
  for (const patch of [
    { margin: -1 },
    { margin: 150 },
    { width: 0 },
    { height: 14401 },
    { gap: 600 },
    { percent: 0 },
    { margin: NaN },
  ])
    expect(check({ ...l, ...patch })).toBeTruthy();
});

it('fits oversized physical source paper into the native sheet limit without clipping', async () => {
  const { pages, leaves } = await source();
  leaves[2].node.set(PDFName.of('UserUnit'), leaves[2].doc.context.obj(40));
  pages[2] = pageGeometry(leaves[2]);
  const large = original(2);
  const sheets = output(pages, [single(large), { items: [large], layout: layoutFor(pages[2]) }]);
  expect(sheets[0].width).toBe(16000);
  expect(sheets[1].items[0]).toMatchObject({ x: 0, y: 0, width: 14400, height: 14400, scale: 0.9 });
  resolvePlan(leaves, plan('x', pages, sheets));
});

it('retains the intended link target when a full copy precedes the original', async () => {
  const { pages } = await source();
  const out = output(pages, [single(original(0)), ...initial(pages).groups]);
  expect(plan('s', pages, out).sheets.map((s) => s.kind)).toEqual([
    'composed',
    'original',
    'original',
    'original',
  ]);
});

it('keeps independent fixed placements and turn angles through the native plan', async () => {
  const { pages, leaves } = await source();
  const piece = cut(0, 'a');
  const group = {
    items: [piece, { ...piece, rotation: 90 as const }],
    layout: layoutFor(pages[0]),
    fixed: [
      { x: 20, y: 10, scale: 0.5 },
      { x: 0, y: 300, scale: 1 },
    ],
  };
  const out = output(pages, [group]);
  expect(out[0].items[0]).toMatchObject({ x: 20, y: 10, width: 150, height: 150 });
  const native = plan('x', pages, out);
  expect(native.regions).toHaveLength(1);
  expect(resolvePlan(leaves, native).sheets[0]).toMatchObject({ items: [{ x: 20, y: 440 }, { angle: 90 }] });
});

it('rejects overlap in the Combine worker plan while permitting shared edges', async () => {
  const { pages, leaves } = await source();
  const native = plan(
    'x',
    pages,
    output(pages, [{ items: [cut(0, 'a'), cut(1, 'b')], layout: layoutFor(pages[0]) }]),
  );
  resolvePlan(leaves, native);
  const s = native.sheets[0];
  if (s.kind !== 'composed') throw new Error('expected composition');
  s.placements[1].y -= 1;
  expect(() => resolvePlan(leaves, native)).toThrow(/overlap/);
});
