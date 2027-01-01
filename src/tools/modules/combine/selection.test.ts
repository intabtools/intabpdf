import { it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { pageGeometry } from '../../../core/pageGeometry';
import { full, presets } from '../crop/model';
import { initial, original, layoutFor, output, type Piece } from './model';
import { propose, type PlacementOptions } from './selection';

async function preview(items: Piece[], options: PlacementOptions = {}) {
  const doc = await PDFDocument.create();
  const pages = Array.from({ length: 4 }, () => pageGeometry(doc.addPage([300, 600])));
  const { groups } = initial(pages);
  const sheets = output(pages, groups);
  const result = propose(pages, groups, sheets, 0, items, options)!;
  expect(output(pages, groups)).toEqual(sheets);
  expect(output(pages, result.groups)).toEqual(result.sheets);
  return result;
}

it.each(['left', 'top'] as const)('fits two %s halves together at original scale', async (side) => {
  const halves = [0, 1].map((page) => ({ ...original(page), margins: presets[side] }));
  const { sheets, mode } = await preview(halves);
  expect(mode).toBe('Compact');
  expect(sheets).toHaveLength(3);
  expect(sheets[0].items.map((i) => [i.x, i.y, i.scale])).toEqual([
    [0, 0, 1],
    side === 'left' ? [150, 0, 1] : [0, 300, 1],
  ]);
});

it('fits large crops in a grid and respects explicit layout choices', async () => {
  const cuts = [2, 0].map((page) => ({ ...original(page), margins: { ...full, bottom: 0.1 } }));
  const proposed = await preview(cuts);
  expect(proposed.mode).toBe('Grid');
  expect(proposed.sheets[0].items.map((i) => i.piece)).toEqual(cuts);
  expect(proposed.sheets.slice(1).map((s) => s.items[0].piece.page)).toEqual([1, 3]);
  const manual = await preview(cuts, { mode: 'Compact' });
  expect(manual.sheets).toHaveLength(4);
  expect(manual.sheets[0].items[0].scale).toBe(1);
});

it('keeps the order of mixed content and previews overflow at the chosen position', async () => {
  const items = [original(2), { ...original(0), margins: presets.top }, original(1)];
  const result = await preview(items, { action: 'insert', position: 1 });
  expect(result.mode).toBe('Grid');
  expect(result.replaced).toEqual([]);
  expect(result.sheets.map((s) => s.items.map((i) => i.piece.page))).toEqual([
    [0],
    [2, 0],
    [1],
    [1],
    [2],
    [3],
  ]);
});

it('keeps edited placements in place when batch content overflows a manual sheet', async () => {
  const doc = await PDFDocument.create();
  const pages = [0, 1].map(() => pageGeometry(doc.addPage([300, 600])));
  const groups = [
    { layout: layoutFor(pages[0]), fixed: [{ x: 20, y: 60, scale: 0.6 }], items: [original(0)] },
  ];
  const result = propose(pages, groups, output(pages, groups), 0, [original(1)], { action: 'append' })!;
  expect(result.sheets[0].items[0]).toMatchObject({ x: 20, y: 60, scale: 0.6 });
  expect(result.sheets[1].items[0].piece.page).toBe(1);
});
