import { describe, expect, it } from 'vitest'
import {
  buildFreehandFromPoints,
  freehandCenterCubicPath,
  MAX_POINTS_PER_STROKE,
  simplifyInkPoints,
} from './ink'

describe('ink (freehand simplification & smooth Bézier geometry)', () => {
  it('simplifies collinear and dense strokes bounded to MAX_POINTS_PER_STROKE', () => {
    const collinear = Array.from({ length: 40 }, (_, i) => ({ x: 10 + i * 2, y: 20 + i }))
    const simplifiedCollinear = simplifyInkPoints(collinear, 0.8)
    expect(simplifiedCollinear).toEqual([
      { x: 10, y: 20 },
      { x: 88, y: 59 },
    ])

    // Sine wave with 800 points must adaptively simplify below MAX_POINTS_PER_STROKE
    const denseWave = Array.from({ length: 800 }, (_, i) => ({
      x: 10 + i * 0.4,
      y: 100 + Math.sin(i * 0.15) * 30,
    }))
    const bounded = simplifyInkPoints(denseWave)
    expect(bounded.length).toBeGreaterThanOrEqual(4)
    expect(bounded.length).toBeLessThanOrEqual(MAX_POINTS_PER_STROKE)
  })

  it('rejects tiny tap noise and builds normalized [0..1] object boxes and smooth cubic Béziers', () => {
    // Sub-2pt tap produces null
    expect(
      buildFreehandFromPoints([
        { x: 50, y: 50 },
        { x: 50.5, y: 50.4 },
      ]),
    ).toBeNull()

    const built = buildFreehandFromPoints([
      { x: 20, y: 40 },
      { x: 60, y: 80 },
      { x: 120, y: 50 },
    ])
    expect(built).not.toBeNull()
    expect(built!.x).toBe(20)
    expect(built!.y).toBe(40)
    expect(built!.width).toBe(100)
    expect(built!.height).toBe(40)
    expect(built!.points.length % 2).toBe(0)
    for (const v of built!.points) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(1)
    }

    const cubic = freehandCenterCubicPath(built!.width, built!.height, built!.points)
    expect(cubic).not.toBeNull()
    expect(cubic!.start).toEqual({ x: -50, y: -20 })
    expect(cubic!.cubics.length).toBeGreaterThanOrEqual(1)
    for (const seg of cubic!.cubics) {
      expect(Number.isFinite(seg.cp1.x)).toBe(true)
      expect(Number.isFinite(seg.cp1.y)).toBe(true)
      expect(Number.isFinite(seg.cp2.x)).toBe(true)
      expect(Number.isFinite(seg.cp2.y)).toBe(true)
      expect(Number.isFinite(seg.end.x)).toBe(true)
      expect(Number.isFinite(seg.end.y)).toBe(true)
    }
  })
})
