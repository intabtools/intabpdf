import { MIN_OBJECT_SIZE } from './geometry'

export const MAX_POINTS_PER_STROKE = 256

export type InkPoint = { x: number; y: number }

function perpendicularDistance(pt: InkPoint, start: InkPoint, end: InkPoint): number {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const lenSq = dx * dx + dy * dy
  if (lenSq <= 1e-12) return Math.hypot(pt.x - start.x, pt.y - start.y)
  return Math.abs(dy * pt.x - dx * pt.y + end.x * start.y - end.y * start.x) / Math.sqrt(lenSq)
}

function rdpPass(points: InkPoint[], epsilon: number): InkPoint[] {
  if (points.length <= 2) return points
  const keep = new Uint8Array(points.length)
  keep[0] = 1
  keep[points.length - 1] = 1
  const stack: [number, number][] = [[0, points.length - 1]]

  while (stack.length > 0) {
    const [first, last] = stack.pop()!
    let maxDist = 0
    let split = -1
    for (let i = first + 1; i < last; i++) {
      const dist = perpendicularDistance(points[i], points[first], points[last])
      if (dist > maxDist) {
        maxDist = dist
        split = i
      }
    }
    if (split > 0 && maxDist > epsilon) {
      keep[split] = 1
      stack.push([first, split], [split, last])
    }
  }

  const out: InkPoint[] = []
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push(points[i])
  }
  return out
}

/**
 * Simplify freehand pointer samples with Ramer-Douglas-Peucker while guaranteeing bounded point count
 * so dense scribbles remain smooth without exceeding serialized scene limits.
 */
export function simplifyInkPoints(points: InkPoint[], tolerance = 1.0): InkPoint[] {
  if (points.length <= 2) return points.slice()
  let eps = tolerance
  let simplified = rdpPass(points, eps)
  while (simplified.length > MAX_POINTS_PER_STROKE && eps < 64) {
    eps *= 1.5
    simplified = rdpPass(points, eps)
  }
  if (simplified.length <= MAX_POINTS_PER_STROKE) return simplified

  // Uniformly decimate if an extreme path still exceeds hard point budget after epsilon escalation.
  const capped: InkPoint[] = [simplified[0]]
  const step = (simplified.length - 1) / (MAX_POINTS_PER_STROKE - 1)
  for (let i = 1; i < MAX_POINTS_PER_STROKE - 1; i++) {
    capped.push(simplified[Math.round(i * step)])
  }
  capped.push(simplified[simplified.length - 1])
  return capped
}

/**
 * Convert raw display-coordinate samples into a normalized bounding box + local [0..1] point list.
 * Returns null if the gesture produced no meaningful movement (single-tap noise).
 */
export function buildFreehandFromPoints(
  rawPoints: InkPoint[],
): { x: number; y: number; width: number; height: number; points: number[] } | null {
  if (rawPoints.length < 2) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of rawPoints) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  const span = Math.hypot(maxX - minX, maxY - minY)
  if (span < 2) return null

  const simplified = simplifyInkPoints(rawPoints)
  if (simplified.length < 2) return null

  let width = maxX - minX
  let height = maxY - minY
  let x = minX
  let y = minY
  if (width < MIN_OBJECT_SIZE) {
    const cx = (minX + maxX) / 2
    width = MIN_OBJECT_SIZE
    x = cx - width / 2
  }
  if (height < MIN_OBJECT_SIZE) {
    const cy = (minY + maxY) / 2
    height = MIN_OBJECT_SIZE
    y = cy - height / 2
  }

  const norm: number[] = []
  const round = (n: number) => Number(Math.min(1, Math.max(0, n)).toFixed(6))
  for (const p of simplified) {
    norm.push(round((p.x - x) / width), round((p.y - y) / height))
  }
  return { x, y, width, height, points: norm }
}

export type CubicSegment = {
  cp1: InkPoint
  cp2: InkPoint
  end: InkPoint
}

/**
 * Generate smooth midpoint cubic Bézier segments centered around (0, 0) for both SVG preview and
 * PDF stream output so curves remain consistent across browser and exported viewers.
 */
export function freehandCenterCubicPath(
  width: number,
  height: number,
  flatPoints: number[],
): { start: InkPoint; cubics: CubicSegment[] } | null {
  if (flatPoints.length < 4 || flatPoints.length % 2 !== 0) return null
  const hw = width / 2
  const hh = height / 2
  const pts: InkPoint[] = []
  for (let i = 0; i < flatPoints.length; i += 2) {
    pts.push({
      x: flatPoints[i] * width - hw,
      y: flatPoints[i + 1] * height - hh,
    })
  }

  const start = pts[0]
  const cubics: CubicSegment[] = []
  if (pts.length === 2) {
    const end = pts[1]
    cubics.push({
      cp1: { x: start.x + (end.x - start.x) / 3, y: start.y + (end.y - start.y) / 3 },
      cp2: { x: start.x + ((end.x - start.x) * 2) / 3, y: start.y + ((end.y - start.y) * 2) / 3 },
      end,
    })
    return { start, cubics }
  }

  let cur = start
  for (let i = 1; i < pts.length - 1; i++) {
    const ctrl = pts[i]
    const next = { x: (ctrl.x + pts[i + 1].x) / 2, y: (ctrl.y + pts[i + 1].y) / 2 }
    cubics.push({
      cp1: { x: cur.x + (2 / 3) * (ctrl.x - cur.x), y: cur.y + (2 / 3) * (ctrl.y - cur.y) },
      cp2: { x: next.x + (2 / 3) * (ctrl.x - next.x), y: next.y + (2 / 3) * (ctrl.y - next.y) },
      end: next,
    })
    cur = next
  }
  const tailCtrl = pts[pts.length - 2]
  const finalPt = pts[pts.length - 1]
  cubics.push({
    cp1: { x: cur.x + (2 / 3) * (tailCtrl.x - cur.x), y: cur.y + (2 / 3) * (tailCtrl.y - cur.y) },
    cp2: { x: finalPt.x + (2 / 3) * (tailCtrl.x - finalPt.x), y: finalPt.y + (2 / 3) * (tailCtrl.y - finalPt.y) },
    end: finalPt,
  })

  return { start, cubics }
}
