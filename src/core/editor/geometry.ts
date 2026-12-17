import type { Geometry, Point } from './scene';

export const MIN_OBJECT_SIZE = 8;
export const MAX_STROKE_WIDTH = 32;
export const MIN_OPACITY = 0.05;

export type ResizeHandle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

export type TransformBox = {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
};

export type Aabb = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
};

export type SnapGuide = {
  axis: 'x' | 'y';
  pos: number;
  from: number;
  to: number;
};

const HANDLE_FACTORS: Record<ResizeHandle, [number, number]> = {
  nw: [-1, -1],
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
};

/** Wrap angle into (-180, 180] degrees, normalizing -0 to 0. */
export function normalizeAngle(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let a = ((deg + 180) % 360 + 360) % 360 - 180;
  if (a === -180) a = 180;
  if (Math.abs(a) < 1e-9) return 0;
  return a;
}

export function snapAngle(deg: number, step = 15): number {
  return normalizeAngle(Math.round(deg / step) * step);
}

export function boxCenter(box: TransformBox): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export function rotationAxes(deg: number): { ux: Point; uy: Point } {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    ux: { x: c, y: s },
    uy: { x: -s, y: c },
  };
}

/** Four corners [TL, TR, BR, BL] in display coordinates, padded outward by strokePad. */
export function getOuterCorners(box: TransformBox, strokePad = 0): [Point, Point, Point, Point] {
  const center = boxCenter(box);
  const { ux, uy } = rotationAxes(box.rotation);
  const hw = box.width / 2 + strokePad;
  const hh = box.height / 2 + strokePad;
  const corner = (sx: number, sy: number): Point => ({
    x: center.x + sx * hw * ux.x + sy * hh * uy.x,
    y: center.y + sx * hw * ux.y + sy * hh * uy.y,
  });
  return [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
}

export function getRotatedAabb(box: TransformBox, strokePad = 0): Aabb {
  const corners = getOuterCorners(box, strokePad);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of corners) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

export function mergeAabbs(boxes: Aabb[]): Aabb | null {
  if (!boxes.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

function project(points: Point[], axis: Point): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    const v = p.x * axis.x + p.y * axis.y;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return [min, max];
}

function polygonsOverlap(a: Point[], b: Point[], axes: Point[]): boolean {
  for (const axis of axes) {
    const [minA, maxA] = project(a, axis);
    const [minB, maxB] = project(b, axis);
    if (maxA <= minB + 1e-6 || maxB <= minA + 1e-6) return false;
  }
  return true;
}

/** Check page boundary & annotation/widget non-overlap using exact SAT for rotated boxes. */
export function fitsBox(g: Geometry, box: TransformBox, strokePad = 0): boolean {
  if (
    !Number.isFinite(box.x) ||
    !Number.isFinite(box.y) ||
    !Number.isFinite(box.width) ||
    !Number.isFinite(box.height) ||
    !Number.isFinite(box.rotation) ||
    box.width < MIN_OBJECT_SIZE - 1e-6 ||
    box.height < MIN_OBJECT_SIZE - 1e-6
  ) {
    return false;
  }
  const corners = getOuterCorners(box, strokePad);
  const eps = 1e-4;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of corners) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (minX < -eps || minY < -eps || maxX > g.width + eps || maxY > g.height + eps) {
    return false;
  }
  if (!g.blocked.length) return true;

  const { ux, uy } = rotationAxes(box.rotation);
  const axes: Point[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }, ux, uy];
  for (const [l, t, r, b] of g.blocked) {
    if (maxX <= l || minX >= r || maxY <= t || minY >= b) continue;
    const blockedPoly: Point[] = [
      { x: l, y: t },
      { x: r, y: t },
      { x: r, y: b },
      { x: l, y: b },
    ];
    if (polygonsOverlap(corners, blockedPoly, axes)) return false;
  }
  return true;
}

/**
 * Resize a rotated box in its own local coordinates while anchoring the
 * opposite edge or corner fixed in display space. Never flips or shears.
 */
export function resizeRotatedBox(
  box: TransformBox,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  lockAspect: boolean,
  minSize = MIN_OBJECT_SIZE,
): TransformBox {
  const [hx, hy] = HANDLE_FACTORS[handle];
  const oldW = box.width;
  const oldH = box.height;
  const ratio = oldW / oldH;
  const { ux, uy } = rotationAxes(box.rotation);
  const oldCenter = boxCenter(box);

  // Opposite edge/corner stays fixed in world coordinates
  const ax = -hx * (oldW / 2);
  const ay = -hy * (oldH / 2);
  const anchorWorldX = oldCenter.x + ax * ux.x + ay * uy.x;
  const anchorWorldY = oldCenter.y + ax * ux.y + ay * uy.y;

  const localDx = dx * ux.x + dy * ux.y;
  const localDy = dx * uy.x + dy * uy.y;

  let newW = oldW;
  let newH = oldH;

  if (hx !== 0 && hy === 0) {
    newW = Math.max(minSize, oldW + hx * localDx);
    if (lockAspect) {
      newH = newW / ratio;
      if (newH < minSize) {
        newH = minSize;
        newW = newH * ratio;
      }
    }
  } else if (hy !== 0 && hx === 0) {
    newH = Math.max(minSize, oldH + hy * localDy);
    if (lockAspect) {
      newW = newH * ratio;
      if (newW < minSize) {
        newW = minSize;
        newH = newW / ratio;
      }
    }
  } else if (lockAspect) {
    const rawW = oldW + hx * localDx;
    const rawH = oldH + hy * localDy;
    const minScale = Math.max(minSize / oldW, minSize / oldH);
    const scaleX = rawW / oldW;
    const scaleY = rawH / oldH;
    const chosenScale = Math.max(
      minScale,
      Math.abs(scaleX - 1) >= Math.abs(scaleY - 1) ? scaleX : scaleY,
    );
    newW = oldW * chosenScale;
    newH = oldH * chosenScale;
  } else {
    newW = Math.max(minSize, oldW + hx * localDx);
    newH = Math.max(minSize, oldH + hy * localDy);
  }

  const newAx = -hx * (newW / 2);
  const newAy = -hy * (newH / 2);
  const newCenterX = anchorWorldX - (newAx * ux.x + newAy * uy.x);
  const newCenterY = anchorWorldY - (newAx * ux.y + newAy * uy.y);

  return {
    x: newCenterX - newW / 2,
    y: newCenterY - newH / 2,
    width: newW,
    height: newH,
    rotation: box.rotation,
  };
}

/** Numeric W/H resize anchoring the object's rotated top-left corner fixed. */
export function resizeBoxTopLeft(
  box: TransformBox,
  nextWidth: number,
  nextHeight: number,
  lockAspect: boolean,
  changedAxis: 'width' | 'height',
  minSize = MIN_OBJECT_SIZE,
): TransformBox {
  const ratio = box.width / box.height;
  let w = Math.max(minSize, nextWidth);
  let h = Math.max(minSize, nextHeight);
  if (lockAspect) {
    if (changedAxis === 'width') {
      h = w / ratio;
      if (h < minSize) {
        h = minSize;
        w = h * ratio;
      }
    } else {
      w = h * ratio;
      if (w < minSize) {
        w = minSize;
        h = w / ratio;
      }
    }
  }
  const { ux, uy } = rotationAxes(box.rotation);
  const center = boxCenter(box);
  const tlX = center.x - (box.width / 2) * ux.x - (box.height / 2) * uy.x;
  const tlY = center.y - (box.width / 2) * ux.y - (box.height / 2) * uy.y;
  const newCenterX = tlX + (w / 2) * ux.x + (h / 2) * uy.x;
  const newCenterY = tlY + (w / 2) * ux.y + (h / 2) * uy.y;
  return {
    x: newCenterX - w / 2,
    y: newCenterY - h / 2,
    width: w,
    height: h,
    rotation: box.rotation,
  };
}

/** Clockwise display angle (in degrees) from top (-Y) vector to pointer relative to center. */
export function pointerToRotationAngle(center: Point, pointer: Point): number {
  const rad = Math.atan2(pointer.x - center.x, -(pointer.y - center.y));
  return normalizeAngle((rad * 180) / Math.PI);
}

/** Rotate a box rigidly around an external pivot center without changing dimensions. */
export function rotateBoxAroundPivot(box: TransformBox, pivot: Point, deltaDeg: number): TransformBox {
  const rad = (deltaDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const center = boxCenter(box);
  const dx = center.x - pivot.x;
  const dy = center.y - pivot.y;
  const nextCx = pivot.x + dx * c - dy * s;
  const nextCy = pivot.y + dx * s + dy * c;
  return {
    x: nextCx - box.width / 2,
    y: nextCy - box.height / 2,
    width: box.width,
    height: box.height,
    rotation: normalizeAngle(box.rotation + deltaDeg),
  };
}

/** Cursor CSS string for resize handles rotated by the object's display angle. */
export function resizeCursorForHandle(handle: ResizeHandle, rotationDeg: number): string {
  const baseAngles: Record<ResizeHandle, number> = {
    n: 0,
    ne: 45,
    e: 90,
    se: 135,
    s: 180,
    sw: 225,
    w: 270,
    nw: 315,
  };
  const effective = (((baseAngles[handle] + rotationDeg) % 180) + 180) % 180;
  const sector = Math.round(effective / 45) % 4;
  return (['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'] as const)[sector];
}

/** Check whether an angle difference from a frame angle is an exact multiple of 90°. */
export function isOrthogonalToFrame(angleDeg: number, frameDeg = 0): boolean {
  const diff = Math.abs(normalizeAngle(angleDeg - frameDeg));
  const rem = diff % 90;
  return rem < 1e-4 || 90 - rem < 1e-4;
}

/** Compute snapped delta & visual guides for dragging an AABB against page + sibling AABBs. */
export function snapAabbMove(
  moving: Aabb,
  pageSize: { width: number; height: number },
  siblings: Aabb[],
  tolerance: number,
): { dx: number; dy: number; guides: SnapGuide[] } {
  const movingX = [moving.minX, (moving.minX + moving.maxX) / 2, moving.maxX];
  const movingY = [moving.minY, (moving.minY + moving.maxY) / 2, moving.maxY];

  const xTargets: { pos: number; from: number; to: number }[] = [
    { pos: 0, from: 0, to: pageSize.height },
    { pos: pageSize.width / 2, from: 0, to: pageSize.height },
    { pos: pageSize.width, from: 0, to: pageSize.height },
  ];
  const yTargets: { pos: number; from: number; to: number }[] = [
    { pos: 0, from: 0, to: pageSize.width },
    { pos: pageSize.height / 2, from: 0, to: pageSize.width },
    { pos: pageSize.height, from: 0, to: pageSize.width },
  ];

  for (const s of siblings) {
    const cx = (s.minX + s.maxX) / 2;
    const cy = (s.minY + s.maxY) / 2;
    const yMin = Math.min(moving.minY, s.minY);
    const yMax = Math.max(moving.maxY, s.maxY);
    const xMin = Math.min(moving.minX, s.minX);
    const xMax = Math.max(moving.maxX, s.maxX);
    xTargets.push({ pos: s.minX, from: yMin, to: yMax });
    xTargets.push({ pos: cx, from: yMin, to: yMax });
    xTargets.push({ pos: s.maxX, from: yMin, to: yMax });
    yTargets.push({ pos: s.minY, from: xMin, to: xMax });
    yTargets.push({ pos: cy, from: xMin, to: xMax });
    yTargets.push({ pos: s.maxY, from: xMin, to: xMax });
  }

  let bestDx = 0;
  let bestDistX = tolerance + 1e-6;
  let guideX: SnapGuide | null = null;
  for (const mx of movingX) {
    for (const t of xTargets) {
      const d = t.pos - mx;
      if (Math.abs(d) <= bestDistX) {
        bestDistX = Math.abs(d);
        bestDx = d;
        guideX = { axis: 'x', pos: t.pos, from: t.from, to: t.to };
      }
    }
  }

  let bestDy = 0;
  let bestDistY = tolerance + 1e-6;
  let guideY: SnapGuide | null = null;
  for (const my of movingY) {
    for (const t of yTargets) {
      const d = t.pos - my;
      if (Math.abs(d) <= bestDistY) {
        bestDistY = Math.abs(d);
        bestDy = d;
        guideY = { axis: 'y', pos: t.pos, from: t.from, to: t.to };
      }
    }
  }

  const guides: SnapGuide[] = [];
  if (guideX) guides.push(guideX);
  if (guideY) guides.push(guideY);
  return { dx: bestDx, dy: bestDy, guides };
}
