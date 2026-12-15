import {
  fitsBox,
  getRotatedAabb,
  MAX_STROKE_WIDTH,
  MIN_OBJECT_SIZE,
  MIN_OPACITY,
  normalizeAngle,
  type Aabb,
  type TransformBox,
} from './geometry'

export const inputLimit = 16 * 1024 * 1024
export const width = 48
export const height = 28
export const colors = { blue: '#2556cb', orange: '#dc5323' }
export const MAX_OBJECTS_PER_PAGE = 64
export const MAX_GROUPS_PER_PAGE = 32
export const MAX_SCENE_BYTES = 512 * 1024

export type Point = { x: number; y: number }
export type V1Rectangle = Point & { id: string; fill: keyof typeof colors }
export type V1Scene = { page: number; id: string; objects: V1Rectangle[] }

export type RectObject = TransformBox & {
  id: string
  type: 'rect'
  aspectLocked: boolean
  fillEnabled: boolean
  fillColor: string
  strokeEnabled: boolean
  strokeColor: string
  strokeWidth: number
  opacity: number
  groupId?: string
}

export type GroupRecord = {
  id: string
  parentId?: string
  rotation: number
}

export type PageScene = {
  page: number
  objects: RectObject[]
  groups: GroupRecord[]
}

export type Scene = {
  id: string
  pages: PageScene[]
}

export type Geometry = {
  width: number
  height: number
  rotation: number
  unit: number
  crop: number[]
  blocked: number[][]
}

export type OpenResult = {
  pages: Geometry[]
  scene: Scene | null
  background?: Uint8Array
  readonlyPages?: number[]
}

export type EditorRequest = { buffer: Uint8Array; scene: Scene | V1Scene; plain: boolean }

export function check(
  value: unknown,
  message = 'The PDF or its editing information has changed or is unsupported.',
): asserts value {
  if (!value) throw new Error(message)
}

export const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)

export const validHexColor = (c: unknown): c is string =>
  typeof c === 'string' && /^#[0-9a-f]{6}$/.test(c)

export function createRect(id: string, x: number, y: number, fillColor = colors.blue): RectObject {
  return {
    id,
    type: 'rect',
    x,
    y,
    width,
    height,
    rotation: 0,
    aspectLocked: false,
    fillEnabled: true,
    fillColor,
    strokeEnabled: false,
    strokeColor: '#172554',
    strokeWidth: 2,
    opacity: 1,
  }
}

export function fromV1Scene(v1: V1Scene): Scene {
  return {
    id: v1.id,
    pages: v1.objects.length
      ? [
          {
            page: v1.page,
            objects: v1.objects.map((o) => createRect(o.id, o.x, o.y, colors[o.fill])),
            groups: [],
          },
        ]
      : [],
  }
}

export function normalizeOpacity(value: number): number {
  if (!Number.isFinite(value)) return 1
  const clamped = Math.min(1, Math.max(MIN_OPACITY, value))
  return Math.round(clamped * 1000) / 1000
}

export function opacityGsPrefix(sceneId: string): string {
  return `xxIT_${sceneId.slice(0, 6)}_`
}

export function opacityGsName(opacity: number, sceneId?: string): string | null {
  const norm = normalizeOpacity(opacity)
  if (norm >= 1) return null
  const prefixStr = sceneId ? opacityGsPrefix(sceneId) : 'xxIT_GS_'
  return `${prefixStr}${Math.round(norm * 1000)}`
}

export function pageOpacities(objects: RectObject[]): number[] {
  const set = new Set<number>()
  for (const o of objects) {
    const norm = normalizeOpacity(o.opacity)
    if (norm < 1) set.add(Math.round(norm * 1000))
  }
  return [...set].sort((a, b) => a - b)
}

export function objectStrokePad(obj: Pick<RectObject, 'strokeEnabled' | 'strokeWidth'>): number {
  return obj.strokeEnabled ? obj.strokeWidth / 2 : 0
}

export function objectAabb(obj: RectObject): Aabb {
  return getRotatedAabb(obj, objectStrokePad(obj))
}

export function fits(g: Geometry, item: Point | RectObject): boolean {
  if ('width' in item) {
    return fitsBox(g, item, objectStrokePad(item))
  }
  return fitsBox(g, { x: item.x, y: item.y, width, height, rotation: 0 }, 0)
}

export function validateV1Scene(scene: V1Scene, g: Geometry) {
  const ids = new Set([scene.id])
  check(validId(scene.id) && Number.isInteger(scene.page) && Array.isArray(scene.objects) && scene.objects.length <= 2)
  for (const item of scene.objects) {
    check(Object.keys(item).sort().join() === 'fill,id,x,y' && validId(item.id) && !ids.has(item.id))
    ids.add(item.id)
    check((item.fill === 'orange' || item.fill === 'blue') && Number.isFinite(item.x) && Number.isFinite(item.y))
    check(fits(g, item), 'Keep rectangles inside the page and clear of links, annotations and form fields.')
  }
}

const RECT_REQUIRED_KEYS = [
  'aspectLocked',
  'fillColor',
  'fillEnabled',
  'height',
  'id',
  'opacity',
  'rotation',
  'strokeColor',
  'strokeEnabled',
  'strokeWidth',
  'type',
  'width',
  'x',
  'y',
]

export function validatePageScene(
  pageScene: PageScene,
  g: Geometry,
  seenIds: Set<string>,
  requireNonEmptyObjects = false,
) {
  check(Number.isInteger(pageScene.page) && pageScene.page >= 0)
  check(Array.isArray(pageScene.objects) && pageScene.objects.length <= MAX_OBJECTS_PER_PAGE)
  check(Array.isArray(pageScene.groups) && pageScene.groups.length <= MAX_GROUPS_PER_PAGE)
  if (requireNonEmptyObjects) check(pageScene.objects.length > 0)

  const pageGroupMap = new Map<string, GroupRecord>()
  const childCount = new Map<string, number>()

  for (const grp of pageScene.groups) {
    const keys = Object.keys(grp).sort()
    const allowed = keys.join() === 'id,rotation' || keys.join() === 'id,parentId,rotation'
    check(allowed && validId(grp.id) && !seenIds.has(grp.id))
    seenIds.add(grp.id)
    check(Number.isFinite(grp.rotation) && Math.abs(normalizeAngle(grp.rotation) - grp.rotation) < 1e-6)
    pageGroupMap.set(grp.id, grp)
    childCount.set(grp.id, 0)
  }

  for (const grp of pageScene.groups) {
    if (grp.parentId !== undefined) {
      check(grp.parentId !== grp.id, 'Cyclic group hierarchy is unsupported.')
      check(validId(grp.parentId) && pageGroupMap.has(grp.parentId))
      const visited = new Set<string>([grp.id])
      let cur: string | undefined = grp.parentId
      while (cur) {
        check(!visited.has(cur), 'Cyclic group hierarchy is unsupported.')
        visited.add(cur)
        cur = pageGroupMap.get(cur)?.parentId
      }
      childCount.set(grp.parentId, (childCount.get(grp.parentId) ?? 0) + 1)
    }
  }

  for (const item of pageScene.objects) {
    const keys = Object.keys(item).filter((k) => item[k as keyof RectObject] !== undefined).sort()
    const withoutGroup = keys.filter((k) => k !== 'groupId')
    check(withoutGroup.join() === RECT_REQUIRED_KEYS.join())
    check(validId(item.id) && !seenIds.has(item.id))
    seenIds.add(item.id)
    check(item.type === 'rect')
    check(
      Number.isFinite(item.x) &&
        Number.isFinite(item.y) &&
        Number.isFinite(item.width) &&
        Number.isFinite(item.height) &&
        Number.isFinite(item.rotation) &&
        item.width >= MIN_OBJECT_SIZE - 1e-6 &&
        item.height >= MIN_OBJECT_SIZE - 1e-6 &&
        Math.abs(normalizeAngle(item.rotation) - item.rotation) < 1e-6,
    )
    check(typeof item.aspectLocked === 'boolean')
    check(typeof item.fillEnabled === 'boolean' && validHexColor(item.fillColor))
    check(typeof item.strokeEnabled === 'boolean' && validHexColor(item.strokeColor))
    check(
      Number.isFinite(item.strokeWidth) &&
        item.strokeWidth >= 0.5 - 1e-6 &&
        item.strokeWidth <= MAX_STROKE_WIDTH + 1e-6,
    )
    check(
      Number.isFinite(item.opacity) &&
        item.opacity >= MIN_OPACITY - 1e-6 &&
        item.opacity <= 1 &&
        Math.abs(normalizeOpacity(item.opacity) - item.opacity) < 1e-6,
    )
    check(item.fillEnabled || item.strokeEnabled, 'Objects must keep fill or stroke enabled.')
    if (item.groupId !== undefined) {
      check(validId(item.groupId) && pageGroupMap.has(item.groupId))
      childCount.set(item.groupId, (childCount.get(item.groupId) ?? 0) + 1)
    }
    check(
      fits(g, item),
      'Keep objects inside the page and clear of links, annotations and form fields.',
    )
  }

  for (const [, count] of childCount) {
    check(count >= 2, 'Groups must contain at least two items.')
  }
}

export function validateScene(scene: Scene, pages: Geometry[]) {
  check(validId(scene.id) && Array.isArray(scene.pages))
  const seenIds = new Set<string>([scene.id])
  const seenPages = new Set<number>()
  for (const pageScene of scene.pages) {
    check(!seenPages.has(pageScene.page) && pageScene.page >= 0 && pageScene.page < pages.length)
    seenPages.add(pageScene.page)
    validatePageScene(pageScene, pages[pageScene.page], seenIds)
  }
}

export function toDisplay(g: Geometry, x: number, y: number): Point {
  const [l, b, r, t] = g.crop
  const u = g.unit
  switch (g.rotation) {
    case 90:
      return { x: (y - b) * u, y: (x - l) * u }
    case 180:
      return { x: (r - x) * u, y: (y - b) * u }
    case 270:
      return { x: (t - y) * u, y: (r - x) * u }
    default:
      return { x: (x - l) * u, y: (t - y) * u }
  }
}

export function toPdf(g: Geometry, x: number, y: number) {
  const [l, b, r, t] = g.crop
  x /= g.unit
  y /= g.unit
  switch (g.rotation) {
    case 90:
      return [l + y, b + x]
    case 180:
      return [r - x, b + y]
    case 270:
      return [r - y, t - x]
    default:
      return [l + x, t - y]
  }
}

export const prefix = 'q\n'

const decimal = (n: number) => {
  const fixed = Number(n.toFixed(9))
  const s = String(fixed)
  return s.includes('e') ? n.toFixed(9) : s === '-0' ? '0' : s
}

const hexRgb = (hex: string) =>
  hex
    .slice(1)
    .match(/../g)!
    .map((v) => decimal(parseInt(v, 16) / 255))
    .join(' ')

/** Legacy v1 stream serializer used solely to verify unmodified Phase 1 /Phase 2A PDFs. */
export function artworkV1(g: Geometry, objects: V1Rectangle[]) {
  return (
    '\nn Q\n' +
    objects
      .map(({ x, y, fill }) => {
        const [a, b] = toPdf(g, x, y)
        const [c, d] = toPdf(g, x + width, y + height)
        const rect = [Math.min(a, c), Math.min(b, d), Math.abs(a - c), Math.abs(b - d)]
        return 'q ' + hexRgb(colors[fill]) + ' rg ' + rect.map(decimal).join(' ') + ' re f Q\n'
      })
      .join('')
  )
}

/** Compile normalized transformed rectangles into an isolated PDF overlay content stream. */
export function artwork(g: Geometry, objects: RectObject[], sceneId?: string) {
  const [e, f] = toPdf(g, 0, 0)
  const [pxX, pyX] = toPdf(g, 1, 0)
  const [pxY, pyY] = toPdf(g, 0, 1)
  const cx0 = pxX - e
  const cy0 = pyX - f
  const dx0 = pxY - e
  const dy0 = pyY - f

  return (
    '\nn Q\n' +
    objects
      .map((obj) => {
        const rad = (obj.rotation * Math.PI) / 180
        const cos = Math.cos(rad)
        const sin = Math.sin(rad)
        const centerX = obj.x + obj.width / 2
        const centerY = obj.y + obj.height / 2

        const a = cos * cx0 + sin * dx0
        const b = cos * cy0 + sin * dy0
        const c = -sin * cx0 + cos * dx0
        const d = -sin * cy0 + cos * dy0
        const tx = centerX * cx0 + centerY * dx0 + e
        const ty = centerX * cy0 + centerY * dy0 + f

        const parts = ['q']
        const gs = opacityGsName(obj.opacity, sceneId)
        if (gs) parts.push(`/${gs} gs`)
        parts.push(`${[a, b, c, d, tx, ty].map(decimal).join(' ')} cm`)
        if (obj.fillEnabled) parts.push(`${hexRgb(obj.fillColor)} rg`)
        if (obj.strokeEnabled) {
          parts.push(`${hexRgb(obj.strokeColor)} RG ${decimal(obj.strokeWidth)} w 0 j 0 J`)
        }
        const hw = obj.width / 2
        const hh = obj.height / 2
        const op = obj.fillEnabled && obj.strokeEnabled ? 'B' : obj.fillEnabled ? 'f' : 'S'
        parts.push(`${[decimal(-hw), decimal(-hh), decimal(obj.width), decimal(obj.height)].join(' ')} re ${op} Q`)
        return parts.join(' ') + '\n'
      })
      .join('')
  )
}
