import { decode } from './streams'
import { MAX_SCENE_BYTES, InspectionLimitError } from './limits'
import {
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFName,
  PDFRef,
  type PDFDocument,
  type PDFPage,
  type PDFPageLeaf,
} from 'pdf-lib'
import {
  computePageDigest,
  documentHasAnyEditorData,
  geometry,
  hasOwnedPieceInfo,
  inspect,
  key,
  metadata,
  modified,
  pieces,
  references,
  stripEditorResourcesFromDict,
  syncPageEditorResources,
  writePagePieceInfo,
  type OwnedPage,
} from './ownership'
import {
  artwork,
  opacityGsPrefix,
  pageFontFaces,
  pageOpacities,
  prefix,
  validatePageScene,
  type Geometry,
  type PageScene,
} from './scene'
import {
  CURRENT_SCENE_VERSION,
  SYMBOL_FREE_SCENE_VERSION,
  sceneWriteVersion,
  type SupportedSceneVersion,
  type WritableSceneVersion,
  SUPPORTED_SCENE_VERSIONS,
  deterministicHexId,
  rebasePageSceneForPageRotation,
  rehomePageScene,
} from './sceneVersion'
import { isLiberation } from './liberation'
import { fontResourcePrefix, type FontFaceCode } from './textLayout'

const name = PDFName.of

export type EditorPageSnapshot = {
  page: number
  begin: PDFRef
  end: PDFRef
  data: PDFRef
  pageScene: PageScene
  version: SupportedSceneVersion
  g: Geometry
  baseCount: number
  baseRefs: PDFRef[]
  prevHash: string
  rotation: number
}

export type EditorDocumentSnapshot = {
  hasEditorData: boolean
  valid: boolean
  sceneId: string | null
  imageRefs?: Set<PDFRef>
  owned: EditorPageSnapshot[]
}

function readPrivateRefs(pageNode: PDFPageLeaf): { begin: PDFRef; end: PDFRef; data: PDFRef } | null {
  const piece = pageNode.get(pieces)
  if (!(piece instanceof PDFDict)) return null
  const entry = piece.get(key)
  if (!(entry instanceof PDFDict)) return null
  const priv = entry.get(name('Private'))
  if (!(priv instanceof PDFDict)) return null
  const begin = priv.get(name('Begin'))
  const end = priv.get(name('End'))
  const data = priv.get(name('Data'))
  if (begin instanceof PDFRef && end instanceof PDFRef && data instanceof PDFRef) {
    return { begin, end, data }
  }
  return null
}

function stripSingleInvalidPieceInfo(doc: PDFDocument, pageNode: PDFPageLeaf): void {
  const piece = pageNode.get(pieces)
  if (!(piece instanceof PDFDict) || !piece.has(key)) return
  const refs = readPrivateRefs(pageNode)
  piece.delete(key)
  if (piece.keys().length === 0) pageNode.delete(pieces)
  // Delete dangling Data stream only if no live indirect reference still points to it.
  if (refs) {
    try {
      const counts = references(doc)
      if (!counts.has(refs.data)) doc.context.delete(refs.data)
    } catch {
      // Skip stream deletion if document reference graph exceeds traversal limits.
    }
  }
}

async function rewriteOwnedPageRecord(
  doc: PDFDocument,
  page: PDFPage,
  targetSceneId: string,
  oldGsPrefix: string | undefined,
  oldFontPrefix: string | undefined,
  pageScene: PageScene,
  refs: { begin: PDFRef; end: PDFRef; data: PDFRef },
  baseRefs: PDFRef[],
  targetVersion: WritableSceneVersion = CURRENT_SCENE_VERSION,
): Promise<void> {
  const node = page.node
  const faces = pageFontFaces(pageScene.objects)
  const embedded = new Map<FontFaceCode, PDFRef>()
  for (const face of faces) {
    if (!isLiberation(face)) continue
    const fonts = node.Resources()?.lookup(name('Font'))
    const ref = fonts instanceof PDFDict && fonts.get(name(`${oldFontPrefix}${face}`))
    if (ref instanceof PDFRef) embedded.set(face, ref)
  }
  const newGsPrefix = opacityGsPrefix(targetSceneId)
  const newFontPrefix = targetVersion >= 3 ? fontResourcePrefix(targetSceneId) : undefined

  if (
    (oldGsPrefix && oldGsPrefix !== newGsPrefix) ||
    (oldFontPrefix && oldFontPrefix !== newFontPrefix)
  ) {
    const cleaned = stripEditorResourcesFromDict(doc.context, node.Resources(), oldGsPrefix ?? '', oldFontPrefix)
    if (cleaned) node.set(name('Resources'), cleaned)
    else node.delete(name('Resources'))
  }

  syncPageEditorResources(
    doc,
    node,
    newGsPrefix,
    pageOpacities(pageScene.objects),
    newFontPrefix,
    newFontPrefix ? faces : [],
    embedded,
  )
  const { g, hash } = await computePageDigest(page, baseRefs, newGsPrefix, newFontPrefix, targetVersion === 2 ? 'phase3' : false)

  doc.context.assign(refs.begin, doc.context.stream(prefix))
  doc.context.assign(refs.end, doc.context.stream(artwork(g, pageScene.objects, targetSceneId)))
  doc.context.assign(
    refs.data,
    doc.context.stream(new TextEncoder().encode(await metadata(targetSceneId, hash, pageScene, targetVersion))),
  )
  node.set(PDFName.Contents, doc.context.obj([refs.begin, ...baseRefs, refs.end]))
  writePagePieceInfo(doc, node, refs)
}

/**
 * Capture verified editor page snapshots before a tool mutates pages or resources.
 * Fast no-op when no page carries PieceInfo.xxIT_EditorDev.
 */
export async function snapshotOwnedPagesBeforeMutation(
  doc: PDFDocument,
): Promise<EditorDocumentSnapshot> {
  if (!documentHasAnyEditorData(doc)) {
    return { hasEditorData: false, valid: false, sceneId: null, owned: [] }
  }
  try {
    const inspected = await inspect(doc)
    const owned: EditorPageSnapshot[] = inspected.ownedPages.map((entry: OwnedPage) => {
      const pageInfo = inspected.info[entry.page]
      return {
        page: entry.page,
        begin: entry.begin,
        end: entry.end,
        data: entry.data,
        pageScene: entry.pageScene,
        version: entry.version,
        g: pageInfo.g,
        baseCount: pageInfo.base.length,
        baseRefs: pageInfo.base,
        prevHash: pageInfo.hash,
        rotation: pageInfo.g.rotation,
      }
    })
    return {
      hasEditorData: true,
      valid: true,
      imageRefs: new Set(inspected.images.edges.keys()),
      sceneId: inspected.scene?.id ?? null,
      owned,
    }
  } catch (error) {
    if (error instanceof InspectionLimitError) throw error
    // Inspection failure is not evidence of corruption. Only degrade a single,
    // demonstrably incomplete record. Never remove unverifiable sibling records.
    const candidates = doc.getPages().filter(p => hasOwnedPieceInfo(p.node))
    const refs = candidates.length === 1 && readPrivateRefs(candidates[0].node)
    if (!refs || references(doc).get(refs.data) !== 1) throw error
    const bytes = await decode(doc.context.lookup(refs.data), MAX_SCENE_BYTES)
    let record: unknown
    try {
      record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    } catch {
      throw error
    }
    // Future formats may not use our current object or checksum fields.
    if (!record || typeof record !== 'object' || !('version' in record) ||
        !SUPPORTED_SCENE_VERSIONS.some(version => version === record.version) ||
        !('id' in record) || Object.keys(record).length !== 2) throw error
    return { hasEditorData: true, valid: false, sceneId: null, owned: [] }
  }
}

export type MergeSourceTrackedPage = {
  sourceIndex: number
  sourceSceneId: string
  sourceVersion: SupportedSceneVersion
  targetPageIndex: number
  baseCount: number
  pageScene: PageScene
}

/**
 * Inspect an input PDF about to be copied by mergePdfs. If the source contains unverified or
 * malformed xxIT_EditorDev data, strip only the unverified xxIT_EditorDev entry so corrupt
 * metadata cannot poison healthy sources or masquerade as verified after merging.
 */
export async function prepareMergeSourceDoc(
  srcDoc: PDFDocument,
  sourceIndex: number,
  targetOffset: number,
): Promise<MergeSourceTrackedPage[]> {
  const snap = await snapshotOwnedPagesBeforeMutation(srcDoc)
  if (!snap.hasEditorData) return []
  if (!snap.valid || !snap.sceneId) {
    for (const page of srcDoc.getPages()) {
      stripSingleInvalidPieceInfo(srcDoc, page.node)
    }
    return []
  }
  return snap.owned.map((entry) => ({
    sourceIndex,
    sourceSceneId: snap.sceneId!,
    sourceVersion: entry.version,
    targetPageIndex: targetOffset + entry.page,
    baseCount: entry.baseCount,
    pageScene: entry.pageScene,
  }))
}

/**
 * Re-home copied editable pages onto a unified merged sceneId, deterministically remapping any
 * duplicate object/group IDs, absorbing optional appended page-number streams into base content,
 * and updating ExtGState prefixes and signed PieceInfo digests.
 */
export async function finalizeMergedEditorData(
  mergedDoc: PDFDocument,
  trackedPages: MergeSourceTrackedPage[],
): Promise<void> {
  if (trackedPages.length === 0) return

  const distinctSources = new Set(trackedPages.map((p) => p.sourceIndex))
  const unifiedSceneId =
    distinctSources.size === 1
      ? trackedPages[0].sourceSceneId
      : await deterministicHexId(
          'merge|' +
            trackedPages
              .map((p) => `${p.sourceIndex}:${p.targetPageIndex}:${p.sourceSceneId}`)
              .join('|'),
        )

  const usedEntityIds = new Set<string>([unifiedSceneId])
  const hasMultipleSources = distinctSources.size > 1
  const firstVersion = trackedPages[0].sourceVersion
  // All owned pages must share a version, including migrated v1 rectangles.
  const mergeTargetVersion: WritableSceneVersion = hasMultipleSources || firstVersion === 1
    ? sceneWriteVersion(trackedPages.map(entry => entry.pageScene))
    : firstVersion

  for (const entry of trackedPages) {
    const page = mergedDoc.getPage(entry.targetPageIndex)
    const node = page.node
    const refs = readPrivateRefs(node)
    if (!refs) throw new Error('Could not preserve editing information on a copied page.')

    const contents = node.Contents()
    if (!(contents instanceof PDFArray)) throw new Error('Could not verify copied page contents.')
    const allRefs = contents.asArray()
    const beginPos = allRefs.indexOf(refs.begin)
    const endPos = beginPos >= 0 ? allRefs.indexOf(refs.end, beginPos + 1) : -1
    if (beginPos < 0 || endPos !== beginPos + entry.baseCount + 1) {
      throw new Error('Could not preserve the editing stream order.')
    }

    const leadingRefs = allRefs.slice(0, beginPos).filter((r): r is PDFRef => r instanceof PDFRef)
    const origBaseRefs = allRefs.slice(beginPos + 1, endPos).filter((r): r is PDFRef => r instanceof PDFRef)
    const trailingRefs = allRefs.slice(endPos + 1).filter((r): r is PDFRef => r instanceof PDFRef)
    const baseRefs = [...leadingRefs, ...origBaseRefs, ...trailingRefs].map((ref) => {
      const resolved = mergedDoc.context.lookup(ref)
      if (resolved instanceof PDFContentStream) {
        return mergedDoc.context.register(
          mergedDoc.context.flateStream(resolved.getUnencodedContents()),
        )
      }
      return ref
    })

    const { pageScene: nextScene, changed } = await rehomePageScene(
      entry.pageScene,
      entry.targetPageIndex,
      usedEntityIds,
      `merge|${unifiedSceneId}|s${entry.sourceIndex}`,
    )

    const needsRewrite =
      leadingRefs.length > 0 ||
      trailingRefs.length > 0 ||
      unifiedSceneId !== entry.sourceSceneId ||
      changed ||
      (entry.sourceVersion === 1 && (hasMultipleSources || leadingRefs.length > 0 || trailingRefs.length > 0)) ||
      (hasMultipleSources && entry.sourceVersion !== mergeTargetVersion)

    if (needsRewrite) {
      await rewriteOwnedPageRecord(
        mergedDoc,
        page,
        unifiedSceneId,
        opacityGsPrefix(entry.sourceSceneId),
        entry.sourceVersion >= 3 ? fontResourcePrefix(entry.sourceSceneId) : undefined,
        nextScene,
        refs,
        baseRefs,
        mergeTargetVersion,
      )
    }
  }
}

/**
 * Visually rebase editable objects/groups on pages rotated by rotatePdfPages and update /End +
 * /PieceInfo. Degrades malformed/stale xxIT_EditorDev on rotated pages safely instead of
 * emitting inconsistent coordinates.
 */
export async function reconcileRotatedEditorPages(
  doc: PDFDocument,
  snapshot: EditorDocumentSnapshot,
  rotatedPageIndices: number[],
): Promise<void> {
  if (!snapshot.hasEditorData) return
  const rotatedSet = new Set(rotatedPageIndices)

  if (!snapshot.valid || !snapshot.sceneId) {
    for (const idx of rotatedSet) {
      if (idx >= 0 && idx < doc.getPageCount()) {
        stripSingleInvalidPieceInfo(doc, doc.getPage(idx).node)
      }
    }
    return
  }

  const sceneId = snapshot.sceneId
  const gsPrefix = opacityGsPrefix(sceneId)

  for (const owned of snapshot.owned) {
    if (!rotatedSet.has(owned.page)) continue
    const page = doc.getPage(owned.page)
    const newAngle = ((page.getRotation().angle % 360) + 360) % 360
    const delta = (((newAngle - owned.rotation) % 360) + 360) % 360
    if (delta !== 90 && delta !== 180 && delta !== 270) continue

    const rebased = rebasePageSceneForPageRotation(owned.pageScene, owned.g, delta)
    const { g: nextG } = geometry(page)
    validatePageScene(rebased, nextG, new Set([sceneId]), true)

    const fontPrefix = owned.version >= 3 ? fontResourcePrefix(sceneId) : undefined
    const targetVersion: WritableSceneVersion = owned.version === 1 ? SYMBOL_FREE_SCENE_VERSION : owned.version
    await rewriteOwnedPageRecord(
      doc,
      page,
      sceneId,
      gsPrefix,
      fontPrefix,
      rebased,
      { begin: owned.begin, end: owned.end, data: owned.data },
      owned.baseRefs,
      targetVersion,
    )
  }
}

/**
 * When compressPdf strips metadata, remove our PieceInfo-matching LastModified attribute before
 * stripDocumentMetadata deletes PieceInfo, keeping plain-equivalent page artwork intact without
 * leaving a false readonly LastModified sentinel.
 */
export function prepareCompressedEditorMetadataStrip(doc: PDFDocument): void {
  if (!documentHasAnyEditorData(doc)) return
  for (const page of doc.getPages()) {
    const node = page.node
    const piece = node.get(pieces)
    if (!(piece instanceof PDFDict)) continue
    const entry = piece.get(key)
    if (!(entry instanceof PDFDict)) continue
    const ownedDate = entry.get(modified)
    const pageDate = node.get(modified)
    if (ownedDate && pageDate && String(ownedDate) === String(pageDate)) {
      node.delete(modified)
    }
  }
}

/**
 * When compressPdf runs without stripping metadata, refresh base/resource digests on verified owned
 * pages whose embedded image XObjects were recompressed cleanly.
 */
export async function reconcileCompressedEditorPages(
  doc: PDFDocument,
  snapshot: EditorDocumentSnapshot,
): Promise<void> {
  if (!snapshot.hasEditorData || !snapshot.valid || !snapshot.sceneId) return
  const sceneId = snapshot.sceneId
  const gsPrefix = opacityGsPrefix(sceneId)

  for (const owned of snapshot.owned) {
    const page = doc.getPage(owned.page)
    const fontPrefix = owned.version >= 3 ? fontResourcePrefix(sceneId) : undefined
    const { hash } = await computePageDigest(page, owned.baseRefs, gsPrefix, fontPrefix, owned.version === 2 ? 'phase3' : false)
    if (hash === owned.prevHash) continue
    await rewriteOwnedPageRecord(
      doc,
      page,
      sceneId,
      gsPrefix,
      fontPrefix,
      owned.pageScene,
      { begin: owned.begin, end: owned.end, data: owned.data },
      owned.baseRefs,
      owned.version === 1 ? SYMBOL_FREE_SCENE_VERSION : owned.version,
    )
  }
}

/**
 * Reconcile verified editor metadata on a subset document produced by Split or Remove Pages when
 * pruneRemovedPageData promoted or pruned shared page resources.
 */
export async function reconcileSubsetEditorPages(
  outDoc: PDFDocument,
  sourceSnapshot: EditorDocumentSnapshot,
  keptSourceIndices: number[],
  keptPages: PDFPage[] = outDoc.getPages(),
): Promise<void> {
  if (!sourceSnapshot.hasEditorData || !sourceSnapshot.valid || !sourceSnapshot.sceneId) return
  const ownedBySourcePage = new Map(sourceSnapshot.owned.map((o) => [o.page, o]))
  const sceneId = sourceSnapshot.sceneId
  const gsPrefix = opacityGsPrefix(sceneId)

  for (let outIdx = 0; outIdx < keptSourceIndices.length; outIdx++) {
    const orig = ownedBySourcePage.get(keptSourceIndices[outIdx])
    if (!orig) continue
    const page = keptPages[outIdx]
    const refs = readPrivateRefs(page.node)
    if (!refs) throw new Error('Could not preserve editing information on a copied page.')
    const contents = page.node.Contents()
    if (!(contents instanceof PDFArray)) throw new Error('Could not verify copied page contents.')
    const baseRefs = contents.asArray().slice(1, -1).filter((r): r is PDFRef => r instanceof PDFRef)
    const fontPrefix = orig.version >= 3 ? fontResourcePrefix(sceneId) : undefined
    const { hash } = await computePageDigest(page, baseRefs, gsPrefix, fontPrefix, orig.version === 2 ? 'phase3' : false)
    if (hash === orig.prevHash) continue

    await rewriteOwnedPageRecord(
      outDoc,
      page,
      sceneId,
      gsPrefix,
      fontPrefix,
      { ...orig.pageScene, page: outIdx },
      refs,
      baseRefs,
      orig.version === 1 ? SYMBOL_FREE_SCENE_VERSION : orig.version,
    )
  }
}
