import { EXPANDED_FONT_FAMILIES } from './textLayout'
import { normalizeAngle } from './geometry'
import {
  check,
  fromV1Scene,
  validId,
  type Geometry,
  type GroupRecord,
  type PageScene,
  type RectObject,
  type SceneObject,
  type V1Rectangle,
  type V1Scene,
} from './scene'
import { digest } from './streams'

// Cross-tool rewrites of older documents must not require a symbol-aware reader.
export const SYMBOL_FREE_SCENE_VERSION = 4 as const
export const CURRENT_SCENE_VERSION = 9 as const
export const SUPPORTED_SCENE_VERSIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const
export type SupportedSceneVersion = (typeof SUPPORTED_SCENE_VERSIONS)[number]

export type WritableSceneVersion = Exclude<SupportedSceneVersion, 1>

export function sceneWriteVersion(pages: readonly PageScene[]) {
  const hasExpandedFont = pages.some(page => page.objects.some(
    object => object.type === 'text' && (EXPANDED_FONT_FAMILIES as readonly string[]).includes(object.fontFamily),
  ))
  if (hasExpandedFont) return CURRENT_SCENE_VERSION
  const hasTextOutline = pages.some(page => page.objects.some(
    object => object.type === 'text' && object.outlineEnabled === true,
  ))
  if (hasTextOutline) return 8 as const
  const hasCrop = pages.some(page => page.objects.some(
    object => object.type === 'image' && object.crop !== undefined,
  ))
  if (hasCrop) return 7 as const
  const separateAlpha = pages.some(page => page.objects.some(
    object => 'strokeOpacity' in object && object.strokeOpacity !== undefined,
  ))
  if (separateAlpha) return 6 as const
  return pages.some(page => page.objects.some(object => object.type === 'symbol'))
    ? 5 as const
    : SYMBOL_FREE_SCENE_VERSION
}

const UNSUPPORTED_MSG =
  'Cannot verify this PDF’s editing information. The file may have changed in another application.'
const UNSUPPORTED_VERSION_MSG = 'Unsupported editor data version. Open this PDF in a newer Editor or use the Viewer to read it.'
const HEX64 = /^[a-f0-9]{64}$/

export type ParsedPageMetadata =
  | {
      version: 1
      id: string
      base: string
      checksum: string
      pageScene: PageScene
      v1Objects: V1Rectangle[]
    }
  | {
      version: WritableSceneVersion
      id: string
      base: string
      checksum: string
      pageScene: PageScene
    }

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  const keys = Object.keys(obj)
  return keys.length === allowed.length && allowed.every((k) => Object.prototype.hasOwnProperty.call(obj, k))
}

/**
 * Parse and strictly validate serialized per-page editor metadata across supported schema versions,
 * returning a normalized canonical PageScene alongside version verification inputs.
 */
export function parseSceneMetadata(raw: string, pageIndex: number): ParsedPageMetadata {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    throw new Error(UNSUPPORTED_MSG, { cause: err })
  }
  check(isPlainRecord(parsed), UNSUPPORTED_MSG)

  const version = parsed.version
  check(
    typeof version === 'number' &&
      Number.isInteger(version) &&
      (SUPPORTED_SCENE_VERSIONS as readonly number[]).includes(version),
    UNSUPPORTED_VERSION_MSG,
  )
  check(
    validId(parsed.id) &&
      typeof parsed.base === 'string' &&
      HEX64.test(parsed.base) &&
      typeof parsed.checksum === 'string' &&
      HEX64.test(parsed.checksum),
    UNSUPPORTED_MSG,
  )

  if (version === 1) {
    check(raw.length <= 4096, UNSUPPORTED_MSG)
    check(hasExactKeys(parsed, ['version', 'id', 'base', 'objects', 'checksum']), UNSUPPORTED_MSG)
    check(Array.isArray(parsed.objects) && parsed.objects.every(isPlainRecord), UNSUPPORTED_MSG)
    const v1: V1Scene = {
      page: pageIndex,
      id: parsed.id,
      objects: parsed.objects as V1Rectangle[],
    }
    const normalized = fromV1Scene(v1)
    return {
      version: 1,
      id: v1.id,
      base: parsed.base,
      checksum: parsed.checksum,
      pageScene: normalized.pages[0] ?? { page: pageIndex, objects: [], groups: [] },
      v1Objects: v1.objects,
    }
  }

  check(hasExactKeys(parsed, ['version', 'id', 'base', 'objects', 'groups', 'checksum']), UNSUPPORTED_MSG)
  check(
    Array.isArray(parsed.objects) &&
      parsed.objects.every(isPlainRecord) &&
      Array.isArray(parsed.groups) &&
      parsed.groups.every(isPlainRecord),
    UNSUPPORTED_MSG,
  )
  const objects =
    version === 2 ? (parsed.objects as RectObject[]) : (parsed.objects as SceneObject[])
  if (version < 9) check(objects.every(o =>
    o.type !== 'text' || !(EXPANDED_FONT_FAMILIES as readonly string[]).includes(o.fontFamily)), UNSUPPORTED_MSG)
  if (version < 8) check(objects.every(o =>
    !('outlineEnabled' in o) && !('outlineColor' in o) &&
    !('outlineWidth' in o) && !('outlineOpacity' in o)), UNSUPPORTED_MSG)
  if (version < 7) check(objects.every(o => !('crop' in o)), UNSUPPORTED_MSG)
  if (version < 6) check(objects.every(o => !('strokeOpacity' in o)), UNSUPPORTED_MSG)
  if (version < 5) check(objects.every(o => o.type !== 'symbol'), UNSUPPORTED_MSG)
  if (version === 3) check(objects.every(o => o.type !== 'image' &&
    !(o.type === 'text' && o.fontFamily === 'liberation') && !('letterSpacing' in o)), UNSUPPORTED_MSG)
  if (version === 2) {
    check(objects.every((o) => o.type === 'rect'), UNSUPPORTED_MSG)
  }
  return {
    version: version as WritableSceneVersion,
    id: parsed.id,
    base: parsed.base,
    checksum: parsed.checksum,
    pageScene: {
      page: pageIndex,
      objects,
      groups: parsed.groups as GroupRecord[],
    },
  }
}

/** Generate a deterministic 32-character lowercase hex identifier from a seed string. */
export async function deterministicHexId(seed: string): Promise<string> {
  return (await digest(seed)).slice(0, 32)
}

/**
 * Transform all editable objects and groups on a page to stay aligned visually with underlying PDF
 * content after a clockwise page rotation of 90, 180, or 270 degrees.
 */
export function rebasePageSceneForPageRotation(
  pageScene: PageScene,
  oldGeometry: Geometry,
  deltaDegrees: 90 | 180 | 270,
): PageScene {
  const rotateCenter = (cx: number, cy: number): { x: number; y: number } => {
    switch (deltaDegrees) {
      case 90:
        return { x: oldGeometry.height - cy, y: cx }
      case 180:
        return { x: oldGeometry.width - cx, y: oldGeometry.height - cy }
      case 270:
        return { x: cy, y: oldGeometry.width - cx }
    }
  }

  return {
    page: pageScene.page,
    objects: pageScene.objects.map((obj) => {
      const nextCenter = rotateCenter(obj.x + obj.width / 2, obj.y + obj.height / 2)
      return {
        ...obj,
        x: nextCenter.x - obj.width / 2,
        y: nextCenter.y - obj.height / 2,
        rotation: normalizeAngle(obj.rotation + deltaDegrees),
      }
    }),
    groups: pageScene.groups.map((group) => ({
      ...group,
      rotation: normalizeAngle(group.rotation + deltaDegrees),
    })),
  }
}

async function allocateUniqueId(
  preferredId: string,
  usedIds: Set<string>,
  seedPrefix: string,
): Promise<{ id: string; remapped: boolean }> {
  if (!usedIds.has(preferredId)) {
    usedIds.add(preferredId)
    return { id: preferredId, remapped: false }
  }
  let attempt = 0
  while (true) {
    const candidate = await deterministicHexId(`${seedPrefix}|${preferredId}|${attempt++}`)
    if (!usedIds.has(candidate)) {
      usedIds.add(candidate)
      return { id: candidate, remapped: true }
    }
  }
}

/**
 * Re-home a PageScene onto a target page index and unified document ID set, deterministically
 * remapping only colliding group/object identifiers while preserving group links and z-order.
 */
export async function rehomePageScene(
  pageScene: PageScene,
  targetPageIndex: number,
  usedEntityIds: Set<string>,
  scopeSeed: string,
): Promise<{ pageScene: PageScene; changed: boolean }> {
  let changed = pageScene.page !== targetPageIndex
  const groupIdMap = new Map<string, string>()

  for (let i = 0; i < pageScene.groups.length; i++) {
    const oldGroup = pageScene.groups[i]
    const allocated = await allocateUniqueId(
      oldGroup.id,
      usedEntityIds,
      `${scopeSeed}|p${targetPageIndex}|g${i}`,
    )
    if (allocated.remapped) changed = true
    groupIdMap.set(oldGroup.id, allocated.id)
  }

  const nextGroups: GroupRecord[] = pageScene.groups.map((g) => ({
    id: groupIdMap.get(g.id) ?? g.id,
    ...(g.parentId !== undefined ? { parentId: groupIdMap.get(g.parentId) ?? g.parentId } : {}),
    rotation: g.rotation,
  }))

  const nextObjects: SceneObject[] = []
  for (let i = 0; i < pageScene.objects.length; i++) {
    const obj = pageScene.objects[i]
    const allocated = await allocateUniqueId(
      obj.id,
      usedEntityIds,
      `${scopeSeed}|p${targetPageIndex}|o${i}`,
    )
    if (allocated.remapped) changed = true
    nextObjects.push({
      ...obj,
      id: allocated.id,
      ...(obj.groupId !== undefined ? { groupId: groupIdMap.get(obj.groupId) ?? obj.groupId } : {}),
    })
  }

  return {
    pageScene: {
      page: targetPageIndex,
      objects: nextObjects,
      groups: nextGroups,
    },
    changed,
  }
}
