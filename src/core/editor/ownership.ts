import type { SupportedSceneVersion, WritableSceneVersion } from './sceneVersion'
import { isLiberation, verifyFace, type LiberationFace } from './liberation'
import { cidFont, fontTables } from './cidFont'
import { checkBudget, InspectionLimitError, decodedContentLimit, pageLimit, pageLimitMessage } from './limits'
import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFPageLeaf,
  PDFRawStream,
  PDFRef,
  PDFString,
  type PDFContext,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
} from 'pdf-lib'
import { inspectPage } from '../image-only'
import { inspectForm } from '../pageCopy'
import {
  artwork,
  artworkV1,
  check,
  MAX_SCENE_BYTES,
  opacityGsPrefix,
  pageFontFaces,
  pageOpacities,
  prefix,
  toDisplay,
  validId,
  validatePageScene,
  validateV1Scene,
  type Geometry,
  type PageScene,
  type Scene,
  type SceneObjectType,
  type V1Rectangle,
  type V1Scene,
} from './scene'
import { ImageReader } from './assets'
import { CURRENT_SCENE_VERSION, parseSceneMetadata } from './sceneVersion'
import { checkBalance, decode, digest } from './streams'
import {
  FONT_FACE_META,
  fontResourcePrefix,
  matchesFontPrefix,
  type FontFaceCode,
} from './textLayout'

const name = PDFName.of
export const pieces = name('PieceInfo')
export const modified = name('LastModified')
export const key = name('xxIT_EditorDev')
const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const unsupported =
  'Cannot verify this PDF’s editing information. The file may have changed in another application.'

export type OwnedPage = {
  page: number
  begin: PDFRef
  end: PDFRef
  data: PDFRef
  pageScene: PageScene
  version: SupportedSceneVersion
}

function exact(value: unknown, keys: string[]): asserts value is PDFDict {
  check(
    value instanceof PDFDict &&
      value.keys().length === keys.length &&
      keys.every((k) => value.has(name(k))),
    unsupported,
  )
}

export function matchesGsPrefix(k: string, gsPrefix?: string): boolean {
  return !!gsPrefix && k.startsWith(gsPrefix) && /^\d+$/.test(k.slice(gsPrefix.length))
}

// Count incoming edges, including stream dictionaries and indirect arrays.
// A reference used by an annotation, another page or an orphan cannot be reused.
export function references(doc: PDFDocument) {
  const counts = new Map<PDFRef, number>()
  let remaining = 200000
  function visit(item: PDFObject, depth: number) {
    checkBudget(--remaining >= 0 && depth < 64, 'This PDF exceeds the supported object structure limit.')
    if (item instanceof PDFRef) {
      counts.set(item, (counts.get(item) ?? 0) + 1)
      return
    }
    if (item instanceof PDFArray) {
      for (const child of item.asArray()) visit(child, depth + 1)
    }
    const dict = item instanceof PDFRawStream ? item.dict : item
    if (!(dict instanceof PDFDict)) return
    check(
      !dict.has(name('ByteRange')) &&
        !['Sig', 'DocTimeStamp'].some((t) => dict.lookup(name('Type')) === name(t)) &&
        dict.lookup(name('FT')) !== name('Sig'),
      'Signed documents are unsupported.',
    )
    if (dict.lookup(name('Subtype')) === name('Image')) {
      const w = dict.lookup(name('Width'))
      const h = dict.lookup(name('Height'))
      check(
        w instanceof PDFNumber &&
          h instanceof PDFNumber &&
          Number.isInteger(w.asNumber()) &&
          Number.isInteger(h.asNumber()) &&
          w.asNumber() > 0 &&
          h.asNumber() > 0,
        'Invalid source image dimensions.',
      )
      checkBudget(w.asNumber() * h.asNumber() <= 25000000, 'Source image exceeds the decode limit.')
    }
    for (const [, child] of dict.entries()) visit(child, depth + 1)
  }
  for (const v of Object.values(doc.context.trailerInfo)) if (v) visit(v, 0)
  for (const [, v] of doc.context.enumerateIndirectObjects()) visit(v, 0)
  return counts
}

// Canonical traversal ignores PDF object numbers, resolves inherited page
// /Resources, and omits only this editing session's /ExtGState keys so
// foreign/earlier plain-export ExtGStates and inherited resources stay intact.
async function resourceHash(
  page: PDFPage,
  ownedGsPrefix?: string,
  ownedFontPrefix?: string,
  includeEmptySubdicts: boolean | 'phase3' = false,
) {
  const refs = new Map<PDFRef, number>()
  let left = 50000
  async function walk(
    obj: PDFObject | undefined,
    depth: number,
    inResources = false,
    inExtGState = false,
    inFont = false,
  ): Promise<unknown> {
    checkBudget(depth < 48 && --left >= 0, 'This PDF exceeds the editor resource traversal limit.')
    if (obj instanceof PDFRef) {
      if (refs.has(obj)) return ['ref', refs.get(obj)]
      refs.set(obj, refs.size)
      const resolved = page.doc.context.lookup(obj)
      check(resolved)
      return ['def', await walk(resolved, depth + 1, inResources, inExtGState, inFont)]
    }
    if (obj instanceof PDFRawStream) {
      return [await digest(obj.contents), await walk(obj.dict, depth + 1)]
    }
    if (obj instanceof PDFDict) {
      const entries: [string, unknown][] = []
      const sortedKeys = obj.keys().sort((a, b) => (String(a) < String(b) ? -1 : 1))
      for (const k of sortedKeys) {
        const keyName = k.decodeText()
        if (inExtGState && matchesGsPrefix(keyName, ownedGsPrefix)) continue
        if (inFont && matchesFontPrefix(keyName, ownedFontPrefix)) continue
        // Phase 3 included empty Font dictionaries but omitted empty ExtGState.
        if (includeEmptySubdicts !== true && inResources &&
            (keyName === 'ExtGState' || (!includeEmptySubdicts && keyName === 'Font'))) {
          const subDict = page.doc.context.lookup(obj.get(k))
          if (subDict instanceof PDFDict) {
            const matcher = keyName === 'ExtGState'
              ? (subKey: string) => matchesGsPrefix(subKey, ownedGsPrefix)
              : (subKey: string) => matchesFontPrefix(subKey, ownedFontPrefix)
            const nonEditorKeys = subDict.keys().filter((sk) => !matcher(sk.decodeText()))
            if (nonEditorKeys.length === 0) continue
          }
        }
        entries.push([
          String(k),
          await walk(
            obj.get(k),
            depth + 1,
            false,
            inResources && keyName === 'ExtGState',
            inResources && keyName === 'Font',
          ),
        ])
      }
      return entries
    }
    if (obj instanceof PDFArray) {
      const list = []
      for (const v of obj.asArray()) list.push(await walk(v, depth + 1))
      return list
    }
    return String(obj)
  }
  const resolved = page.node.Resources()
  if (resolved instanceof PDFDict) {
    const walked = (await walk(resolved, 0, true, false, false)) as [string, unknown][]
    if (walked.length === 0) return digest(JSON.stringify(String(undefined)))
    return digest(JSON.stringify(walked))
  }
  return digest(JSON.stringify(await walk(resolved, 0, true, false, false)))
}

function safeInspectPage(page: PDFPage) {
  try {
    return inspectPage(page)
  } catch (err) {
    if (err instanceof Error && !err.message.startsWith('Expected ')) throw err
    throw new Error('Invalid PDF page geometry or form data.', { cause: err })
  }
}

export function geometry(page: PDFPage) {
  const { media, crop, rotation, unit } = safeInspectPage(page)
  const w = (crop[2] - crop[0]) * unit
  const h = (crop[3] - crop[1]) * unit
  check(
    Math.min(w, h) > 0 &&
      Math.max(w, h) <= 20000 &&
      crop.concat(media).every((x) => Math.abs(x) < 1e7),
  )
  const g: Geometry = {
    width: rotation % 180 ? h : w,
    height: rotation % 180 ? w : h,
    crop,
    unit,
    rotation,
    blocked: [],
  }
  const rawAnnots = page.node.lookup(name('Annots'))
  check(!rawAnnots || rawAnnots instanceof PDFArray, 'Unsupported or invalid page annotation.')
  for (const r of rawAnnots?.asArray() ?? []) {
    const annotation = page.doc.context.lookup(r)
    check(annotation instanceof PDFDict, 'Unsupported or invalid page annotation.')
    check(
      !annotation.has(name('P')) || annotation.get(name('P')) === page.ref,
      'Conflicting annotation page.',
    )
    const rect = annotation.lookup(name('Rect'))
    check(rect instanceof PDFArray && rect.size() === 4, 'Unsupported or invalid page annotation.')
    const nums = rect.asArray().map((v) => page.doc.context.lookup(v))
    check(
      nums.every((v): v is PDFNumber => v instanceof PDFNumber && Number.isFinite(v.asNumber())),
      'Unsupported or invalid page annotation.',
    )
    const box = nums.map((v) => v.asNumber())
    const a = toDisplay(g, box[0], box[1])
    const b = toDisplay(g, box[2], box[3])
    g.blocked.push([
      Math.min(a.x, b.x) - 1,
      Math.min(a.y, b.y) - 1,
      Math.max(a.x, b.x) + 1,
      Math.max(a.y, b.y) + 1,
    ])
  }
  return { g, media }
}

function verifyOwnedExtGState(page: PDFPage, gsPrefix: string, expectedMillis: number[]) {
  const res = page.node.Resources()
  const gsDict = res instanceof PDFDict ? res.lookup(name('ExtGState')) : undefined
  if (!expectedMillis.length) {
    if (gsDict instanceof PDFDict) {
      check(!gsDict.keys().some((k) => matchesGsPrefix(k.decodeText(), gsPrefix)), unsupported)
    }
    return
  }
  check(gsDict instanceof PDFDict, unsupported)
  const presentKeys = gsDict
    .keys()
    .map((k) => k.decodeText())
    .filter((k) => matchesGsPrefix(k, gsPrefix))
    .sort()
  const expectedKeys = expectedMillis.map((m) => `${gsPrefix}${m}`).sort()
  check(
    presentKeys.length === expectedKeys.length &&
      presentKeys.every((k, i) => k === expectedKeys[i]),
    unsupported,
  )
  for (const milli of expectedMillis) {
    const keyName = `${gsPrefix}${milli}`
    const rawEntry = gsDict.get(name(keyName))
    check(rawEntry instanceof PDFDict, unsupported)
    exact(rawEntry, ['Type', 'ca', 'CA'])
    check(rawEntry.get(name('Type')) === name('ExtGState'), unsupported)
    const ca = rawEntry.get(name('ca'))
    const caStroke = rawEntry.get(name('CA'))
    const expectedAlpha = milli / 1000
    check(
      ca instanceof PDFNumber &&
        caStroke instanceof PDFNumber &&
        Math.abs(ca.asNumber() - expectedAlpha) < 1e-6 &&
        Math.abs(caStroke.asNumber() - expectedAlpha) < 1e-6,
      unsupported,
    )
  }
}

// Compare the direct font dictionary against our narrow Type0 profile. Do
// not dereference arbitrary entries or depend on dictionary insertion order.
function sameFontValue(actual: PDFObject | undefined, expected: PDFObject): boolean {
  if (expected instanceof PDFDict) {
    return actual instanceof PDFDict && actual.keys().length === expected.keys().length &&
      expected.entries().every(([key, value]) => sameFontValue(actual.get(key), value))
  }
  if (expected instanceof PDFArray) {
    return actual instanceof PDFArray && actual.size() === expected.size() &&
      expected.asArray().every((value, i) => sameFontValue(actual.get(i), value))
  }
  return actual?.constructor === expected.constructor && String(actual) === String(expected)
}

class EmbeddedFonts {
  readonly edges = new Map<PDFRef, number>()
  private readonly verified = new Map<PDFRef, LiberationFace>()

  async read(dict: PDFDict, key: PDFName, face: LiberationFace) {
    const ctx = dict.context
    const ref = dict.get(key)
    check(ref instanceof PDFRef, unsupported)
    this.edges.set(ref, (this.edges.get(ref) ?? 0) + 1)
    if (this.verified.has(ref)) {
      check(this.verified.get(ref) === face, unsupported)
      return
    }
    const font = ctx.lookup(ref)
    check(font instanceof PDFDict, unsupported)
    const descendants = font.get(name('DescendantFonts'))
    check(descendants instanceof PDFArray, unsupported)
    const cid = descendants.get(0)
    check(cid instanceof PDFDict, unsupported)
    const descriptor = cid.get(name('FontDescriptor'))
    check(descriptor instanceof PDFDict, unsupported)
    const file = descriptor.get(name('FontFile2'))
    const unicode = font.get(name('ToUnicode'))
    check(file instanceof PDFRef && unicode instanceof PDFRef, unsupported)
    const stream = async (r: PDFRef, program: boolean) => {
      const s = ctx.lookup(r)
      check(s instanceof PDFRawStream, unsupported)
      exact(s.dict, program ? ['Filter', 'Length', 'Length1'] : ['Filter', 'Length'])
      check(s.dict.get(name('Filter')) === name('FlateDecode') &&
        s.dict.get(name('Length'))?.toString() === String(s.contents.length), unsupported)
      const bytes = await decode(s, program ? 512 * 1024 : 32 * 1024)
      if (program) check(s.dict.get(name('Length1'))?.toString() === String(bytes.length), unsupported)
      this.edges.set(r, (this.edges.get(r) ?? 0) + 1)
      return bytes
    }
    const metrics = await verifyFace(face, await stream(file, true))
    check(text.decode(await stream(unicode, false)) === fontTables(metrics).cmap, unsupported)
    const { baseFont, italic, bold } = FONT_FACE_META[face]
    check(sameFontValue(font, cidFont(ctx, baseFont, metrics, file, unicode, italic, bold)), unsupported)
    this.verified.set(ref, face)
  }
}

async function verifyOwnedFonts(embedded: EmbeddedFonts, page: PDFPage, fontPrefix: string, expectedFaces: FontFaceCode[]) {
  const res = page.node.Resources()
  const fontDict = res instanceof PDFDict ? res.lookup(name('Font')) : undefined
  if (!expectedFaces.length) {
    if (fontDict instanceof PDFDict) {
      check(!fontDict.keys().some((k) => matchesFontPrefix(k.decodeText(), fontPrefix)), unsupported)
    }
    return
  }
  check(fontDict instanceof PDFDict, unsupported)
  const presentKeys = fontDict
    .keys()
    .map((k) => k.decodeText())
    .filter((k) => matchesFontPrefix(k, fontPrefix))
    .sort()
  const expectedKeys = expectedFaces.map((f) => `${fontPrefix}${f}`).sort()
  check(
    presentKeys.length === expectedKeys.length &&
      presentKeys.every((k, i) => k === expectedKeys[i]),
    unsupported,
  )
  for (const face of expectedFaces) {
    if (isLiberation(face)) {
      await embedded.read(fontDict, name(`${fontPrefix}${face}`), face)
      continue
    }
    const rawEntry = fontDict.lookup(name(`${fontPrefix}${face}`))
    check(rawEntry instanceof PDFDict, unsupported)
    exact(rawEntry, ['Type', 'Subtype', 'BaseFont', 'Encoding'])
    check(
      rawEntry.get(name('Type')) === name('Font') &&
        rawEntry.get(name('Subtype')) === name('Type1') &&
        rawEntry.get(name('BaseFont')) === name(FONT_FACE_META[face].baseFont) &&
        rawEntry.get(name('Encoding')) === name('WinAnsiEncoding'),
      unsupported,
    )
  }
}

export async function metadataV1(id: string, base: string, objects: V1Rectangle[]) {
  const body = { version: 1, id, base, objects }
  return JSON.stringify({ ...body, checksum: await digest(JSON.stringify(body)) })
}

export async function metadata(
  sceneId: string,
  base: string,
  pageScene: PageScene,
  version: WritableSceneVersion = CURRENT_SCENE_VERSION,
) {
  const body = {
    version,
    id: sceneId,
    base,
    objects: pageScene.objects,
    groups: pageScene.groups,
  }
  return JSON.stringify({ ...body, checksum: await digest(JSON.stringify(body)) })
}

export async function inspect(doc: PDFDocument) {
  checkBudget(doc.getPageCount() <= pageLimit, pageLimitMessage(doc.getPageCount()))
  check(!doc.catalog.has(name('Perms')), 'Certified PDFs cannot be edited.')
  const images = new ImageReader()
  const fonts = new EmbeddedFonts()
  const counts = references(doc)
  // pdf-lib also writes unreachable objects. Never copy a stranded scene into
  // a plain PDF or guess that an unreferenced stream is ours to delete.
  let orphanBudget = 1024 * 1024
  for (const [ref, value] of doc.context.enumerateIndirectObjects()) {
    if (counts.has(ref) || !(value instanceof PDFRawStream)) continue
    const cap = Math.min(128, orphanBudget)
    checkBudget(cap >= 20, 'This PDF exceeds the editor orphan inspection limit.')
    const bytes = await decode(value, cap, true)
    orphanBudget -= bytes.length
    const prefixStr = new TextDecoder().decode(bytes)
    check(
      !prefixStr.startsWith('{"version":1,"id":"') &&
        !prefixStr.startsWith('{"version":2,"id":"') &&
        !prefixStr.startsWith('{"version":3,"id":"') && !prefixStr.startsWith('{"version":4,"id":"') &&
        !prefixStr.startsWith('{"version":5,"id":"'),
      unsupported,
    )
  }
  const rawForm = doc.catalog.lookup(name('AcroForm'))
  check(!rawForm || rawForm instanceof PDFDict, 'Unsupported or invalid form structure.')
  check(rawForm?.lookup(name('NeedAppearances'))?.toString() !== 'true', 'Unreliable form appearances.')
  inspectForm(doc, false, false)

  const pages = doc.getPages()
  check(new Set(pages.map((p) => p.ref)).size === pages.length, 'This PDF contains duplicate page references.')

  const ownedPages: OwnedPage[] = []
  let sceneId: string | null = null
  let docVersion: SupportedSceneVersion | null = null
  const seenEntityIds = new Set<string>()
  let budget = decodedContentLimit
  const info: { g: Geometry; hash: string; base: PDFRef[]; readonly: boolean }[] = []

  for (const [index, page] of pages.entries()) {
    const { g, media } = geometry(page)
    const node = page.node
    const contents = node.Contents()
    check(!node.has(PDFName.Contents) || contents, 'Missing page content stream.')
    const refs =
      contents instanceof PDFArray
        ? contents.asArray()
        : contents
          ? [node.get(PDFName.Contents)]
          : []
    checkBudget(refs.length <= 512, 'This page exceeds the editor content stream limit.')
    check(
      refs.every((r) => r instanceof PDFRef),
      'This PDF uses an unsupported page content structure.',
    )
    let base = refs as PDFRef[]
    let record: { begin: PDFRef; end: PDFRef; data: PDFRef } | undefined

    if (node.has(pieces)) {
      const piece = node.get(pieces)
      exact(piece, [key.decodeText()])
      const entry = piece.get(key)
      exact(entry, ['LastModified', 'Private'])
      const date = entry.get(modified)
      check(
        date instanceof PDFString &&
          /^D:\d{14}Z$/.test(date.decodeText()) &&
          String(date) === String(node.get(modified)),
        unsupported,
      )
      check(String(PDFString.fromDate(date.decodeDate())) === String(date), unsupported)
      const priv = entry.get(name('Private'))
      exact(priv, ['Begin', 'End', 'Data'])
      const begin = priv.get(name('Begin'))
      const end = priv.get(name('End'))
      const data = priv.get(name('Data'))
      check(begin instanceof PDFRef && end instanceof PDFRef && data instanceof PDFRef)
      check(
        node.get(PDFName.Contents) instanceof PDFArray &&
          refs[0] === begin &&
          refs.at(-1) === end &&
          new Set([begin, end, data]).size === 3 &&
          counts.get(begin) === 2 &&
          counts.get(end) === 2 &&
          counts.get(data) === 1,
        unsupported,
      )
      base = refs.slice(1, -1) as PDFRef[]
      record = { begin, end, data }
    }

    let program = ''
    const hashes = []
    for (const ref of base) {
      const bytes = await decode(doc.context.lookup(ref), Math.min(budget, 4 * 1024 * 1024))
      budget -= bytes.length
      program += (program ? '\n' : '') + new TextDecoder('latin1').decode(bytes)
      hashes.push(await digest(bytes))
    }
    checkBalance(program)

    if (record) {
      const readStream = async (r: PDFRef, limit: number) => {
        try {
          return text.decode(await decode(doc.context.lookup(r), limit))
        } catch (err) {
          if (err instanceof InspectionLimitError) throw err
          throw new Error(unsupported, { cause: err })
        }
      }
      const raw = await readStream(record.data, MAX_SCENE_BYTES)
      const parsedMeta = parseSceneMetadata(raw, index)

      if (parsedMeta.version === 1) {
        const normalizedHash = await digest(
          JSON.stringify([media, g.crop, g.rotation, g.unit, hashes, await resourceHash(page)]),
        )
        check(ownedPages.length === 0 && docVersion === null, 'Mixed editor data versions are unsupported.')
        const v1: V1Scene = {
          page: index,
          id: parsedMeta.id,
          objects: parsedMeta.v1Objects,
        }
        validateV1Scene(v1, g)
        let hash = normalizedHash
        let metaMatches = raw === (await metadataV1(v1.id, normalizedHash, v1.objects))
        if (!metaMatches) {
          // Genuine Phase 1 v1 PDFs hashed empty ExtGState/Font sub-dictionaries verbatim.
          const legacyHash = await digest(
            JSON.stringify([
              media,
              g.crop,
              g.rotation,
              g.unit,
              hashes,
              await resourceHash(page, undefined, undefined, true),
            ]),
          )
          if (legacyHash !== normalizedHash && raw === (await metadataV1(v1.id, legacyHash, v1.objects))) {
            hash = legacyHash
            metaMatches = true
          }
        }
        check(
          v1.objects.length &&
            metaMatches &&
            (await readStream(record.begin, 16)) === prefix &&
            (await readStream(record.end, MAX_SCENE_BYTES)) === artworkV1(g, v1.objects),
          unsupported,
        )
        sceneId = v1.id
        docVersion = 1
        for (const o of parsedMeta.pageScene.objects) seenEntityIds.add(o.id)
        ownedPages.push({ ...record, page: index, pageScene: parsedMeta.pageScene, version: 1 })
        info.push({ g, hash, base, readonly: false })
      } else {
        check(validId(parsedMeta.id), unsupported)
        if (docVersion === null) docVersion = parsedMeta.version
        else check(docVersion === parsedMeta.version, 'Mixed editor data versions are unsupported.')
        if (sceneId === null) sceneId = parsedMeta.id
        else check(sceneId === parsedMeta.id, unsupported)
        if (!seenEntityIds.has(sceneId)) seenEntityIds.add(sceneId)

        const gsPrefix = opacityGsPrefix(sceneId)
        const fontPrefix = parsedMeta.version >= 3 ? fontResourcePrefix(sceneId) : undefined
        const hash = await digest(
          JSON.stringify([
            media,
            g.crop,
            g.rotation,
            g.unit,
            hashes,
            await resourceHash(page, gsPrefix, fontPrefix, parsedMeta.version === 2 ? 'phase3' : false),
          ]),
        )
        const pageScene = parsedMeta.pageScene
        if (fontPrefix) await verifyOwnedFonts(fonts, page, fontPrefix, pageFontFaces(pageScene.objects))
        const allowedTypes: ReadonlySet<SceneObjectType> | undefined =
          parsedMeta.version === 2 ? new Set(['rect']) : undefined
        validatePageScene(pageScene, g, seenEntityIds, true, allowedTypes)
        await images.read(node, pageScene.objects, program)
        verifyOwnedExtGState(page, gsPrefix, pageOpacities(pageScene.objects))
        check(
          raw === (await metadata(sceneId, hash, pageScene, parsedMeta.version)) &&
            (await readStream(record.begin, 16)) === prefix &&
            (await readStream(record.end, MAX_SCENE_BYTES)) ===
              artwork(g, pageScene.objects, sceneId),
          unsupported,
        )
        ownedPages.push({ ...record, page: index, pageScene, version: parsedMeta.version })
        info.push({ g, hash, base, readonly: false })
      }
    } else {
      const hash = await digest(
        JSON.stringify([media, g.crop, g.rotation, g.unit, hashes, await resourceHash(page)]),
      )
      info.push({ g, hash, base, readonly: node.has(modified) })
    }
  }

  const scene: Scene | null =
    sceneId && ownedPages.length
      ? { id: sceneId, pages: ownedPages.map((o) => o.pageScene) }
      : null

  for (const [ref,count] of images.edges) check(counts.get(ref) === count, 'Shared image ownership cannot be verified.')
  for (const [ref, count] of fonts.edges) check(counts.get(ref) === count, 'Shared font ownership cannot be verified.')
  return { info, ownedPages, scene, images, fonts }
}

/** Quick non-throwing check for whether a page node carries our PieceInfo entry. */
export function hasOwnedPieceInfo(pageNode: PDFPageLeaf): boolean {
  const piece = pageNode.get(pieces)
  return piece instanceof PDFDict && piece.has(key)
}

/** Quick check for whether any page in a PDFDocument contains our PieceInfo entry. */
export function documentHasAnyEditorData(doc: PDFDocument): boolean {
  return doc.getPages().some((page) => hasOwnedPieceInfo(page.node))
}

/** Remove all ExtGState and Font resource entries belonging to an editor session prefix. */
export function stripEditorResourcesFromDict(
  ctx: PDFContext,
  rawDict: PDFObject | undefined,
  gsPrefix: string,
  fontPrefix?: string,
): PDFDict | undefined {
  const dict = ctx.lookup(rawDict)
  if (!(dict instanceof PDFDict)) return undefined
  const out = PDFDict.withContext(ctx)
  for (const k of dict.keys()) {
    const keyText = k.decodeText()
    if (keyText === 'ExtGState' || (fontPrefix && keyText === 'Font')) {
      const sub = ctx.lookup(dict.get(k))
      if (sub instanceof PDFDict) {
        const cleanSub = PDFDict.withContext(ctx)
        const matcher = keyText === 'ExtGState'
          ? (subKey: string) => matchesGsPrefix(subKey, gsPrefix)
          : (subKey: string) => matchesFontPrefix(subKey, fontPrefix)
        for (const sk of sub.keys()) {
          if (!matcher(sk.decodeText())) cleanSub.set(sk, sub.get(sk)!)
        }
        if (cleanSub.keys().length > 0) out.set(k, cleanSub)
      }
    } else {
      out.set(k, dict.get(k)!)
    }
  }
  return out.keys().length > 0 ? out : undefined
}

/** Check whether a page's effective Resources contain any ExtGState or Font owned by this session. */
export function hasOwnedResources(
  ctx: PDFContext,
  pageNode: PDFPageLeaf,
  gsPrefix: string,
  fontPrefix?: string,
): boolean {
  const res = pageNode.Resources()
  if (!(res instanceof PDFDict)) return false
  const gs = ctx.lookup(res.get(name('ExtGState')))
  if (gs instanceof PDFDict && gs.keys().some((k) => matchesGsPrefix(k.decodeText(), gsPrefix))) {
    return true
  }
  if (fontPrefix) {
    const fonts = ctx.lookup(res.get(name('Font')))
    if (fonts instanceof PDFDict && fonts.keys().some((k) => matchesFontPrefix(k.decodeText(), fontPrefix))) {
      return true
    }
  }
  return false
}

function buildFilteredSubDict(
  ctx: PDFContext,
  existingRes: PDFObject | undefined,
  category: string,
  isOwnedKey: (k: string) => boolean,
): PDFDict {
  const nextSub = PDFDict.withContext(ctx)
  const existingSub =
    existingRes instanceof PDFDict ? ctx.lookup(existingRes.get(name(category))) : undefined
  if (existingSub instanceof PDFDict) {
    for (const sk of existingSub.keys()) {
      if (!isOwnedKey(sk.decodeText())) nextSub.set(sk, existingSub.get(sk)!)
    }
  }
  return nextSub
}

/**
 * Synchronize page ExtGState and Font resources for the active session prefixes
 * without mutating foreign entries or inherited ancestor resources.
 */
export function syncPageEditorResources(
  doc: PDFDocument,
  pageNode: PDFPageLeaf,
  gsPrefix: string,
  opacities: number[],
  fontPrefix?: string,
  fontFaces: FontFaceCode[] = [],
  embedded?: ReadonlyMap<FontFaceCode, PDFRef>,
): void {
  const ctx = doc.context
  if (!opacities.length && !fontFaces.length) {
    if (!hasOwnedResources(ctx, pageNode, gsPrefix, fontPrefix)) return
    const cleaned = stripEditorResourcesFromDict(ctx, pageNode.Resources(), gsPrefix, fontPrefix)
    if (cleaned) pageNode.set(name('Resources'), cleaned)
    else pageNode.delete(name('Resources'))
    return
  }

  const nextRes = PDFDict.withContext(ctx)
  const existingRes = pageNode.Resources()
  if (existingRes instanceof PDFDict) {
    for (const k of existingRes.keys()) {
      const textKey = k.decodeText()
      if (textKey !== 'ExtGState' && textKey !== 'Font') {
        nextRes.set(k, existingRes.get(k)!)
      }
    }
  }

  const nextGs = buildFilteredSubDict(ctx, existingRes, 'ExtGState', (k) => matchesGsPrefix(k, gsPrefix))
  for (const milli of opacities) {
    const alpha = milli / 1000
    nextGs.set(name(`${gsPrefix}${milli}`), ctx.obj({ Type: name('ExtGState'), ca: alpha, CA: alpha }))
  }
  function install(category: string, filtered: PDFDict, adding: boolean) {
    const k = name(category)
    const original = existingRes?.get(k)
    const resolved = ctx.lookup(original)
    check(!original || resolved instanceof PDFDict, 'Unsupported page resource dictionary.')
    if (!adding && original && resolved instanceof PDFDict && resolved.keys().length === filtered.keys().length) {
      nextRes.set(k, original)
    } else if (filtered.keys().length) nextRes.set(k, filtered)
  }
  install('ExtGState', nextGs, opacities.length > 0)

  const nextFonts = buildFilteredSubDict(
    ctx,
    existingRes,
    'Font',
    (k) => matchesFontPrefix(k, fontPrefix),
  )
  if (fontPrefix) {
    for (const face of fontFaces) {
      if (isLiberation(face)) {
        const ref = embedded?.get(face)
        check(ref instanceof PDFRef, unsupported)
        nextFonts.set(name(`${fontPrefix}${face}`), ref)
        continue
      }
      nextFonts.set(
        name(`${fontPrefix}${face}`),
        ctx.obj({
          Type: name('Font'),
          Subtype: name('Type1'),
          BaseFont: name(FONT_FACE_META[face].baseFont),
          Encoding: name('WinAnsiEncoding'),
        }),
      )
    }
  }
  install('Font', nextFonts, fontFaces.length > 0)

  if (nextRes.keys().length > 0) pageNode.set(name('Resources'), nextRes)
  else pageNode.delete(name('Resources'))
}

/** Recompute the canonical base+resource digest for a verified page without altering stream wrappers. */
export async function computePageDigest(
  page: PDFPage,
  baseRefs: PDFRef[],
  gsPrefix?: string,
  fontPrefix?: string,
  includeEmptySubdicts: boolean | 'phase3' = false,
): Promise<{ g: Geometry; hash: string }> {
  const { g, media } = geometry(page)
  const hashes: string[] = []
  let budget = decodedContentLimit
  for (const ref of baseRefs) {
    const bytes = await decode(page.doc.context.lookup(ref), Math.min(budget, 4 * 1024 * 1024))
    budget -= bytes.length
    hashes.push(await digest(bytes))
  }
  const resHash = await resourceHash(page, gsPrefix, fontPrefix, includeEmptySubdicts)
  const hash = await digest(JSON.stringify([media, g.crop, g.rotation, g.unit, hashes, resHash]))
  return { g, hash }
}

/** Write PieceInfo.xxIT_EditorDev and synchronize LastModified on a page node. */
export function writePagePieceInfo(
  doc: PDFDocument,
  pageNode: PDFPageLeaf,
  refs: { begin: PDFRef; end: PDFRef; data: PDFRef },
): void {
  const date = PDFString.fromDate(new Date())
  pageNode.set(modified, date)
  pageNode.set(
    pieces,
    doc.context.obj({
      [key.decodeText()]: {
        LastModified: date,
        Private: { Begin: refs.begin, End: refs.end, Data: refs.data },
      },
    }),
  )
}
