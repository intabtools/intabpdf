import { editorEligibility, outputLimit, sizeMessage } from './limits'
import { PDFName, PDFRawStream, PDFRef, type PDFContext, type PDFDocument, type PDFPageLeaf } from 'pdf-lib'
import { loadEditablePdf } from '../editablePdf'
import {
  computePageDigest,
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
import { fontResourcePrefix } from './textLayout'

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
          objects: p.objects.map((o) => cloneSceneObject(o)),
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

async function rewrite(input: Input, request: { scene: Scene | V1Scene; plain: boolean }): Promise<Uint8Array> {
  const { doc, ownedPages, info, scene: existingScene } = input
  const scene = normalizeSceneInput(request.scene)
  const plain = request.plain
  check(!existingScene || scene.id === existingScene.id)
  validateScene(
    scene,
    info.map((i) => i.g),
  )

  const c = doc.context
  const ownedByPage = new Map(ownedPages.map((o) => [o.page, o]))
  const targetByPage = new Map(scene.pages.map((p) => [p.page, p]))
  const touchedPages = new Set<number>()
  const changed = new Set<PDFRef>()

  const gsPrefix = opacityGsPrefix(scene.id)
  const fontPrefix = fontResourcePrefix(scene.id)

  for (let index = 0; index < info.length; index++) {
    const owned = ownedByPage.get(index)
    const target = targetByPage.get(index)
    if (!owned && !target) continue

    touchedPages.add(index)
    const { g, hash, base } = info[index]
    const node = doc.getPage(index).node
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
      )
      if (!plain) {
        const pageHash =
          indirect || (owned && owned.version !== 3)
            ? (await computePageDigest(doc.getPage(index), base, gsPrefix, fontPrefix)).hash
            : hash
        const data = owned?.data ?? c.nextRef()
        changed.add(data)
        c.assign(data, c.stream(await metadata(scene.id, pageHash, target)))
        writePagePieceInfo(doc, node, { begin, end, data })
      } else if (owned) {
        c.delete(owned.data)
      }
    } else if (owned) {
      syncPageEditorResources(doc, node, gsPrefix, [], fontPrefix, [])
      for (const ref of [owned.begin, owned.end, owned.data]) c.delete(ref)
    }

    check(canonicalResourcesString(c, node, gsPrefix, fontPrefix) === originalResources)
    node.set(PDFName.Contents, c.obj(expected))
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
