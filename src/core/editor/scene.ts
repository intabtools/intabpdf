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
import { symbolLabels, symbolPath, type SymbolKind } from './symbols'
import { freehandCenterCubicPath, MAX_POINTS_PER_STROKE } from './ink'
import {
  findUnsupportedTextChars,
  fontFaceCode,
  fontResourceName,
  layoutTextBox,
  MAX_FONT_SIZE,
  MAX_LINE_HEIGHT,
  MAX_TEXT_LENGTH,
  MIN_FONT_SIZE,
  MIN_LINE_HEIGHT,
  normalizeTextContent,
  STANDARD_FONT_FAMILIES,
  TEXT_ALIGNS,
  type FontFaceCode,
  type StandardFontFamily,
  type TextAlign,
} from './textLayout'

export { inputLimit, MAX_SCENE_BYTES } from './limits'
export const width = 48
export const height = 28
export const colors = { blue: '#2556cb', orange: '#dc5323' }
export const MAX_OBJECTS_PER_PAGE = 64
export const MAX_GROUPS_PER_PAGE = 32
export const ELLIPSE_KAPPA = 0.5522847498

export type Point = { x: number; y: number }
export type V1Rectangle = Point & { id: string; fill: keyof typeof colors }
export type V1Scene = { page: number; id: string; objects: V1Rectangle[] }

type SceneObjectBase = TransformBox & {
  id: string
  opacity: number
  groupId?: string
}

export type RectObject = SceneObjectBase & {
  type: 'rect'
  aspectLocked: boolean
  fillEnabled: boolean
  fillColor: string
  strokeEnabled: boolean
  strokeOpacity?: number
  strokeColor: string
  strokeWidth: number
}

export type EllipseObject = SceneObjectBase & {
  type: 'ellipse'
  aspectLocked: boolean
  fillEnabled: boolean
  fillColor: string
  strokeEnabled: boolean
  strokeOpacity?: number
  strokeColor: string
  strokeWidth: number
}

export type LineObject = SceneObjectBase & {
  type: 'line'
  aspectLocked: boolean
  strokeColor: string
  strokeWidth: number
}

export type ArrowObject = SceneObjectBase & {
  type: 'arrow'
  aspectLocked: boolean
  strokeColor: string
  strokeWidth: number
  headStart: boolean
  headEnd: boolean
}

export type FreehandObject = SceneObjectBase & {
  type: 'freehand'
  aspectLocked: boolean
  strokeColor: string
  strokeWidth: number
  points: number[]
}

export type TextObject = SceneObjectBase & {
  type: 'text'
  text: string
  fontFamily: StandardFontFamily
  fontSize: number
  color: string
  bold: boolean
  italic: boolean
  underline: boolean
  strikeThrough: boolean
  align: TextAlign
  letterSpacing?: number
  lineHeight: number
  outlineEnabled?: boolean
  outlineColor?: string
  outlineWidth?: number
  outlineOpacity?: number
}

export const MIN_CROP_SPAN = 0.02

export type ImageCrop = {
  left: number
  top: number
  right: number
  bottom: number
}

export function normalizeCrop(crop: ImageCrop): ImageCrop {
  const round = (v: number) => Math.round(v * 1e4) / 1e4
  return {
    left: round(crop.left),
    top: round(crop.top),
    right: round(crop.right),
    bottom: round(crop.bottom),
  }
}

export function isDefaultCrop(crop?: ImageCrop): boolean {
  if (!crop) return true
  return (
    Math.abs(crop.left) <= 1e-6 &&
    Math.abs(crop.top) <= 1e-6 &&
    Math.abs(crop.right) <= 1e-6 &&
    Math.abs(crop.bottom) <= 1e-6
  )
}

export function validImageCrop(value: unknown): value is ImageCrop {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const rec = value as Record<string, unknown>
  if (Object.keys(rec).sort().join() !== 'bottom,left,right,top') return false
  const { left, top, right, bottom } = rec
  if (
    typeof left !== 'number' ||
    typeof top !== 'number' ||
    typeof right !== 'number' ||
    typeof bottom !== 'number'
  ) {
    return false
  }
  if (![left, top, right, bottom].every((n) => Number.isFinite(n) && n >= 0 && n < 1)) {
    return false
  }
  if (left + right > 1 - MIN_CROP_SPAN + 1e-6 || top + bottom > 1 - MIN_CROP_SPAN + 1e-6) {
    return false
  }
  return true
}

/** Visible width/height fractions after applying an optional normalized image crop. */
export function cropVisibleSpan(crop?: ImageCrop): { vw: number; vh: number } {
  if (!crop) return { vw: 1, vh: 1 }
  return {
    vw: Math.max(MIN_CROP_SPAN, 1 - crop.left - crop.right),
    vh: Math.max(MIN_CROP_SPAN, 1 - crop.top - crop.bottom),
  }
}

export type ImageObject = SceneObjectBase & {
  type: 'image'
  asset: string
  signature: boolean
  aspectLocked: boolean
  crop?: ImageCrop
}

export type SymbolObject = Omit<LineObject, 'type'> & { type: 'symbol'; symbol: SymbolKind }

export type SceneObject =
  | SymbolObject
  | ImageObject
  | RectObject
  | EllipseObject
  | LineObject
  | ArrowObject
  | FreehandObject
  | TextObject

export type SceneObjectType = SceneObject['type']

export type GroupRecord = {
  id: string
  parentId?: string
  rotation: number
}

export type PageScene = {
  page: number
  objects: SceneObject[]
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
  assets?: import('./assets').ImageAsset[]
  background?: Uint8Array
  readonlyPages?: number[]
}

export type EditorRequest = { assets?: import('./assets').ImageAsset[]; buffer: Uint8Array; scene: Scene | V1Scene; plain: boolean }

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

export function createEllipse(id: string, x: number, y: number, fillColor = colors.blue): EllipseObject {
  return {
    id,
    type: 'ellipse',
    x,
    y,
    width: 64,
    height: 44,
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

export function createLine(
  id: string,
  x: number,
  y: number,
  strokeColor = colors.blue,
  lineWidth = 96,
): LineObject {
  return {
    id,
    type: 'line',
    x,
    y,
    width: Math.max(MIN_OBJECT_SIZE, lineWidth),
    height: 16,
    rotation: 0,
    aspectLocked: false,
    strokeColor,
    strokeWidth: 2.5,
    opacity: 1,
  }
}

export function createArrow(
  id: string,
  x: number,
  y: number,
  strokeColor = colors.blue,
  lineWidth = 104,
): ArrowObject {
  return {
    id,
    type: 'arrow',
    x,
    y,
    width: Math.max(MIN_OBJECT_SIZE, lineWidth),
    height: 16,
    rotation: 0,
    aspectLocked: false,
    strokeColor,
    strokeWidth: 2.5,
    headStart: false,
    headEnd: true,
    opacity: 1,
  }
}

export function createFreehand(
  id: string,
  box: { x: number; y: number; width: number; height: number; points: number[] },
  strokeColor = colors.blue,
  strokeWidth = 2.5,
  opacity = 1,
): FreehandObject {
  return {
    id,
    type: 'freehand',
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    rotation: 0,
    aspectLocked: false,
    strokeColor,
    strokeWidth,
    points: box.points,
    opacity,
  }
}

export function createTextBox(
  id: string,
  x: number,
  y: number,
  text = 'Text',
  color = '#111827',
): TextObject {
  return {
    id,
    type: 'text',
    x,
    y,
    width: 140,
    height: 36,
    rotation: 0,
    text,
    fontFamily: 'helvetica',
    fontSize: 14,
    color,
    bold: false,
    italic: false,
    underline: false,
    strikeThrough: false,
    align: 'left',
    lineHeight: 1.25,
    opacity: 1,
  }
}

export function cloneSceneObject<T extends SceneObject>(obj: T): T {
  const cloned = { ...obj }
  if (cloned.type === 'freehand') {
    cloned.points = cloned.points.slice()
  }
  if (cloned.type === 'image' && cloned.crop) {
    cloned.crop = { ...cloned.crop }
  }
  return cloned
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

// Legacy shapes use the same alpha for both paints. Preserve the original
// resource name and artwork bytes for verification of existing documents.
export type PaintOpacity = { key: string; fill: number; stroke: number }

function paintOpacity(obj: SceneObject): PaintOpacity | null {
  const fill = normalizeOpacity(obj.opacity)
  const stroke = 'strokeOpacity' in obj
    ? normalizeOpacity(obj.strokeOpacity ?? fill)
    : obj.type === 'text' && obj.outlineEnabled && obj.outlineOpacity !== undefined
      ? normalizeOpacity(obj.outlineOpacity)
      : fill
  if (fill === 1 && stroke === 1) return null
  // Stay inside the existing numeric resource namespace. Each independent
  // alpha gets four digits (0050–1000), disjoint from legacy single values.
  const milli = (value: number) => String(Math.round(value * 1000))
  const key = fill === stroke ? milli(fill) : milli(fill).padStart(4, '0') + milli(stroke).padStart(4, '0')
  return { key, fill, stroke }
}

export function pageOpacities(objects: SceneObject[]): PaintOpacity[] {
  const states = new Map<string, PaintOpacity>()
  for (const obj of objects) {
    const state = paintOpacity(obj)
    if (state) states.set(state.key, state)
  }
  return [...states.values()].sort((a, b) => a.fill - b.fill || a.stroke - b.stroke)
}

export function pageFontFaces(objects: SceneObject[]): FontFaceCode[] {
  const set = new Set<FontFaceCode>()
  for (const o of objects) {
    if (o.type !== 'text') continue
    set.add(fontFaceCode(o.fontFamily, o.bold, o.italic))
  }
  return [...set].sort()
}

export function arrowHeadMetrics(strokeWidth: number) {
  const length = Math.max(8, strokeWidth * 3.2)
  const halfWidth = Math.max(5, strokeWidth * 1.9)
  return { length, halfWidth }
}

export function objectStrokePad(obj: SceneObject): number {
  switch (obj.type) {
    case 'rect':
    case 'ellipse':
      return obj.strokeEnabled ? obj.strokeWidth / 2 : 0
    case 'symbol':
    case 'freehand':
      return obj.strokeWidth / 2
    case 'line':
      return obj.strokeWidth / 2
    case 'arrow': {
      const { halfWidth } = arrowHeadMetrics(obj.strokeWidth)
      return Math.max(obj.strokeWidth / 2, Math.max(0, halfWidth - obj.height / 2 + 0.5))
    }
    case 'image':
      return 0
    case 'text':
      return obj.outlineEnabled ? (obj.outlineWidth ?? 1) / 2 : 0
  }
}

export function objectAabb(obj: SceneObject): Aabb {
  return getRotatedAabb(obj, objectStrokePad(obj))
}

export function fits(g: Geometry, item: Point | SceneObject): boolean {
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

const CLOSED_SHAPE_KEYS =
  'aspectLocked,fillColor,fillEnabled,height,id,opacity,rotation,strokeColor,strokeEnabled,strokeWidth,type,width,x,y'
const LINE_KEYS =
  'aspectLocked,height,id,opacity,rotation,strokeColor,strokeWidth,type,width,x,y'
const ARROW_KEYS =
  'aspectLocked,headEnd,headStart,height,id,opacity,rotation,strokeColor,strokeWidth,type,width,x,y'
const FREEHAND_KEYS =
  'aspectLocked,height,id,opacity,points,rotation,strokeColor,strokeWidth,type,width,x,y'
const TEXT_KEYS =
  'align,bold,color,fontFamily,fontSize,height,id,italic,lineHeight,opacity,rotation,strikeThrough,text,type,underline,width,x,y'

export function validatePageScene(
  pageScene: PageScene,
  g: Geometry,
  seenIds: Set<string>,
  requireNonEmptyObjects = false,
  allowedTypes?: ReadonlySet<SceneObjectType>,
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
    check(item && typeof item === 'object' && !Array.isArray(item))
    const rawRec = item as unknown as Record<string, unknown>
    const keys = Object.keys(rawRec)
      .filter((k) => rawRec[k] !== undefined)
      .sort()
    const withoutGroup = keys.filter((k) => k !== 'groupId').join()

    check(validId(item.id) && !seenIds.has(item.id))
    seenIds.add(item.id)
    check(!allowedTypes || allowedTypes.has(item.type))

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
    check(
      Number.isFinite(item.opacity) &&
        item.opacity >= MIN_OPACITY - 1e-6 &&
        item.opacity <= 1 &&
        Math.abs(normalizeOpacity(item.opacity) - item.opacity) < 1e-6,
    )

    if (item.type === 'image') {
      check(keys.filter(k => k !== 'groupId' && k !== 'crop').join() === 'aspectLocked,asset,height,id,opacity,rotation,signature,type,width,x,y')
      check(typeof item.asset === 'string' && /^[0-9a-f]{64}$/.test(item.asset))
      check(typeof item.signature === 'boolean' && typeof item.aspectLocked === 'boolean')
      if (item.crop !== undefined) {
        check(validImageCrop(item.crop))
        const norm = normalizeCrop(item.crop)
        check(
          Math.abs(norm.left - item.crop.left) < 1e-6 &&
            Math.abs(norm.top - item.crop.top) < 1e-6 &&
            Math.abs(norm.right - item.crop.right) < 1e-6 &&
            Math.abs(norm.bottom - item.crop.bottom) < 1e-6 &&
            !isDefaultCrop(item.crop),
        )
      }
    } else if (item.type === 'rect' || item.type === 'ellipse') {
      check(keys.filter(k => k !== 'groupId' && k !== 'strokeOpacity').join() === CLOSED_SHAPE_KEYS)
      if (item.strokeOpacity !== undefined) {
        check(Number.isFinite(item.strokeOpacity) && item.strokeOpacity === normalizeOpacity(item.strokeOpacity))
      }
      check(typeof item.aspectLocked === 'boolean')
      check(typeof item.fillEnabled === 'boolean' && validHexColor(item.fillColor))
      check(typeof item.strokeEnabled === 'boolean' && validHexColor(item.strokeColor))
      check(
        Number.isFinite(item.strokeWidth) &&
          item.strokeWidth >= 0.5 - 1e-6 &&
          item.strokeWidth <= MAX_STROKE_WIDTH + 1e-6,
      )
      check(item.fillEnabled || item.strokeEnabled, 'Objects must keep fill or stroke enabled.')
    } else if (item.type === 'line' || item.type === 'symbol') {
      if (item.type === 'symbol') {
        check(withoutGroup === 'aspectLocked,height,id,opacity,rotation,strokeColor,strokeWidth,symbol,type,width,x,y')
        check(typeof item.symbol === 'string' && Object.hasOwn(symbolLabels, item.symbol))
      } else check(withoutGroup === LINE_KEYS)
      check(typeof item.aspectLocked === 'boolean')
      check(validHexColor(item.strokeColor))
      check(
        Number.isFinite(item.strokeWidth) &&
          item.strokeWidth >= 0.5 - 1e-6 &&
          item.strokeWidth <= MAX_STROKE_WIDTH + 1e-6,
      )
    } else if (item.type === 'arrow') {
      check(withoutGroup === ARROW_KEYS)
      check(typeof item.aspectLocked === 'boolean')
      check(typeof item.headStart === 'boolean' && typeof item.headEnd === 'boolean')
      check(validHexColor(item.strokeColor))
      check(
        Number.isFinite(item.strokeWidth) &&
          item.strokeWidth >= 0.5 - 1e-6 &&
          item.strokeWidth <= MAX_STROKE_WIDTH + 1e-6,
      )
    } else if (item.type === 'freehand') {
      check(withoutGroup === FREEHAND_KEYS)
      check(typeof item.aspectLocked === 'boolean')
      check(validHexColor(item.strokeColor))
      check(
        Number.isFinite(item.strokeWidth) &&
          item.strokeWidth >= 0.5 - 1e-6 &&
          item.strokeWidth <= MAX_STROKE_WIDTH + 1e-6,
      )
      check(
        Array.isArray(item.points) &&
          item.points.length >= 4 &&
          item.points.length <= MAX_POINTS_PER_STROKE * 2 &&
          item.points.length % 2 === 0 &&
          item.points.every((p) => Number.isFinite(p) && p >= 0 && p <= 1),
      )
    } else if (item.type === 'text') {
      const textBaseKeys = keys
        .filter((k) => !['groupId', 'outlineEnabled', 'outlineColor', 'outlineWidth', 'outlineOpacity'].includes(k))
        .join()
      if (item.letterSpacing !== undefined) {
        check(Number.isFinite(item.letterSpacing) && item.letterSpacing >= 0 && item.letterSpacing <= 12)
        check(textBaseKeys === TEXT_KEYS.replace('lineHeight', 'letterSpacing,lineHeight'))
      } else check(textBaseKeys === TEXT_KEYS)
      const hasOutlineField =
        item.outlineEnabled !== undefined ||
        item.outlineColor !== undefined ||
        item.outlineWidth !== undefined ||
        item.outlineOpacity !== undefined
      if (hasOutlineField) {
        check(item.outlineEnabled === true, 'Disabled text outline fields must be omitted.')
        check(validHexColor(item.outlineColor), 'Invalid text box outline color.')
        check(
          typeof item.outlineWidth === 'number' &&
            Number.isFinite(item.outlineWidth) &&
            item.outlineWidth >= 0.5 - 1e-6 &&
            item.outlineWidth <= MAX_STROKE_WIDTH + 1e-6,
          'Invalid text box outline width.',
        )
        if (item.outlineOpacity !== undefined) {
          check(
            typeof item.outlineOpacity === 'number' &&
              Number.isFinite(item.outlineOpacity) &&
              item.outlineOpacity >= MIN_OPACITY - 1e-6 &&
              item.outlineOpacity <= 1 &&
              Math.abs(normalizeOpacity(item.outlineOpacity) - item.outlineOpacity) < 1e-6,
            'Invalid text box outline opacity.',
          )
        }
      }
      check(
        typeof item.text === 'string' &&
          item.text.length >= 1 &&
          item.text.length <= MAX_TEXT_LENGTH &&
          normalizeTextContent(item.text) === item.text,
      )
      check(STANDARD_FONT_FAMILIES.includes(item.fontFamily))
      check(TEXT_ALIGNS.includes(item.align))
      check(
        typeof item.bold === 'boolean' &&
          typeof item.italic === 'boolean' &&
          typeof item.underline === 'boolean' &&
          typeof item.strikeThrough === 'boolean',
      )
      check(
        Number.isFinite(item.fontSize) &&
          item.fontSize >= MIN_FONT_SIZE - 1e-6 &&
          item.fontSize <= MAX_FONT_SIZE + 1e-6,
      )
      check(
        Number.isFinite(item.lineHeight) &&
          item.lineHeight >= MIN_LINE_HEIGHT - 1e-6 &&
          item.lineHeight <= MAX_LINE_HEIGHT + 1e-6,
      )
      check(validHexColor(item.color))
      check(
        findUnsupportedTextChars(item.text, item.fontFamily, item.bold, item.italic).length === 0,
        'Unsupported character in text box. The selected font cannot encode this text.',
      )
    } else {
      check(false)
    }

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

export function textBoxIssue(item: TextObject): string {
  if (!item.text.trim()) return 'Enter text or cancel the edit. To remove the box, delete it.'
  if (item.text.length > MAX_TEXT_LENGTH) return 'Use up to 4,096 characters per text box.'
  const [bad] = findUnsupportedTextChars(item.text, item.fontFamily, item.bold, item.italic)
  if (bad) return `Unsupported character U+${bad.codePoint.toString(16).toUpperCase().padStart(4, '0')} on line ${bad.line}. ${STANDARD_FONT_FAMILIES.includes(item.fontFamily) && item.fontFamily !== 'helvetica' && item.fontFamily !== 'times' && item.fontFamily !== 'courier' ? 'Use supported Latin, Greek or Cyrillic letters without combining marks.' : 'Use Latin text or choose an embedded open-source font (such as Liberation Sans, Noto Sans or DejaVu Sans) for Greek and Cyrillic.'}`
  return ''
}

export function textFits(item: TextObject) {
  return !textBoxIssue(item) && !layoutTextBox(item).overflows
}

export const textFitMessage = 'Text does not fit. Shorten it, widen the box or reduce the font size.'

export function validateScene(scene: Scene, pages: Geometry[]) {
  check(validId(scene.id) && Array.isArray(scene.pages))
  const seenIds = new Set<string>([scene.id])
  const seenPages = new Set<number>()
  for (const pageScene of scene.pages) {
    check(!seenPages.has(pageScene.page) && pageScene.page >= 0 && pageScene.page < pages.length)
    seenPages.add(pageScene.page)
    // Keep legacy overflows readable so the owner can repair them.
    for (const obj of pageScene.objects) {
      if (obj.type === 'text' && typeof obj.text === 'string') check(obj.text.trim(), 'Enter text or delete the empty box.')
    }
    validatePageScene(pageScene, pages[pageScene.page], seenIds)
    for (const obj of pageScene.objects) {
      if (obj.type === 'text') check(textFits(obj), textFitMessage)
    }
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

/** Legacy v1 stream serializer used solely to verify unmodified Phase 1 / Phase 2A PDFs. */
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

/** Compile normalized scene objects (shapes, freehand strokes, and native text) into a PDF overlay stream. */
export function artwork(g: Geometry, objects: SceneObject[], sceneId?: string) {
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
        const gs = paintOpacity(obj)
        if (gs) parts.push(`/${sceneId ? opacityGsPrefix(sceneId) : 'xxIT_GS_'}${gs.key} gs`)
        parts.push(`${[a, b, c, d, tx, ty].map(decimal).join(' ')} cm`)

        const hw = obj.width / 2
        const hh = obj.height / 2

        if (obj.type === 'image') {
          if (obj.crop && !isDefaultCrop(obj.crop)) {
            const { vw, vh } = cropVisibleSpan(obj.crop)
            const fw = obj.width / vw
            const fh = obj.height / vh
            const x0 = -hw - obj.crop.left * fw
            const y0 = hh + obj.crop.top * fh
            parts.push(
              `${[decimal(-hw), decimal(-hh), decimal(obj.width), decimal(obj.height)].join(' ')} re W n ` +
                `${decimal(fw)} 0 0 ${decimal(-fh)} ${decimal(x0)} ${decimal(y0)} cm /xxIT_I_${obj.asset} Do Q`,
            )
            return parts.join(' ') + '\n'
          }
          parts.push(`${decimal(obj.width)} 0 0 ${decimal(-obj.height)} ${decimal(-hw)} ${decimal(hh)} cm /xxIT_I_${obj.asset} Do Q`)
          return parts.join(' ') + '\n'
        }
        if (obj.type === 'rect') {
          if (obj.fillEnabled) parts.push(`${hexRgb(obj.fillColor)} rg`)
          if (obj.strokeEnabled) {
            parts.push(`${hexRgb(obj.strokeColor)} RG ${decimal(obj.strokeWidth)} w 0 j 0 J`)
          }
          const op = obj.fillEnabled && obj.strokeEnabled ? 'B' : obj.fillEnabled ? 'f' : 'S'
          parts.push(`${[decimal(-hw), decimal(-hh), decimal(obj.width), decimal(obj.height)].join(' ')} re ${op} Q`)
          return parts.join(' ') + '\n'
        }

        if (obj.type === 'ellipse') {
          if (obj.fillEnabled) parts.push(`${hexRgb(obj.fillColor)} rg`)
          if (obj.strokeEnabled) {
            parts.push(`${hexRgb(obj.strokeColor)} RG ${decimal(obj.strokeWidth)} w 0 j 0 J`)
          }
          const kx = hw * ELLIPSE_KAPPA
          const ky = hh * ELLIPSE_KAPPA
          const op = obj.fillEnabled && obj.strokeEnabled ? 'B' : obj.fillEnabled ? 'f' : 'S'
          parts.push(
            `0 ${decimal(-hh)} m ` +
              `${decimal(kx)} ${decimal(-hh)} ${decimal(hw)} ${decimal(-ky)} ${decimal(hw)} 0 c ` +
              `${decimal(hw)} ${decimal(ky)} ${decimal(kx)} ${decimal(hh)} 0 ${decimal(hh)} c ` +
              `${decimal(-kx)} ${decimal(hh)} ${decimal(-hw)} ${decimal(ky)} ${decimal(-hw)} 0 c ` +
              `${decimal(-hw)} ${decimal(-ky)} ${decimal(-kx)} ${decimal(-hh)} 0 ${decimal(-hh)} c h ${op} Q`,
          )
          return parts.join(' ') + '\n'
        }

        if (obj.type === 'line' || obj.type === 'arrow') {
          const rgb = hexRgb(obj.strokeColor)
          parts.push(`${rgb} RG ${decimal(obj.strokeWidth)} w 1 j 1 J`)
          const { length: headLen, halfWidth: headHalfW } = arrowHeadMetrics(obj.strokeWidth)
          const hasStart = obj.type === 'arrow' && obj.headStart
          const hasEnd = obj.type === 'arrow' && obj.headEnd
          const trimStart = hasStart ? Math.min(hw * 0.45, headLen * 0.65) : 0
          const trimEnd = hasEnd ? Math.min(hw * 0.45, headLen * 0.65) : 0
          const x1 = -hw + trimStart
          const x2 = hw - trimEnd
          if (x2 >= x1) {
            parts.push(`${decimal(x1)} 0 m ${decimal(x2)} 0 l S`)
          }
          if (hasEnd) {
            const hl = Math.min(headLen, obj.width * 0.8)
            parts.push(
              `${rgb} rg ${decimal(hw)} 0 m ${decimal(hw - hl)} ${decimal(-headHalfW)} l ${decimal(hw - hl)} ${decimal(headHalfW)} l h f`,
            )
          }
          if (hasStart) {
            const hl = Math.min(headLen, obj.width * 0.8)
            parts.push(
              `${rgb} rg ${decimal(-hw)} 0 m ${decimal(-hw + hl)} ${decimal(-headHalfW)} l ${decimal(-hw + hl)} ${decimal(headHalfW)} l h f`,
            )
          }
          parts.push('Q')
          return parts.join(' ') + '\n'
        }

        if (obj.type === 'symbol') {
          parts.push(`${hexRgb(obj.strokeColor)} RG ${decimal(obj.strokeWidth)} w 1 j 1 J`)
          for (const { command, values } of symbolPath(obj.symbol, obj.width, obj.height)) {
            parts.push(`${values.map(decimal).join(' ')} ${command.toLowerCase()}`)
          }
          parts.push('S Q')
          return parts.join(' ') + '\n'
        }

        if (obj.type === 'freehand') {
          parts.push(`${hexRgb(obj.strokeColor)} RG ${decimal(obj.strokeWidth)} w 1 j 1 J`)
          const path = freehandCenterCubicPath(obj.width, obj.height, obj.points)
          if (path) {
            parts.push(`${decimal(path.start.x)} ${decimal(path.start.y)} m`)
            for (const seg of path.cubics) {
              parts.push(
                `${decimal(seg.cp1.x)} ${decimal(seg.cp1.y)} ${decimal(seg.cp2.x)} ${decimal(seg.cp2.y)} ${decimal(seg.end.x)} ${decimal(seg.end.y)} c`,
              )
            }
            parts.push('S')
          }
          parts.push('Q')
          return parts.join(' ') + '\n'
        }

        // Text object: draw optional box outline first, then flip text space Y back upright.
        if (obj.outlineEnabled && obj.outlineColor && obj.outlineWidth) {
          parts.push(`${hexRgb(obj.outlineColor)} RG ${decimal(obj.outlineWidth)} w 0 j 0 J`)
          parts.push(`${[decimal(-hw), decimal(-hh), decimal(obj.width), decimal(obj.height)].join(' ')} re S`)
        }
        const layout = layoutTextBox(obj)
        const fontName = fontResourceName(layout.face, sceneId)
        const rgb = hexRgb(obj.color)
        for (const line of layout.lines) {
          if (line.text.length > 0) {
            parts.push(
              `BT /${fontName} ${decimal(obj.fontSize)} Tf ${obj.letterSpacing ? decimal(obj.letterSpacing) + ' Tc ' : ''}${rgb} rg ` +
                `1 0 0 -1 ${decimal(line.x)} ${decimal(line.yBaseline)} Tm ${line.hexEncoded} Tj ET`,
            )
          }
          if (obj.underline && line.width > 0) {
            const uy = line.yBaseline + layout.underlineOffset - layout.underlineThickness / 2
            parts.push(
              `${rgb} rg ${decimal(line.x)} ${decimal(uy)} ${decimal(line.width)} ${decimal(layout.underlineThickness)} re f`,
            )
          }
          if (obj.strikeThrough && line.width > 0) {
            const sy = line.yBaseline + layout.strikeOffset - layout.strikeThickness / 2
            parts.push(
              `${rgb} rg ${decimal(line.x)} ${decimal(sy)} ${decimal(line.width)} ${decimal(layout.strikeThickness)} re f`,
            )
          }
        }
        parts.push('Q')
        return parts.join(' ') + '\n'
      })
      .join('')
  )
}
