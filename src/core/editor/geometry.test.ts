import { describe, expect, it } from 'vitest'
import {
  boxCenter,
  fitsBox,
  getOuterCorners,
  getRotatedAabb,
  MIN_OBJECT_SIZE,
  normalizeAngle,
  pointerToRotationAngle,
  resizeBoxTopLeft,
  resizeCursorForHandle,
  resizeRotatedBox,
  rotateBoxAroundPivot,
  snapAabbMove,
  snapAngle,
  type TransformBox,
} from './geometry'
import type { Geometry } from './scene'

const pageGeom: Geometry = {
  width: 500,
  height: 700,
  rotation: 0,
  unit: 1,
  crop: [0, 0, 500, 700],
  blocked: [[200, 200, 260, 260]],
}

describe('geometry transformation math', () => {
  it('normalizes and snaps angles cleanly without -0', () => {
    expect(normalizeAngle(0)).toBe(0)
    expect(Object.is(normalizeAngle(-0), -0)).toBe(false)
    expect(normalizeAngle(360)).toBe(0)
    expect(normalizeAngle(270)).toBe(-90)
    expect(normalizeAngle(-180)).toBe(180)
    expect(normalizeAngle(185)).toBe(-175)
    expect(snapAngle(14, 15)).toBe(15)
    expect(snapAngle(-22, 15)).toBe(-15)
  })

  it('resizes unrotated boxes with opposite edge/corner anchoring and min size', () => {
    const box: TransformBox = { x: 100, y: 120, width: 80, height: 40, rotation: 0 }

    const east = resizeRotatedBox(box, 'e', 25, 10, false)
    expect(east).toEqual({ x: 100, y: 120, width: 105, height: 40, rotation: 0 })

    // Dragging west edge inward past right edge clamps at MIN_OBJECT_SIZE and anchors right edge at 180
    const westClamp = resizeRotatedBox(box, 'w', 200, 0, false)
    expect(westClamp.width).toBe(MIN_OBJECT_SIZE)
    expect(westClamp.x + westClamp.width).toBeCloseTo(180, 6)
    expect(westClamp.y).toBe(120)

    // Top-left proportional corner resize keeps bottom-right corner anchored at (180, 160)
    const nwLocked = resizeRotatedBox(box, 'nw', -40, -5, true)
    expect(nwLocked.width / nwLocked.height).toBeCloseTo(2, 6)
    expect(nwLocked.x + nwLocked.width).toBeCloseTo(180, 6)
    expect(nwLocked.y + nwLocked.height).toBeCloseTo(160, 6)
  })

  it('resizes rotated boxes in local coordinates without drift or shear', () => {
    const box: TransformBox = { x: 100, y: 100, width: 60, height: 30, rotation: 35 }
    const beforeCorners = getOuterCorners(box)
    // Drag SE corner (+1, +1) -> NW corner (index 0) must stay fixed in world coordinates
    const resized = resizeRotatedBox(box, 'se', 18, -7, false)
    const afterCorners = getOuterCorners(resized)
    expect(afterCorners[0].x).toBeCloseTo(beforeCorners[0].x, 6)
    expect(afterCorners[0].y).toBeCloseTo(beforeCorners[0].y, 6)
    expect(resized.rotation).toBe(35)

    // Numeric top-left W/H resize also anchors rotated NW corner
    const numeric = resizeBoxTopLeft(box, 90, 40, true, 'width')
    expect(numeric.width).toBe(90)
    expect(numeric.height).toBeCloseTo(45, 6)
    const numCorners = getOuterCorners(numeric)
    expect(numCorners[0].x).toBeCloseTo(beforeCorners[0].x, 6)
    expect(numCorners[0].y).toBeCloseTo(beforeCorners[0].y, 6)
  })

  it('rotates around pivot and maps pointer vectors to angles', () => {
    expect(pointerToRotationAngle({ x: 100, y: 100 }, { x: 100, y: 50 })).toBe(0)
    expect(pointerToRotationAngle({ x: 100, y: 100 }, { x: 150, y: 100 })).toBe(90)
    expect(pointerToRotationAngle({ x: 100, y: 100 }, { x: 50, y: 100 })).toBe(-90)

    const box: TransformBox = { x: 110, y: 90, width: 20, height: 20, rotation: 0 }
    const pivot = { x: 100, y: 100 }
    const rotated = rotateBoxAroundPivot(box, pivot, 90)
    const center = boxCenter(rotated)
    expect(center.x).toBeCloseTo(100, 6)
    expect(center.y).toBeCloseTo(120, 6)
    expect(rotated.rotation).toBe(90)
  })

  it('checks rotated bounding boxes, stroke extents and SAT blocked annotation overlap', () => {
    // Stroke extent pushing outside left boundary fails
    expect(fitsBox(pageGeom, { x: 1, y: 50, width: 40, height: 20, rotation: 0 }, 2)).toBe(false)
    expect(fitsBox(pageGeom, { x: 2, y: 50, width: 40, height: 20, rotation: 0 }, 2)).toBe(true)

    // Rotated box whose corner touches blocked [200..260, 200..260] fails, while separated box passes
    const nearBlocked: TransformBox = { x: 145, y: 175, width: 60, height: 20, rotation: 45 }
    const aabb = getRotatedAabb(nearBlocked)
    expect(aabb.maxX).toBeGreaterThan(180)
    expect(fitsBox(pageGeom, { x: 150, y: 205, width: 48, height: 20, rotation: 0 })).toBe(true)
    expect(fitsBox(pageGeom, { x: 155, y: 205, width: 48, height: 20, rotation: 0 })).toBe(false)
  })

  it('rotates resize cursors and snaps AABB to page center and siblings', () => {
    expect(resizeCursorForHandle('n', 0)).toBe('ns-resize')
    expect(resizeCursorForHandle('n', 90)).toBe('ew-resize')
    expect(resizeCursorForHandle('n', 45)).toBe('nesw-resize')

    const snap = snapAabbMove(
      { minX: 222, minY: 48, maxX: 282, maxY: 78, width: 60, height: 30 },
      { width: 500, height: 700 },
      [{ minX: 40, minY: 50, maxX: 90, maxY: 80, width: 50, height: 30 }],
      5,
    )
    // Center X 252 snaps to page center 250 (-2), Top Y 48 snaps to sibling top Y 50 (+2)
    expect(snap.dx).toBeCloseTo(-2, 6)
    expect(snap.dy).toBeCloseTo(2, 6)
    expect(snap.guides).toHaveLength(2)
  })
})
