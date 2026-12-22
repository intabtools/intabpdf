import {
  boxCenter,
  getRotatedAabb,
  isOrthogonalToFrame,
  mergeAabbs,
  MIN_OBJECT_SIZE,
  normalizeAngle,
  resizeRotatedBox,
  rotateBoxAroundPivot,
  type Aabb,
  type ResizeHandle,
  type TransformBox,
} from './geometry';
import {
  cloneSceneObject,
  fits,
  MAX_GROUPS_PER_PAGE,
  MAX_OBJECTS_PER_PAGE,
  objectAabb,
  objectStrokePad,
  type Geometry,
  type GroupRecord,
  type PageScene,
  type Point,
  type SceneObject,
  type TextObject,
} from './scene';
import { layoutTextBox, minTextBoxHeight } from './textLayout';

export type AlignMode = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';
export type DistributeAxis = 'horizontal' | 'vertical';

export type ClipboardData = {
  objects: SceneObject[];
  groups: GroupRecord[];
};

export type TopLevelUnit = {
  kind: 'group' | 'object';
  id: string;
  memberIds: string[];
  aabb: Aabb;
};

/** Resolve top-most group ID on a page for an object or group ID. */
export function rootGroupId(groups: GroupRecord[], groupId?: string): string | undefined {
  if (!groupId) return undefined;
  const byId = new Map(groups.map((g) => [g.id, g]));
  let cur = groupId;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const rec = byId.get(cur);
    if (!rec?.parentId) return cur;
    cur = rec.parentId;
  }
  return cur;
}

export function groupMemberIds(pageScene: PageScene, groupId: string): string[] {
  const byId = new Map(pageScene.groups.map((g) => [g.id, g]));
  const belongsToGroup = (gid?: string): boolean => {
    let cur = gid;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      if (cur === groupId) return true;
      seen.add(cur);
      cur = byId.get(cur)?.parentId;
    }
    return false;
  };
  return pageScene.objects.filter((o) => belongsToGroup(o.groupId)).map((o) => o.id);
}

/** Expand selected object or group IDs so clicking any grouped child includes its whole root group. */
export function expandSelectionToRoots(pageScene: PageScene, ids: string[]): string[] {
  const objMap = new Map(pageScene.objects.map((o) => [o.id, o]));
  const groupSet = new Set(pageScene.groups.map((g) => g.id));
  const selected = new Set<string>();
  for (const id of ids) {
    const obj = objMap.get(id);
    const gid = obj ? obj.groupId : groupSet.has(id) ? id : undefined;
    const root = rootGroupId(pageScene.groups, gid);
    if (root) {
      for (const m of groupMemberIds(pageScene, root)) selected.add(m);
    } else if (obj) {
      selected.add(id);
    }
  }
  return pageScene.objects.filter((o) => selected.has(o.id)).map((o) => o.id);
}

/** Partition selected objects into top-level units (whole groups or ungrouped objects) in layer order. */
export function getSelectedUnits(pageScene: PageScene, selectedIds: string[]): TopLevelUnit[] {
  const selectedSet = new Set(expandSelectionToRoots(pageScene, selectedIds));
  const units: TopLevelUnit[] = [];
  const seenUnits = new Set<string>();

  for (const obj of pageScene.objects) {
    if (!selectedSet.has(obj.id)) continue;
    const root = rootGroupId(pageScene.groups, obj.groupId);
    const unitId = root ?? obj.id;
    if (seenUnits.has(unitId)) continue;
    seenUnits.add(unitId);

    const memberIds = root ? groupMemberIds(pageScene, root) : [obj.id];
    const memberObjs = pageScene.objects.filter((o) => memberIds.includes(o.id));
    const aabb = mergeAabbs(memberObjs.map(objectAabb));
    if (aabb) {
      units.push({ kind: root ? 'group' : 'object', id: unitId, memberIds, aabb });
    }
  }
  return units;
}

/** Determine selection frame angle & whether non-uniform scaling is mathematically shear-free. */
export function selectionTransformCapabilities(
  pageScene: PageScene,
  selectedIds: string[],
): {
  frameAngle: number;
  frameBox: TransformBox | null;
  canFreeResize: boolean;
  singleRootGroup: GroupRecord | null;
} {
  const units = getSelectedUnits(pageScene, selectedIds);
  const items = pageScene.objects.filter((o) => units.some((u) => u.memberIds.includes(o.id)));
  if (!items.length) {
    return { frameAngle: 0, frameBox: null, canFreeResize: false, singleRootGroup: null };
  }
  if (items.length === 1) {
    const o = items[0];
    return {
      frameAngle: o.rotation,
      frameBox: { x: o.x, y: o.y, width: o.width, height: o.height, rotation: o.rotation },
      canFreeResize: true,
      singleRootGroup: null,
    };
  }

  const singleRootGroup =
    units.length === 1 && units[0].kind === 'group'
      ? pageScene.groups.find((g) => g.id === units[0].id) ?? null
      : null;

  const frameAngle = singleRootGroup
    ? singleRootGroup.rotation
    : items.every((o) => Math.abs(normalizeAngle(o.rotation - items[0].rotation)) < 1e-4)
      ? items[0].rotation
      : 0;

  const canFreeResize = items.every((o) => isOrthogonalToFrame(o.rotation, frameAngle));

  // Compute oriented frame bounding box in frameAngle coordinates
  const rad = (-frameAngle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let minU = Infinity;
  let minV = Infinity;
  let maxU = -Infinity;
  let maxV = -Infinity;

  for (const o of items) {
    const hw = o.width / 2;
    const hh = o.height / 2;
    const c = boxCenter(o);
    const orad = (o.rotation * Math.PI) / 180;
    const oc = Math.cos(orad);
    const os = Math.sin(orad);
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const wx = c.x + sx * hw * oc - sy * hh * os;
      const wy = c.y + sx * hw * os + sy * hh * oc;
      const u = wx * cos - wy * sin;
      const v = wx * sin + wy * cos;
      if (u < minU) minU = u;
      if (v < minV) minV = v;
      if (u > maxU) maxU = u;
      if (v > maxV) maxV = v;
    }
  }

  const centerU = (minU + maxU) / 2;
  const centerV = (minV + maxV) / 2;
  const invRad = (frameAngle * Math.PI) / 180;
  const cx = centerU * Math.cos(invRad) - centerV * Math.sin(invRad);
  const cy = centerU * Math.sin(invRad) + centerV * Math.cos(invRad);
  const w = Math.max(MIN_OBJECT_SIZE, maxU - minU);
  const h = Math.max(MIN_OBJECT_SIZE, maxV - minV);

  return {
    frameAngle,
    frameBox: { x: cx - w / 2, y: cy - h / 2, width: w, height: h, rotation: frameAngle },
    canFreeResize,
    singleRootGroup,
  };
}

// Interpolating the complete transform keeps the opposite grip fixed, even
// on rotated boxes. Use one fraction for all members of a selection.
function interpolateResize(from: TransformBox, to: TransformBox, fraction: number): TransformBox {
  if (fraction === 1) return to;
  if (fraction === 0) return from;
  return {
    x: from.x + (to.x - from.x) * fraction,
    y: from.y + (to.y - from.y) * fraction,
    width: from.width + (to.width - from.width) * fraction,
    height: from.height + (to.height - from.height) * fraction,
    rotation: from.rotation,
  };
}

function textResizeFraction(item: TextObject, target: TransformBox): number {
  const dw = target.width - item.width;
  const dh = target.height - item.height;
  if (dw >= 0 && dh >= 0) return 1;
  const minimum = Math.min(item.height, minTextBoxHeight(item.fontSize, item.lineHeight));
  if (dw === 0) {
    const height = Math.max(minimum, layoutTextBox(item).requiredHeight);
    return Math.max(0, Math.min(1, (height - item.height) / dh));
  }

  // Width changes can reflow text. Search only when the requested size
  // overflows, retaining a fitting result to within 0.01 PDF point.
  const fitsAt = (fraction: number) => {
    const height = item.height + dh * fraction;
    return height >= minimum && !layoutTextBox({ ...item, width: item.width + dw * fraction, height }).overflows;
  };
  if (fitsAt(1)) return 1;
  let valid = 0;
  let invalid = 1;
  const distance = Math.max(Math.abs(dw), Math.abs(dh));
  for (let i = 0; i < 20 && (invalid - valid) * distance > 0.01; i++) {
    const mid = (valid + invalid) / 2;
    if (fitsAt(mid)) valid = mid;
    else invalid = mid;
  }
  return valid;
}

export function clampTextResize(item: TextObject, target: TransformBox): TransformBox {
  return interpolateResize(item, target, textResizeFraction(item, target));
}

/** Resize a multi-selection or group without introducing shear. */
export function resizeSelectionObjects(
  pageScene: PageScene,
  selectedIds: string[],
  handle: ResizeHandle,
  dx: number,
  dy: number,
  forceLockAspect: boolean,
): PageScene | null {
  const caps = selectionTransformCapabilities(pageScene, selectedIds);
  if (!caps.frameBox) return null;

  const units = getSelectedUnits(pageScene, selectedIds);
  const memberSet = new Set(units.flatMap((u) => u.memberIds));
  if (memberSet.size === 1) {
    const targetId = [...memberSet][0];
    const obj = pageScene.objects.find((o) => o.id === targetId)!;
    const locked = ('aspectLocked' in obj && obj.aspectLocked) || forceLockAspect;
    const target = resizeRotatedBox(obj, handle, dx, dy, locked);
    const resized = obj.type === 'text' ? clampTextResize(obj, target) : target;
    return {
      ...pageScene,
      objects: pageScene.objects.map((o) => (o.id === targetId ? { ...o, ...resized } : o)),
    };
  }

  const items = pageScene.objects.filter((o) => memberSet.has(o.id));
  const lockAspect =
    forceLockAspect ||
    !caps.canFreeResize ||
    items.some((o) => 'aspectLocked' in o && o.aspectLocked);
  const oldBox = caps.frameBox;
  const newBox = resizeRotatedBox(oldBox, handle, dx, dy, lockAspect, MIN_OBJECT_SIZE);
  const sx = newBox.width / oldBox.width;
  const sy = newBox.height / oldBox.height;

  const oldCenter = boxCenter(oldBox);
  const newCenter = boxCenter(newBox);
  const rad = (-caps.frameAngle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const invCos = cos;
  const invSin = -sin;

  const nextObjects = pageScene.objects.map((o) => {
    if (!memberSet.has(o.id)) return o;
    const c = boxCenter(o);
    const rx = c.x - oldCenter.x;
    const ry = c.y - oldCenter.y;
    const u = (rx * cos - ry * sin) * sx;
    const v = (rx * sin + ry * cos) * sy;
    const nextCx = newCenter.x + (u * invCos - v * invSin);
    const nextCy = newCenter.y + (u * invSin + v * invCos);

    const diff90 = Math.abs(Math.round(normalizeAngle(o.rotation - caps.frameAngle) / 90)) % 2 === 1;
    const scaleW = lockAspect ? sx : diff90 ? sy : sx;
    const scaleH = lockAspect ? sy : diff90 ? sx : sy;
    const nextW = o.width * scaleW;
    const nextH = o.height * scaleH;
    if (nextW < MIN_OBJECT_SIZE - 1e-4 || nextH < MIN_OBJECT_SIZE - 1e-4) {
      return null;
    }
    return {
      ...o,
      x: nextCx - nextW / 2,
      y: nextCy - nextH / 2,
      width: nextW,
      height: nextH,
    };
  });

  if (nextObjects.some((o) => o === null)) return null;
  const resized = nextObjects as SceneObject[];
  let fraction = 1;
  for (const [i, obj] of pageScene.objects.entries()) {
    if (obj.type === 'text' && memberSet.has(obj.id)) {
      fraction = Math.min(fraction, textResizeFraction(obj, resized[i]));
    }
  }
  if (fraction === 1) return { ...pageScene, objects: resized };
  return {
    ...pageScene,
    objects: pageScene.objects.map((obj, i) => memberSet.has(obj.id)
      ? { ...obj, ...interpolateResize(obj, resized[i], fraction) }
      : obj),
  };
}

/** Rotate a group or multi-selection rigidly around its combined center. */
export function rotateSelectionObjects(
  pageScene: PageScene,
  selectedIds: string[],
  deltaDeg: number,
  pivot?: { x: number; y: number },
): PageScene {
  const caps = selectionTransformCapabilities(pageScene, selectedIds);
  if (!caps.frameBox) return pageScene;
  const units = getSelectedUnits(pageScene, selectedIds);
  const memberSet = new Set(units.flatMap((u) => u.memberIds));
  const center = pivot ?? boxCenter(caps.frameBox);

  const selectedGroupIds = new Set<string>();
  const byId = new Map(pageScene.groups.map((g) => [g.id, g]));
  for (const o of pageScene.objects) {
    if (!memberSet.has(o.id)) continue;
    let cur = o.groupId;
    while (cur && !selectedGroupIds.has(cur)) {
      selectedGroupIds.add(cur);
      cur = byId.get(cur)?.parentId;
    }
  }

  return {
    ...pageScene,
    objects: pageScene.objects.map((o) =>
      memberSet.has(o.id) ? { ...o, ...rotateBoxAroundPivot(o, center, deltaDeg) } : o,
    ),
    groups: pageScene.groups.map((g) =>
      selectedGroupIds.has(g.id) ? { ...g, rotation: normalizeAngle(g.rotation + deltaDeg) } : g,
    ),
  };
}

/** Dissolve any group that ended up with fewer than 2 direct members. */
export function cleanupGroups(pageScene: PageScene): PageScene {
  let groups = pageScene.groups;
  let objects = pageScene.objects;
  let changed = true;

  while (changed) {
    changed = false;
    const directCounts = new Map<string, number>();
    for (const g of groups) directCounts.set(g.id, 0);
    for (const g of groups) {
      if (g.parentId) directCounts.set(g.parentId, (directCounts.get(g.parentId) ?? 0) + 1);
    }
    for (const o of objects) {
      if (o.groupId) directCounts.set(o.groupId, (directCounts.get(o.groupId) ?? 0) + 1);
    }
    const dead = new Map<string, GroupRecord>();
    for (const g of groups) {
      if ((directCounts.get(g.id) ?? 0) < 2) dead.set(g.id, g);
    }
    if (dead.size > 0) {
      changed = true;
      groups = groups
        .filter((g) => !dead.has(g.id))
        .map((g) => (g.parentId && dead.has(g.parentId) ? { ...g, parentId: dead.get(g.parentId)!.parentId } : g));
      objects = objects.map((o) => {
        if (!o.groupId || !dead.has(o.groupId)) return o;
        const nextParent = dead.get(o.groupId)!.parentId;
        if (nextParent) return { ...o, groupId: nextParent };
        const rest = { ...o };
        delete rest.groupId;
        return rest;
      });
    }
  }
  return { ...pageScene, objects, groups };
}

/** Group >= 2 top-level units on the same page cleanly in contiguous z-order. */
export function groupSelection(
  pageScene: PageScene,
  selectedIds: string[],
  makeId: () => string,
): PageScene | null {
  const units = getSelectedUnits(pageScene, selectedIds);
  if (units.length < 2 || pageScene.groups.length >= MAX_GROUPS_PER_PAGE) return null;

  const newGroupId = makeId();
  const memberSet = new Set(units.flatMap((u) => u.memberIds));
  const rootGroupsToReparent = new Set(units.filter((u) => u.kind === 'group').map((u) => u.id));

  let maxIdx = -1;
  const moved: SceneObject[] = [];
  const untouchedBefore: SceneObject[] = [];
  const untouchedAfter: SceneObject[] = [];

  pageScene.objects.forEach((o, i) => {
    if (memberSet.has(o.id)) maxIdx = i;
  });

  pageScene.objects.forEach((o, i) => {
    if (memberSet.has(o.id)) {
      moved.push(o.groupId ? o : { ...o, groupId: newGroupId });
    } else if (i < maxIdx) {
      untouchedBefore.push(o);
    } else {
      untouchedAfter.push(o);
    }
  });

  const nextGroups: GroupRecord[] = [
    ...pageScene.groups.map((g) =>
      rootGroupsToReparent.has(g.id) ? { ...g, parentId: newGroupId } : g,
    ),
    { id: newGroupId, rotation: 0 },
  ];

  return {
    ...pageScene,
    objects: [...untouchedBefore, ...moved, ...untouchedAfter],
    groups: nextGroups,
  };
}

/** Ungroup selected top-level group(s), preserving object geometry, appearance, and paint order. */
export function ungroupSelection(pageScene: PageScene, selectedIds: string[]): PageScene | null {
  const units = getSelectedUnits(pageScene, selectedIds);
  const rootIds = new Set(units.filter((u) => u.kind === 'group').map((u) => u.id));
  if (!rootIds.size) return null;

  const nextGroups = pageScene.groups
    .filter((g) => !rootIds.has(g.id))
    .map((g) => {
      if (g.parentId && rootIds.has(g.parentId)) {
        const rest = { ...g };
        delete rest.parentId;
        return rest;
      }
      return g;
    });

  const nextObjects = pageScene.objects.map((o) => {
    if (o.groupId && rootIds.has(o.groupId)) {
      const rest = { ...o };
      delete rest.groupId;
      return rest;
    }
    return o;
  });

  return cleanupGroups({ ...pageScene, objects: nextObjects, groups: nextGroups });
}

export type LayerOrderOp = 'front' | 'forward' | 'backward' | 'back';

/** Reorder selected top-level unit(s) cleanly above the read-only PDF base layer. */
export function reorderSelection(
  pageScene: PageScene,
  selectedIds: string[],
  op: LayerOrderOp,
): PageScene | null {
  const allUnits = getSelectedUnits(
    pageScene,
    pageScene.objects.map((o) => o.id),
  );
  const selectedRoots = new Set(getSelectedUnits(pageScene, selectedIds).map((u) => u.id));
  if (!selectedRoots.size || allUnits.length < 2) return null;

  const list = [...allUnits];
  const isSel = (u: TopLevelUnit) => selectedRoots.has(u.id);

  if (op === 'front') {
    const stay = list.filter((u) => !isSel(u));
    const move = list.filter(isSel);
    list.splice(0, list.length, ...stay, ...move);
  } else if (op === 'back') {
    const move = list.filter(isSel);
    const stay = list.filter((u) => !isSel(u));
    list.splice(0, list.length, ...move, ...stay);
  } else if (op === 'forward') {
    for (let i = list.length - 2; i >= 0; i--) {
      if (isSel(list[i]) && !isSel(list[i + 1])) {
        [list[i], list[i + 1]] = [list[i + 1], list[i]];
      }
    }
  } else {
    for (let i = 1; i < list.length; i++) {
      if (isSel(list[i]) && !isSel(list[i - 1])) {
        [list[i], list[i - 1]] = [list[i - 1], list[i]];
      }
    }
  }

  const objById = new Map(pageScene.objects.map((o) => [o.id, o]));
  const nextObjects = list.flatMap((u) => u.memberIds.map((id) => objById.get(id)!));
  if (nextObjects.every((o, i) => o.id === pageScene.objects[i].id)) return null;
  return { ...pageScene, objects: nextObjects };
}

/** Align 1 unit to page bounds or >=2 units within selection bounds, preserving fits(). */
export function alignSelection(
  g: Geometry,
  pageScene: PageScene,
  selectedIds: string[],
  mode: AlignMode,
): PageScene | null {
  const units = getSelectedUnits(pageScene, selectedIds);
  if (!units.length) return null;
  const refBounds: Aabb =
    units.length === 1
      ? { minX: 0, minY: 0, maxX: g.width, maxY: g.height, width: g.width, height: g.height }
      : mergeAabbs(units.map((u) => u.aabb))!;

  const deltaMap = new Map<string, { dx: number; dy: number }>();
  for (const unit of units) {
    let dx = 0;
    let dy = 0;
    if (mode === 'left') dx = refBounds.minX - unit.aabb.minX;
    if (mode === 'hcenter') dx = (refBounds.minX + refBounds.maxX) / 2 - (unit.aabb.minX + unit.aabb.maxX) / 2;
    if (mode === 'right') dx = refBounds.maxX - unit.aabb.maxX;
    if (mode === 'top') dy = refBounds.minY - unit.aabb.minY;
    if (mode === 'vcenter') dy = (refBounds.minY + refBounds.maxY) / 2 - (unit.aabb.minY + unit.aabb.maxY) / 2;
    if (mode === 'bottom') dy = refBounds.maxY - unit.aabb.maxY;
    for (const id of unit.memberIds) deltaMap.set(id, { dx, dy });
  }

  let movedAny = false;
  const nextObjects = pageScene.objects.map((o) => {
    const d = deltaMap.get(o.id);
    if (!d || (Math.abs(d.dx) < 1e-6 && Math.abs(d.dy) < 1e-6)) return o;
    movedAny = true;
    return { ...o, x: o.x + d.dx, y: o.y + d.dy };
  });
  if (!movedAny || !nextObjects.every((o) => fits(g, o))) return null;
  return { ...pageScene, objects: nextObjects };
}

/** Evenly distribute >= 3 selected top-level units between outer bounds. */
export function distributeSelection(
  g: Geometry,
  pageScene: PageScene,
  selectedIds: string[],
  axis: DistributeAxis,
): PageScene | null {
  const units = getSelectedUnits(pageScene, selectedIds);
  if (units.length < 3) return null;

  const sorted = [...units].sort((a, b) =>
    axis === 'horizontal'
      ? (a.aabb.minX + a.aabb.maxX) / 2 - (b.aabb.minX + b.aabb.maxX) / 2
      : (a.aabb.minY + a.aabb.maxY) / 2 - (b.aabb.minY + b.aabb.maxY) / 2,
  );
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const startCenter =
    axis === 'horizontal'
      ? (first.aabb.minX + first.aabb.maxX) / 2
      : (first.aabb.minY + first.aabb.maxY) / 2;
  const endCenter =
    axis === 'horizontal'
      ? (last.aabb.minX + last.aabb.maxX) / 2
      : (last.aabb.minY + last.aabb.maxY) / 2;
  const step = (endCenter - startCenter) / (sorted.length - 1);

  const deltaMap = new Map<string, { dx: number; dy: number }>();
  sorted.forEach((u, i) => {
    const curCenter =
      axis === 'horizontal'
        ? (u.aabb.minX + u.aabb.maxX) / 2
        : (u.aabb.minY + u.aabb.maxY) / 2;
    const shift = startCenter + i * step - curCenter;
    for (const id of u.memberIds) {
      deltaMap.set(id, axis === 'horizontal' ? { dx: shift, dy: 0 } : { dx: 0, dy: shift });
    }
  });

  let movedAny = false;
  const nextObjects = pageScene.objects.map((o) => {
    const d = deltaMap.get(o.id);
    if (!d || (Math.abs(d.dx) < 1e-6 && Math.abs(d.dy) < 1e-6)) return o;
    movedAny = true;
    return { ...o, x: o.x + d.dx, y: o.y + d.dy };
  });
  if (!movedAny || !nextObjects.every((o) => fits(g, o))) return null;
  return { ...pageScene, objects: nextObjects };
}

/** Snapshot selected objects and their relevant groups into a fresh editor-local clipboard copy. */
export function buildClipboard(pageScene: PageScene, selectedIds: string[]): ClipboardData | null {
  const expanded = new Set(expandSelectionToRoots(pageScene, selectedIds));
  const objects = pageScene.objects.filter((o) => expanded.has(o.id)).map((o) => cloneSceneObject(o));
  if (!objects.length) return null;

  const groupIds = new Set<string>();
  const byId = new Map(pageScene.groups.map((g) => [g.id, g]));
  for (const o of objects) {
    let cur = o.groupId;
    while (cur && !groupIds.has(cur)) {
      groupIds.add(cur);
      cur = byId.get(cur)?.parentId;
    }
  }
  const groups = pageScene.groups.filter((g) => groupIds.has(g.id)).map((g) => ({ ...g }));
  return { objects, groups };
}

/** Paste clipboard objects/groups onto targetPageScene with fresh IDs and clear placement. */
export function pasteClipboard(
  g: Geometry,
  targetPageScene: PageScene,
  clipboard: ClipboardData,
  makeId: () => string,
  offset = 16,
): { nextPageScene: PageScene; pastedIds: string[] } | null {
  if (
    !clipboard.objects.length ||
    targetPageScene.objects.length + clipboard.objects.length > MAX_OBJECTS_PER_PAGE ||
    targetPageScene.groups.length + clipboard.groups.length > MAX_GROUPS_PER_PAGE
  ) {
    return null;
  }

  const groupRemap = new Map<string, string>();
  for (const grp of clipboard.groups) groupRemap.set(grp.id, makeId());
  const nextGroups: GroupRecord[] = [
    ...targetPageScene.groups,
    ...clipboard.groups.map((grp) => ({
      id: groupRemap.get(grp.id)!,
      ...(grp.parentId && groupRemap.has(grp.parentId) ? { parentId: groupRemap.get(grp.parentId)! } : {}),
      rotation: grp.rotation,
    })),
  ];

  const bounds = mergeAabbs(clipboard.objects.map(objectAabb))!;
  const candidateOffsets: [number, number][] = [
    [offset, offset],
    [0, 0],
    [-offset, -offset],
    [offset, -offset],
    [-offset, offset],
    [-bounds.minX + 16, -bounds.minY + 16],
  ];

  let chosenShift: [number, number] | null = null;
  for (const [dx, dy] of candidateOffsets) {
    if (
      clipboard.objects.every((o) =>
        fits(g, { ...o, x: o.x + dx, y: o.y + dy }),
      )
    ) {
      chosenShift = [dx, dy];
      break;
    }
  }

  if (!chosenShift) {
    // Fallback scan for an empty spot on the target page (preserving relative offsets)
    const spanW = bounds.width;
    const spanH = bounds.height;
    for (let y = 16; y + spanH <= g.height; y += 24) {
      for (let x = 16; x + spanW <= g.width; x += 24) {
        const dx = x - bounds.minX;
        const dy = y - bounds.minY;
        if (clipboard.objects.every((o) => fits(g, { ...o, x: o.x + dx, y: o.y + dy }))) {
          chosenShift = [dx, dy];
          break;
        }
      }
      if (chosenShift) break;
    }
  }

  if (!chosenShift) return null;
  const [dx, dy] = chosenShift;
  const pastedObjects: SceneObject[] = clipboard.objects.map((o) => ({
    ...cloneSceneObject(o),
    id: makeId(),
    x: o.x + dx,
    y: o.y + dy,
    ...(o.groupId && groupRemap.has(o.groupId) ? { groupId: groupRemap.get(o.groupId)! } : {}),
  }));

  return {
    nextPageScene: cleanupGroups({
      ...targetPageScene,
      objects: [...targetPageScene.objects, ...pastedObjects],
      groups: nextGroups,
    }),
    pastedIds: pastedObjects.map((o) => o.id),
  };
}

export function objectRotatedAabbForDrag(obj: SceneObject): Aabb {
  return getRotatedAabb(obj, objectStrokePad(obj));
}

/** Return display-space start and end endpoints for line and arrow objects. */
export function getLineEndpoints(box: TransformBox): { start: Point; end: Point } {
  const center = boxCenter(box);
  const rad = (box.rotation * Math.PI) / 180;
  const hw = box.width / 2;
  const dx = Math.cos(rad) * hw;
  const dy = Math.sin(rad) * hw;
  return {
    start: { x: center.x - dx, y: center.y - dy },
    end: { x: center.x + dx, y: center.y + dy },
  };
}

/** Recompute line/arrow transform box when moving either endpoint to target display coordinates. */
export function resizeLineEndpoint(
  box: TransformBox,
  endpoint: 'start' | 'end',
  target: Point,
  minLength = MIN_OBJECT_SIZE,
): TransformBox {
  const { start, end } = getLineEndpoints(box);
  const anchor = endpoint === 'start' ? end : start;
  const dx = endpoint === 'start' ? anchor.x - target.x : target.x - anchor.x;
  const dy = endpoint === 'start' ? anchor.y - target.y : target.y - anchor.y;
  const dist = Math.hypot(dx, dy);
  const angleRad = dist > 1e-6 ? Math.atan2(dy, dx) : (box.rotation * Math.PI) / 180;
  const length = Math.max(minLength, dist);
  const ux = Math.cos(angleRad);
  const uy = Math.sin(angleRad);
  const pStart = endpoint === 'start' ? { x: anchor.x - ux * length, y: anchor.y - uy * length } : anchor;
  const pEnd = endpoint === 'start' ? anchor : { x: anchor.x + ux * length, y: anchor.y + uy * length };
  const cx = (pStart.x + pEnd.x) / 2;
  const cy = (pStart.y + pEnd.y) / 2;
  return {
    x: cx - length / 2,
    y: cy - box.height / 2,
    width: length,
    height: box.height,
    rotation: normalizeAngle((angleRad * 180) / Math.PI),
  };
}
