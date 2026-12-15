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
  inputLimit,
  MAX_SCENE_BYTES,
  opacityGsPrefix,
  pageOpacities,
  prefix,
  toDisplay,
  validId,
  validatePageScene,
  validateV1Scene,
  type Geometry,
  type PageScene,
  type Scene,
  type V1Rectangle,
  type V1Scene,
} from './scene'
import { parseSceneMetadata } from './sceneVersion'
import { checkBalance, decode, digest } from './streams'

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
  version: 1 | 2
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
    check(--remaining >= 0 && depth < 64, 'This PDF exceeds the supported object structure limit.')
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
      check(w.asNumber() * h.asNumber() <= 25000000, 'Source image exceeds the decode limit.')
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
async function resourceHash(page: PDFPage, ownedGsPrefix?: string) {
  const refs = new Map<PDFRef, number>()
  let left = 50000
  async function walk(
    obj: PDFObject | undefined,
    depth: number,
    inResources = false,
    inExtGState = false,
  ): Promise<unknown> {
    check(depth < 48 && --left >= 0)
    if (obj instanceof PDFRef) {
      if (refs.has(obj)) return ['ref', refs.get(obj)]
      refs.set(obj, refs.size)
      const resolved = page.doc.context.lookup(obj)
      check(resolved)
      return ['def', await walk(resolved, depth + 1, inResources, inExtGState)]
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
        if (inResources && keyName === 'ExtGState') {
          const gsObj = page.doc.context.lookup(obj.get(k))
          if (gsObj instanceof PDFDict) {
            const nonEditorKeys = gsObj
              .keys()
              .filter((gk) => !matchesGsPrefix(gk.decodeText(), ownedGsPrefix))
            if (nonEditorKeys.length === 0) continue
          }
        }
        entries.push([
          String(k),
          await walk(obj.get(k), depth + 1, false, inResources && keyName === 'ExtGState'),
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
    const walked = (await walk(resolved, 0, true, false)) as [string, unknown][]
    if (walked.length === 0) return digest(JSON.stringify(String(undefined)))
    return digest(JSON.stringify(walked))
  }
  return digest(JSON.stringify(await walk(resolved, 0, true, false)))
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

export async function metadataV1(id: string, base: string, objects: V1Rectangle[]) {
  const body = { version: 1, id, base, objects }
  return JSON.stringify({ ...body, checksum: await digest(JSON.stringify(body)) })
}

export async function metadata(sceneId: string, base: string, pageScene: PageScene) {
  const body = {
    version: 2,
    id: sceneId,
    base,
    objects: pageScene.objects,
    groups: pageScene.groups,
  }
  return JSON.stringify({ ...body, checksum: await digest(JSON.stringify(body)) })
}

export async function inspect(doc: PDFDocument) {
  check(doc.getPageCount() <= 50, 'The development editor supports up to 50 pages.')
  check(!doc.catalog.has(name('Perms')), 'Certified PDFs cannot be edited.')
  const counts = references(doc)
  // pdf-lib also writes unreachable objects. Never copy a stranded scene into
  // a plain PDF or guess that an unreferenced stream is ours to delete.
  let orphanBudget = 1024 * 1024
  for (const [ref, value] of doc.context.enumerateIndirectObjects()) {
    if (counts.has(ref) || !(value instanceof PDFRawStream)) continue
    if (!value.dict.keys().every((k) => k === PDFName.Length || k === name('Filter'))) continue
    const large = value.contents.length > 4096
    const cap = large ? Math.min(128, orphanBudget) : Math.min(4096, orphanBudget)
    check(cap > 0, unsupported)
    const bytes = await decode(value, cap, large)
    orphanBudget -= bytes.length
    const prefixStr = new TextDecoder().decode(bytes)
    check(
      !prefixStr.startsWith('{"version":1,"id":"') && !prefixStr.startsWith('{"version":2,"id":"'),
      unsupported,
    )
  }
  const rawForm = doc.catalog.lookup(name('AcroForm'))
  check(!rawForm || rawForm instanceof PDFDict, 'Unsupported or invalid form structure.')
  check(rawForm?.lookup(name('NeedAppearances'))?.toString() !== 'true', 'Unreliable form appearances.')
  inspectForm(doc, false, false)

  const pages = doc.getPages()
  check(new Set(pages.map((p) => p.ref)).size === pages.length)

  const ownedPages: OwnedPage[] = []
  let sceneId: string | null = null
  const seenEntityIds = new Set<string>()
  let budget = inputLimit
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
    check(refs.length <= 512 && refs.every((r) => r instanceof PDFRef))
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
          if (err instanceof Error && err.message === 'PDF stream is too large for editing.') throw err
          throw new Error(unsupported, { cause: err })
        }
      }
      const raw = await readStream(record.data, MAX_SCENE_BYTES)
      const parsedMeta = parseSceneMetadata(raw, index)

      if (parsedMeta.version === 1) {
        const hash = await digest(
          JSON.stringify([media, g.crop, g.rotation, g.unit, hashes, await resourceHash(page)]),
        )
        check(ownedPages.length === 0, 'Mixed editor data versions are unsupported.')
        const v1: V1Scene = {
          page: index,
          id: parsedMeta.id,
          objects: parsedMeta.v1Objects,
        }
        validateV1Scene(v1, g)
        check(
          v1.objects.length &&
            raw === (await metadataV1(v1.id, hash, v1.objects)) &&
            (await readStream(record.begin, 16)) === prefix &&
            (await readStream(record.end, MAX_SCENE_BYTES)) === artworkV1(g, v1.objects),
          unsupported,
        )
        sceneId = v1.id
        for (const o of parsedMeta.pageScene.objects) seenEntityIds.add(o.id)
        ownedPages.push({ ...record, page: index, pageScene: parsedMeta.pageScene, version: 1 })
        info.push({ g, hash, base, readonly: false })
      } else {
        check(validId(parsedMeta.id), unsupported)
        if (sceneId === null) sceneId = parsedMeta.id
        else check(sceneId === parsedMeta.id, unsupported)
        if (!seenEntityIds.has(sceneId)) seenEntityIds.add(sceneId)

        const gsPrefix = opacityGsPrefix(sceneId)
        const hash = await digest(
          JSON.stringify([
            media,
            g.crop,
            g.rotation,
            g.unit,
            hashes,
            await resourceHash(page, gsPrefix),
          ]),
        )
        const pageScene = parsedMeta.pageScene
        validatePageScene(pageScene, g, seenEntityIds, true)
        verifyOwnedExtGState(page, gsPrefix, pageOpacities(pageScene.objects))
        check(
          raw === (await metadata(sceneId, hash, pageScene)) &&
            (await readStream(record.begin, 16)) === prefix &&
            (await readStream(record.end, MAX_SCENE_BYTES)) ===
              artwork(g, pageScene.objects, sceneId),
          unsupported,
        )
        ownedPages.push({ ...record, page: index, pageScene, version: 2 })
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

  return { info, ownedPages, scene }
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

/** Remove all ExtGState resource entries belonging to an editor session prefix. */
export function stripEditorGsFromDict(
  ctx: PDFContext,
  rawDict: PDFObject | undefined,
  gsPrefix: string,
): PDFDict | undefined {
  const dict = ctx.lookup(rawDict)
  if (!(dict instanceof PDFDict)) return undefined
  const out = PDFDict.withContext(ctx)
  for (const k of dict.keys()) {
    const keyText = k.decodeText()
    if (keyText === 'ExtGState') {
      const gs = ctx.lookup(dict.get(k))
      if (gs instanceof PDFDict) {
        const cleanGs = PDFDict.withContext(ctx)
        for (const gk of gs.keys()) {
          if (!matchesGsPrefix(gk.decodeText(), gsPrefix)) cleanGs.set(gk, gs.get(gk)!)
        }
        if (cleanGs.keys().length > 0) out.set(k, cleanGs)
      }
    } else {
      out.set(k, dict.get(k)!)
    }
  }
  return out.keys().length > 0 ? out : undefined
}

/** Check whether a page's effective Resources contain any ExtGState owned by gsPrefix. */
export function hasOwnedGs(ctx: PDFContext, pageNode: PDFPageLeaf, gsPrefix: string): boolean {
  const res = pageNode.Resources()
  if (!(res instanceof PDFDict)) return false
  const gs = ctx.lookup(res.get(name('ExtGState')))
  if (!(gs instanceof PDFDict)) return false
  return gs.keys().some((k) => matchesGsPrefix(k.decodeText(), gsPrefix))
}

/** Synchronize page ExtGState entries for the active session prefix without touching foreign keys. */
export function syncPageExtGState(
  doc: PDFDocument,
  pageNode: PDFPageLeaf,
  gsPrefix: string,
  opacities: number[],
): void {
  const ctx = doc.context
  if (!opacities.length) {
    if (!hasOwnedGs(ctx, pageNode, gsPrefix)) return
    const cleaned = stripEditorGsFromDict(ctx, pageNode.Resources(), gsPrefix)
    if (cleaned) pageNode.set(name('Resources'), cleaned)
    else pageNode.delete(name('Resources'))
    return
  }

  const nextRes = PDFDict.withContext(ctx)
  const existingRes = pageNode.Resources()
  if (existingRes instanceof PDFDict) {
    for (const k of existingRes.keys()) {
      if (k.decodeText() !== 'ExtGState') nextRes.set(k, existingRes.get(k)!)
    }
  }

  const nextGs = PDFDict.withContext(ctx)
  const existingGs =
    existingRes instanceof PDFDict ? ctx.lookup(existingRes.get(name('ExtGState'))) : undefined
  if (existingGs instanceof PDFDict) {
    for (const gk of existingGs.keys()) {
      if (!matchesGsPrefix(gk.decodeText(), gsPrefix)) nextGs.set(gk, existingGs.get(gk)!)
    }
  }

  for (const milli of opacities) {
    const alpha = milli / 1000
    nextGs.set(
      name(`${gsPrefix}${milli}`),
      ctx.obj({ Type: name('ExtGState'), ca: alpha, CA: alpha }),
    )
  }
  nextRes.set(name('ExtGState'), nextGs)
  pageNode.set(name('Resources'), nextRes)
}

/** Recompute the canonical base+resource digest for a verified page without altering stream wrappers. */
export async function computePageDigest(
  page: PDFPage,
  baseRefs: PDFRef[],
  gsPrefix?: string,
): Promise<{ g: Geometry; hash: string }> {
  const { g, media } = geometry(page)
  const hashes: string[] = []
  let budget = inputLimit
  for (const ref of baseRefs) {
    const bytes = await decode(page.doc.context.lookup(ref), Math.min(budget, 4 * 1024 * 1024))
    budget -= bytes.length
    hashes.push(await digest(bytes))
  }
  const resHash = await resourceHash(page, gsPrefix)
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
