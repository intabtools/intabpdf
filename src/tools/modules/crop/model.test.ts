import { expect, it } from 'vitest';
import { PDFDocument, PDFName, degrees } from 'pdf-lib';
import { pageGeometry, pdfBoxToDisplay } from '../../../core/pageGeometry';
import { resolvePlan } from '../../../core/composition/plan';
import { adjust, apply, cropPlan, full, handles, presets, valid, type Handle } from './model';

it.each(Object.keys(handles) as Handle[])(
  'keeps %s inside the page without crossing the opposite side',
  (handle) => {
    const m = { left: 0.1, right: 0.2, top: 0.1, bottom: 0.1 };
    for (const dx of [-3, 0.25, 4])
      for (const dy of [-4, 0.125, 3]) {
        const result = adjust(m, handle, dx, dy, 0.05, 0.05);
        expect(valid(result)).toBe(true);
        for (const [edge, direction] of [
          ['left', 'w'],
          ['right', 'e'],
          ['top', 'n'],
          ['bottom', 's'],
        ] as const) {
          if (!handle.includes(direction)) expect(result[edge]).toEqual(m[edge]);
        }
      }
  },
);
it('clamps movement, rejects invalid margins and keeps history immutable', () => {
  expect(adjust({ left: 0.25, right: 0.25, top: 0.25, bottom: 0.1 }, 'move', -1, 1, 0, 0)).toEqual({
    left: 0,
    right: 0.5,
    top: 0.35,
    bottom: 0,
  });
  const first = apply({ crops: new Map(), keepPaper: false }, [0, 2], presets.left);
  const second = apply(first, [2], full);
  expect(first.crops.size).toBe(2);
  expect(second.crops.size).toBe(1);
  expect(apply(second, [0], presets.left)).toBe(second);
  for (const left of [-1, 1, NaN, Infinity]) expect(() => apply(second, [0], { ...full, left })).toThrow();
});

it.each([0, 90, 180, 270])(
  'maps displayed fractions to offset physical pages at %d degrees',
  async (angle) => {
    const doc = await PDFDocument.create();
    const p = doc.addPage([400, 600]);
    p.setCropBox(30, -10, 350, 540);
    p.setRotation(degrees(angle));
    p.node.set(PDFName.of('UserUnit'), doc.context.obj(1.25));
    doc.addPage([120, 170]);
    const pages = doc.getPages(),
      geometry = pages.map(pageGeometry),
      g = geometry[0];
    for (const keepPaper of [true, false]) {
      const plan = cropPlan(
        's',
        geometry,
        apply({ keepPaper, crops: new Map() }, [0], { left: 0.25, right: 0, top: 0, bottom: 0.5 }),
      );
      expect(plan.sheets[1]).toEqual({ id: '1', kind: 'original', page: 1 });
      expect(pdfBoxToDisplay(g, plan.regions[0].box)).toEqual({
        x: g.width / 4,
        y: 0,
        width: g.width * 0.75,
        height: g.height / 2,
      });
      const resolved = resolvePlan(pages, plan);
      if (keepPaper)
        expect(resolved.sheets[0]).toMatchObject({
          width: g.width,
          height: g.height,
          items: [{ angle, x: g.width / 4, y: g.height / 2 }],
        });
      else expect(resolved.crops.get(0)).toEqual(plan.regions[0].box);
    }
  },
);
