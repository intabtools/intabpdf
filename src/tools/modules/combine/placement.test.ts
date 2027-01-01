import { it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { pageGeometry } from '../../../core/pageGeometry';
import { resolvePlan } from '../../../core/composition/plan';
import { presets } from '../crop/model';
import { initial, output, original, plan, layoutFor } from './model';
import {
  identify,
  dragItem,
  placeOne,
  originalIndex,
  restorePage,
  replaceSheet,
  fits,
  swap,
  fitTogether,
  fixedSheet,
} from './placement';

async function lecture() {
  const pdf = await PDFDocument.create();
  const pages = Array.from({ length: 30 }, (_, i) => pageGeometry(pdf.addPage([i === 1 ? 521 : 533, 842])));
  let id = 0;
  const alloc = () => String(++id);
  const groups = identify(initial(pages).groups, alloc);
  const sheets = output(pages, groups);
  const top = (i: number) => ({ ...original(i), id: 'cut' + i, margins: presets.top });
  const first = placeOne(pages, sheets[0], top(0), 0)!;
  const next = identify(replaceSheet(groups, sheets, 0, first), alloc);
  const cropped = output(pages, next);
  const both = placeOne(pages, cropped[0], top(1))!;
  return { pdf, pages, groups, sheets, next, cropped, both, alloc };
}
it('preserves page identity, the first sheet, original size and exact removal/restore targets', async () => {
  const { pdf, pages, groups, sheets, next, cropped, both, alloc } = await lecture();
  expect(cropped[0]).toMatchObject({
    uid: sheets[0].uid,
    width: 533,
    height: 842,
    items: [{ scale: 1, height: 421 }],
  });
  expect(output(pages, replaceSheet(next, cropped, 0, both))).toHaveLength(30);
  const result = identify(replaceSheet(next, cropped, 0, both, originalIndex(cropped, 1)), alloc);
  const placed = output(pages, result);
  expect(placed).toHaveLength(29);
  expect(placed[0].items).toMatchObject([
    { x: 0, y: 0, scale: 1 },
    { x: 6, y: 421, scale: 1 },
  ]);
  expect(placed[1].uid).toBe(sheets[2].uid);
  expect(originalIndex(placed, 1)).toBe(-1);
  const restored = restorePage(result, placed, 1);
  expect(
    output(pages, restored)
      .slice(1)
      .map((x) => x.items[0].piece.page),
  ).toEqual(groups.slice(1).map((g) => g.items[0].page));
  expect(resolvePlan(pdf.getPages(), plan('src', pages, placed)).sheets).toHaveLength(29);
});
it('retains manual edits and clips neither additions nor a rotated copy', async () => {
  const { pages, cropped } = await lecture();
  const item = dragItem(cropped[0], 0, -120, -100, 'se', 0);
  const manual = output(pages, [fixedSheet(cropped[0], [item])])[0];
  const second = placeOne(pages, manual, { ...original(1), id: 'c', margins: presets.top })!;
  const s = output(pages, [second])[0];
  expect(s.items[0]).toEqual(item);
  expect(fits(s, dragItem(s, 0, 0, 200, '', 0), 0)).toBe(false);
  expect(fits(s, dragItem(s, 0, -100, -200, '', 0), 0)).toBe(true);
  expect(placeOne(pages, s, original(1))).toBeUndefined();
  expect(placeOne(pages, s, { ...original(1), rotation: 90 })).toBeUndefined();
  expect(swap(s, 0, 1)).toBeDefined();
});
it('requires a deliberate scale decision for two full pages and assigns new identities to repeated placements', async () => {
  const { pages, sheets, alloc } = await lecture();
  expect(placeOne(pages, sheets[0], original(1))).toBeUndefined();
  const fit = fitTogether(pages, sheets[0], [original(0), original(1)])!;
  expect(fit.layout.percent).toBe(50);
  const same = sheets[0].items[0].piece;
  const [a, b] = identify(
    [
      { uid: 'same', items: [same, same], layout: layoutFor(pages[0]) },
      { uid: 'same', items: [], layout: layoutFor(pages[0]) },
    ],
    alloc,
  );
  expect(a.uid).not.toBe(b.uid);
  expect(a.items[0].instance).not.toBe(a.items[1].instance);
});
it('packs two full-height half-width crops side by side without shrinking', async () => {
  const { pages, sheets } = await lecture();
  const half = { ...original(0), margins: presets.left };
  const left = output(pages, [placeOne(pages, sheets[0], half, 0)!])[0];
  const joined = placeOne(pages, left, half);
  expect(joined).toBeDefined();
  expect(output(pages, [joined!])[0].items.map((a) => [a.x, a.y, a.scale])).toEqual([
    [0, 0, 1],
    [266.5, 0, 1],
  ]);
});

it('snaps only near edges and center and supports precise unsnapped movement', async () => {
  const { cropped } = await lecture();
  const sheet = cropped[0];
  const smaller = dragItem(sheet, 0, -266.5, -210.5, 'se', 0);
  const resized = { ...sheet, items: [smaller] };
  expect(dragItem(resized, 0, 132, 3, '', 5)).toMatchObject({ x: 133.25, y: 0 });
  expect(dragItem(resized, 0, 132, 3, '', 0)).toMatchObject({ x: 132, y: 3 });
  expect(dragItem(resized, 0, 400, 700, '', 5)).toMatchObject({ x: 266.5, y: 631.5 });
});
