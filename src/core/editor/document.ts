import { sceneWriteVersion } from './sceneVersion'
import { changeImages, imageIds, embedImage, checkAssetBudget, type ImageAsset } from './assets'
import { materializeCroppedImageAsset } from './imageCrop'
import { editorEligibility, outputLimit, sizeMessage } from './limits'
import { PDFName, PDFRawStream, PDFRef, type PDFContext, type PDFDocument, type PDFPageLeaf } from 'pdf-lib'
import { loadEditablePdf } from '../editablePdf'
import {
  computePageDigest,
  references,
  hasOwnedResources,
  inspect,
  metadata,
  modified,
  pieces,
  stripEditorResourcesFromDict,
  syncPageEditorResources,
  writePagePieceInfo,
} from './ownership'
import {
  artwork,
  check,
  cloneSceneObject,
  fromV1Scene,
  inputLimit,
  isDefaultCrop,
  opacityGsPrefix,
  pageFontFaces,
  pageOpacities,
  prefix,
  validateScene,
  type EditorRequest,
  type OpenResult,
  type Scene,
  type V1Scene,
} from './scene'
import { installFace } from './cidFont'
import { loadFace } from './bundledFonts'
import { isLiberation, liberationMetrics, type LiberationFace } from './liberation'
import { FONT_FACE_META, fontResourcePrefix, type FontFaceCode } from './textLayout'

const name = PDFName.of

async function read(buffer: Uint8Array, output = false) {
  if (output) check(buffer.length <= outputLimit, 'The exported PDF exceeds the output budget. Reduce the edits or split the source PDF.')
  else check(buffer.length && !editorEligibility(buffer), sizeMessage)
  const doc = await loadEditablePdf(buffer)
  const inspected = await inspect(doc)
  if (!output && buffer.length > inputLimit) check(inspected.scene, sizeMessage)
  return { doc, ...inspected }
}

type Input = Awaited<ReturnType<typeof read>>

function normalizeSceneInput(input: Scene | V1Scene): Scene {
  if ('pages' in input) {
    return {
      id: input.id,
      pages: [...input.pages]
        .filter((p) => p.objects.length > 0)
        .sort((a, b) => a.page - b.page)
        .map((p) => ({
          page: p.page,
          objects: p.objects.map((o) => {
            const copy = cloneSceneObject(o)
            if ('strokeOpacity' in copy && copy.strokeOpacity === copy.opacity) delete copy.strokeOpacity
            if (copy.type === 'image' && isDefaultCrop(copy.crop)) delete copy.crop
            if (copy.type === 'text') {
              if (!copy.outlineEnabled) {
                delete copy.outlineEnabled
                delete copy.outlineColor
                delete copy.outlineWidth
                delete copy.outlineOpacity
              } else if (copy.outlineOpacity === copy.opacity) {
                delete copy.outlineOpacity
              }
            }
            return copy
          }),
          groups: (p.groups ?? []).map((g) => ({
            id: g.id,
            ...(g.parentId !== undefined ? { parentId: g.parentId } : {}),
            rotation: g.rotation,
          })),
        })),
    }
  }
  return fromV1Scene(input)
}

function canonicalResourcesString(
  ctx: PDFContext,
  pageNode: PDFPageLeaf,
  gsPrefix: string,
  fontPrefix: string,
): string {
  const cleaned = stripEditorResourcesFromDict(ctx, pageNode.Resources(), gsPrefix, fontPrefix)
  return cleaned ? cleaned.keys().map(k => String(k) + ':' + String(cleaned.get(k))).sort().join('\n') : 'none'
}

// Compare every unrelated registered object, including annotation appearances,
// against the opened graph. Touched pages have a small explicit change set.
function verifyOriginal(
  input: Input,
  next: PDFDocument,
  touchedPages: Set<number>,
  changed: Set<PDFRef>,
  gsPrefix: string,
  fontPrefix: string,
) {
  for (let i = 0; i < input.info.length; i++) {
    const page = input.doc.getPage(i)
    const leaf = page.node.clone()
    const saved = next.getPage(i).node.clone()
    if (touchedPages.has(i)) {
      for (const k of [pieces, modified, PDFName.Contents, name('Resources')]) {
        leaf.delete(k)
        saved.delete(k)
      }
      check(
        canonicalResourcesString(input.doc.context, page.node, gsPrefix, fontPrefix) ===
          canonicalResourcesString(next.context, next.getPage(i).node, gsPrefix, fontPrefix),
      )
    }
    check(String(leaf) === String(saved))
  }
  for (const [ref, v] of input.doc.context.enumerateIndirectObjects()) {
    if (changed.has(ref) || input.doc.getPages().some((p) => p.ref === ref)) continue
    const w = next.context.lookup(ref)
    if (v instanceof PDFRawStream) {
      check(
        w instanceof PDFRawStream &&
          String(v.dict) === String(w.dict) &&
          v.contents.length === w.contents.length &&
          v.contents.every((x, i) => x === w.contents[i]),
      )
    } else {
      check(String(v) === String(w))
    }
  }
}

async function rewrite(input: Input, request: { scene: Scene | V1Scene; plain: boolean; assets?: ImageAsset[] }): Promise<Uint8Array> {
  const { doc, ownedPages, info, scene: existingScene } = input
  const scene = normalizeSceneInput(request.scene)
  const plain = request.plain
  check(!existingScene || scene.id === existingScene.id)
  const faces = new Set<LiberationFace>()
  for (const page of scene.pages) {
    for (const face of pageFontFaces(page.objects)) if (isLiberation(face)) faces.add(face)
  }
  await Promise.all([...faces].map(loadFace))
  validateScene(
    scene,
    info.map((i) => i.g),
  )

  const c = doc.context
  const fonts = new Map<FontFaceCode, PDFRef>()
  for (const face of faces) {
    const { baseFont, bold, italic } = FONT_FACE_META[face]
    const font = installFace(c, baseFont, liberationMetrics(face), await loadFace(face), italic, bold)
    fonts.set(face, c.register(font))
  }
  const ownedByPage = new Map(ownedPages.map((o) => [o.page, o]))
  // Write the earliest supported format for the features in this document.
  const version = sceneWriteVersion(scene.pages)
  const touchedPages = new Set<number>()
  const changed = new Set<PDFRef>()
  const assets = new Map(input.images.assets)
  for (const asset of request.assets ?? []) assets.set(asset.id, asset)
  const cropCache = new Map<string, ImageAsset>()
  const effectiveScene: Scene = plain
    ? {
        id: scene.id,
        pages: await Promise.all(
          scene.pages.map(async (p) => ({
            ...p,
            objects: await Promise.all(
              p.objects.map(async (o) => {
                if (o.type !== 'image' || !o.crop || isDefaultCrop(o.crop)) return o
                const src = assets.get(o.asset)
                check(src, 'Missing image. Replace the image before saving.')
                const key = `${o.asset}:${o.crop.left}:${o.crop.top}:${o.crop.right}:${o.crop.bottom}`
                let cropped = cropCache.get(key)
                if (!cropped) {
                  cropped = await materializeCroppedImageAsset(src, o.crop)
                  cropCache.set(key, cropped)
                  assets.set(cropped.id, cropped)
                }
                const next = cloneSceneObject(o)
                next.asset = cropped.id
                delete next.crop
                return next
              }),
            ),
          })),
        ),
      }
    : scene
  const usedIds = new Set(effectiveScene.pages.flatMap((p) => [...imageIds(p.objects)]))
  checkAssetBudget(plain ? [...assets.values()].filter((a) => usedIds.has(a.id)) : [...assets.values()])
  const targetByPage = new Map(effectiveScene.pages.map((p) => [p.page, p]))
  const embedded = new Map<string, PDFRef>()

  const gsPrefix = opacityGsPrefix(scene.id)
  const fontPrefix = fontResourcePrefix(scene.id)

  for (let index = 0; index < info.length; index++) {
    const owned = ownedByPage.get(index)
    const target = targetByPage.get(index)
    if (!owned && !target) continue

    touchedPages.add(index)
    const { g, hash, base } = info[index]
    const node = doc.getPage(index).node
    const oldImages = imageIds(owned?.pageScene.objects ?? [])
    changeImages(node, oldImages, new Map())
    const originalResources = canonicalResourcesString(c, node, gsPrefix, fontPrefix)
    const indirect = ['Font', 'ExtGState'].some(k => node.Resources()?.get(name(k)) instanceof PDFRef)
    let expected = base

    if (owned) {
      node.delete(pieces)
      node.delete(modified)
      for (const r of [owned.begin, owned.end, owned.data]) changed.add(r)
    } else {
      check(
        !node.has(modified) || plain || !target,
        'Existing private modification dates cannot be replaced.',
      )
      check(!hasOwnedResources(c, node, gsPrefix, fontPrefix), 'Conflicting editor resource key detected.')
    }

    if (target && target.objects.length) {
      const begin = owned?.begin ?? c.nextRef()
      const end = owned?.end ?? c.nextRef()
      changed.add(begin)
      changed.add(end)
      c.assign(begin, c.stream(prefix))
      c.assign(end, c.stream(artwork(g, target.objects, scene.id)))
      expected = [begin, ...base, end]
      syncPageEditorResources(
        doc,
        node,
        gsPrefix,
        pageOpacities(target.objects),
        fontPrefix,
        pageFontFaces(target.objects),
        fonts,
      )
      const added = new Map<string, PDFRef>()
      for (const id of imageIds(target.objects)) {
        const asset = assets.get(id)
        check(asset, 'Missing image. Replace the image before saving.')
        let ref = embedded.get(id)
        if (!ref) {
          ref = await embedImage(doc, asset)
          embedded.set(id, ref)
        }
        added.set(id, ref)
      }
      check(canonicalResourcesString(c, node, gsPrefix, fontPrefix) === originalResources)
      changeImages(node, new Set(), added)
      if (!plain) {
        const pageHash =
          added.size || oldImages.size || indirect || (owned && owned.version !== version)
            ? (await computePageDigest(doc.getPage(index), base, gsPrefix, fontPrefix)).hash
            : hash
        const data = owned?.data ?? c.nextRef()
        changed.add(data)
        c.assign(data, c.stream(new TextEncoder().encode(await metadata(scene.id, pageHash, target, version))))
        writePagePieceInfo(doc, node, { begin, end, data })
      } else if (owned) {
        c.delete(owned.data)
      }
    } else if (owned) {
      syncPageEditorResources(doc, node, gsPrefix, [], fontPrefix, [])
      for (const ref of [owned.begin, owned.end, owned.data]) c.delete(ref)
    }

    if (!target?.objects.length) check(canonicalResourcesString(c, node, gsPrefix, fontPrefix) === originalResources)
    node.set(PDFName.Contents, c.obj(expected))
  }

  const replaced = [...input.images.edges.keys(), ...input.fonts.edges.keys()]
  for (const ref of replaced) c.delete(ref)
  if (replaced.length) {
    const remaining = references(doc)
    for (const ref of replaced) check(!remaining.has(ref), 'Editor resource is still in use.')
  }
  const out = await doc.save({ updateFieldAppearances: false })
  const validated = await read(out, true)
  const expectedScene: Scene | null = !plain && scene.pages.length ? scene : null
  check(JSON.stringify(validated.scene) === JSON.stringify(expectedScene))
  check(
    validated.info.length === info.length &&
      validated.info.every(({ g }, i) => JSON.stringify(g) === JSON.stringify(info[i].g)),
  )
  verifyOriginal(input, validated.doc, touchedPages, changed, gsPrefix, fontPrefix)
  for (const i of touchedPages) {
    check(String(validated.doc.getPage(i).node.Contents()) === String(doc.getPage(i).node.Contents()))
  }
  for (const r of changed) {
    check(String(c.lookup(r)) === String(validated.doc.context.lookup(r)))
  }
  if (!plain && out.length > inputLimit) {
    check(expectedScene, sizeMessage)
    await verifyBackground(validated)
  }
  return out
}

async function verifyBackground(input: Input): Promise<Uint8Array> {
  const background = await rewrite(input, { scene: { id: input.scene!.id, pages: [] }, plain: true })
  check(background.length <= inputLimit, sizeMessage)
  return background
}

export async function openEditor(buffer: Uint8Array): Promise<OpenResult> {
  const input = await read(buffer)
  const scene = input.scene
  const background = scene
    ? buffer.length > inputLimit
      ? await verifyBackground(input)
      : await rewrite(input, { scene: { id: scene.id, pages: [] }, plain: true })
    : undefined
  const readonlyPages = input.info.flatMap((item, i) => (item.readonly ? [i] : []))
  return {
    pages: input.info.map((i) => i.g),
    scene,
    background,
    ...(input.images.assets.size ? { assets: [...input.images.assets.values()] } : {}),
    ...(readonlyPages.length ? { readonlyPages } : {}),
  }
}

export async function saveEditor(request: EditorRequest | { buffer: Uint8Array; scene: V1Scene; plain: boolean }) {
  const input = await read(request.buffer)
  if (request.buffer.length > inputLimit) {
    // Verification consumes its graph. Only over-budget editable inputs require a second graph.
    await verifyBackground(await read(request.buffer))
  }
  return rewrite(input, request)
}
