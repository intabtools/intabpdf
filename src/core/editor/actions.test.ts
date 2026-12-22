import { describe, expect, it } from 'vitest';
import {
  alignSelection,
  buildClipboard,
  distributeSelection,
  expandSelectionToRoots,
  groupSelection,
  pasteClipboard,
  reorderSelection,
  resizeSelectionObjects,
  rotateSelectionObjects,
  selectionTransformCapabilities,
  ungroupSelection,
} from './actions';
import { createRect, createTextBox, textFits, type Geometry, type PageScene } from './scene';
import { boxCenter, resizeRotatedBox } from './geometry';
import { layoutTextBox } from './textLayout';

const hexId = (n: number) => n.toString(16).padStart(32, '0');
const g: Geometry = {
  width: 600,
  height: 800,
  rotation: 0,
  unit: 1,
  crop: [0, 0, 600, 800],
  blocked: [],
};

describe('Phase 2C scene actions', () => {
  it('groups, expands selection, reorders cleanly, rotates and ungroups without shear', () => {
    let seq = 100;
    const makeId = () => hexId(seq++);
    const a = createRect(hexId(1), 20, 20);
    const b = createRect(hexId(2), 100, 40);
    const c = createRect(hexId(3), 220, 80);
    const initial: PageScene = { page: 0, objects: [a, b, c], groups: [] };

    const grouped = groupSelection(initial, [a.id, c.id], makeId)!;
    expect(grouped.groups).toHaveLength(1);
    const gid = grouped.groups[0].id;
    // Grouped items become contiguous at highest selected index: [b, a, c]
    expect(grouped.objects.map((o) => o.id)).toEqual([b.id, a.id, c.id]);
    expect(expandSelectionToRoots(grouped, [a.id])).toEqual([a.id, c.id]);

    // Send group to back: moves [a, c] before b -> [a, c, b]
    const sentBack = reorderSelection(grouped, [a.id], 'back')!;
    expect(sentBack.objects.map((o) => o.id)).toEqual([a.id, c.id, b.id]);

    // Rotate group +30° -> group rotation becomes 30°, children rotate rigidly around center
    const rotated = rotateSelectionObjects(sentBack, [gid], 30);
    expect(rotated.groups[0].rotation).toBe(30);
    expect(rotated.objects[0].rotation).toBe(30);
    expect(rotated.objects[1].rotation).toBe(30);

    // Co-oriented rotated group allows free edge resize in group space without shear
    const capsSame = selectionTransformCapabilities(rotated, [a.id]);
    expect(capsSame.canFreeResize).toBe(true);
    const resizedGroup = resizeSelectionObjects(rotated, [a.id], 'e', 20, 0, false)!;
    expect(resizedGroup.objects[0].width).toBeGreaterThan(a.width);

    // Mixed child angles disable free non-uniform stretch cleanly
    const mixed: PageScene = {
      ...grouped,
      objects: grouped.objects.map((o) => (o.id === c.id ? { ...o, rotation: 35 } : o)),
    };
    expect(selectionTransformCapabilities(mixed, [a.id]).canFreeResize).toBe(false);
    // Proportional corner scale still scales uniformly without shear
    const scaled = resizeSelectionObjects(mixed, [a.id], 'se', 20, 20, false)!;
    expect(scaled.objects[1].width / a.width).toBeCloseTo(scaled.objects[1].height / a.height, 6);

    // Co-oriented group with an aspect-locked member preserves aspect ratio on edge resize
    const lockedChild: PageScene = {
      ...grouped,
      objects: grouped.objects.map((o) => (o.id === a.id ? { ...o, aspectLocked: true } : o)),
    };
    const lockedResized = resizeSelectionObjects(lockedChild, [a.id], 'e', 24, 0, false)!;
    expect(lockedResized.objects[1].width / a.width).toBeCloseTo(
      lockedResized.objects[1].height / a.height,
      6,
    );

    // Ungroup restores ungrouped state while preserving geometry and ordering
    const ungrouped = ungroupSelection(sentBack, [a.id])!;
    expect(ungrouped.groups).toHaveLength(0);
    expect(ungrouped.objects.every((o) => o.groupId === undefined)).toBe(true);
    expect(ungrouped.objects.map((o) => o.id)).toEqual([a.id, c.id, b.id]);
  });

  it('aligns and distributes >= 3 items cleanly', () => {
    const o1 = createRect(hexId(1), 20, 40);
    const o2 = createRect(hexId(2), 90, 120);
    const o3 = createRect(hexId(3), 260, 200);
    const scene: PageScene = { page: 0, objects: [o1, o2, o3], groups: [] };

    const alignedLeft = alignSelection(g, scene, [o1.id, o2.id, o3.id], 'left')!;
    expect(alignedLeft.objects.every((o) => o.x === 20)).toBe(true);

    // Distribute horizontal requires >= 3 items
    expect(distributeSelection(g, scene, [o1.id, o2.id], 'horizontal')).toBeNull();
    const dist = distributeSelection(g, scene, [o1.id, o2.id, o3.id], 'horizontal')!;
    expect(dist.objects[1].x).toBeCloseTo(140, 6);

    // Single object aligns to page edges
    const rightAligned = alignSelection(g, scene, [o1.id], 'right')!;
    expect(rightAligned.objects[0].x).toBeCloseTo(g.width - o1.width, 6);
  });

  it('copies and pastes objects + groups across pages with fresh IDs', () => {
    let seq = 500;
    const makeId = () => hexId(seq++);
    const a = createRect(hexId(1), 30, 30);
    const b = createRect(hexId(2), 100, 30);
    const sourcePage = groupSelection({ page: 0, objects: [a, b], groups: [] }, [a.id, b.id], makeId)!;

    const clip = buildClipboard(sourcePage, [a.id])!;
    expect(clip.objects).toHaveLength(2);
    expect(clip.groups).toHaveLength(1);

    const targetEmpty: PageScene = { page: 1, objects: [], groups: [] };
    const pasted = pasteClipboard(g, targetEmpty, clip, makeId)!;
    expect(pasted.pastedIds).toHaveLength(2);
    expect(pasted.nextPageScene.objects.every((o) => o.id !== a.id && o.id !== b.id)).toBe(true);
    expect(pasted.nextPageScene.groups).toHaveLength(1);
    expect(pasted.nextPageScene.groups[0].id).not.toBe(sourcePage.groups[0].id);
    expect(pasted.nextPageScene.objects[0].groupId).toBe(pasted.nextPageScene.groups[0].id);
  });
});

describe('text resize limits', () => {
  const text = {
    ...createTextBox(hexId(1), 100, 160, 'Line one\nTwo words'),
    width: 180, height: 80, fontSize: 18, letterSpacing: 1.5, lineHeight: 1.4,
  };
  const scene: PageScene = { page: 0, objects: [text], groups: [] };

  it('stops at the wrapped height and leaves the opposite edge fixed', () => {
    const item = resizeSelectionObjects(scene, [text.id], 'n', 0, 200, false)!.objects[0];
    expect(item.height).toBeCloseTo(layoutTextBox(text).requiredHeight, 5);
    expect(item.y + item.height).toBeCloseTo(text.y + text.height);
    expect(item.width).toBe(text.width);
  });

  it('clamps all eight grips in rotated coordinates without losing the fixed anchor', () => {
    const rotated = { ...text, rotation: 90 };
    const base = { ...scene, objects: [rotated] };
    for (const handle of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const) {
      const dx = handle.includes('n') ? -150 : handle.includes('s') ? 150 : 0;
      const dy = handle.includes('w') ? 300 : handle.includes('e') ? -300 : 0;
      const result = resizeSelectionObjects(base, [text.id], handle, dx, dy, false)!.objects[0];
      if (result.type !== 'text') throw new Error('Missing text');
      expect(textFits(result)).toBe(true);
      expect(result.width * result.height).toBeLessThan(text.width * text.height);
      const expected = resizeRotatedBox(rotated, handle, Math.sign(dx) * (text.height - result.height),
        Math.sign(dy) * (text.width - result.width), false);
      expect(boxCenter(result).x).toBeCloseTo(boxCenter(expected).x, 5);
      expect(boxCenter(result).y).toBeCloseTo(boxCenter(expected).y, 5);
    }
  });

  it('keeps proportional and multi-object transforms coherent at the text limit', () => {
    const sibling = createRect(hexId(2), 310, 160);
    const base = { ...scene, objects: [text, sibling] };
    const [a, b] = resizeSelectionObjects(base, [text.id, sibling.id], 'se', -120, -45, true)!.objects;
    if (a.type !== 'text') throw new Error('Missing text');
    expect(textFits(a)).toBe(true);
    expect(a.height).toBeLessThan(text.height);
    expect(a.height / text.height).toBeCloseTo(b.width / sibling.width, 5);
    expect(a.width / text.width).toBeCloseTo(b.height / sibling.height, 5);
    expect(a.x).toBeCloseTo(text.x);
    expect(a.y).toBeCloseTo(text.y);
  });
});
