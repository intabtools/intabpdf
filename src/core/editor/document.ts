import { PDFName, PDFRawStream, PDFRef, type PDFContext, type PDFDocument, type PDFPageLeaf } from 'pdf-lib'
import { loadEditablePdf } from '../editablePdf'
import {
  hasOwnedGs,
  inspect,
  metadata,
  modified,
  pieces,
  stripEditorGsFromDict,
  syncPageExtGState,
  writePagePieceInfo,
} from './ownership'
import {
  artwork,
  check,
  fromV1Scene,
  inputLimit,
  opacityGsPrefix,
  pageOpacities,
  prefix,
  validateScene,
  type EditorRequest,
  type OpenResult,
  type Scene,
  type V1Scene,
} from './scene'

const name = PDFName.of

async function read(buffer: Uint8Array) {
  check(buffer.length && buffer.length <= inputLimit, 'The development editor supports PDFs up to 16 MiB.')
  const doc = await loadEditablePdf(buffer)
  return { doc, ...(await inspect(doc)) }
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
          objects: p.objects.map((o) => ({
            id: o.id,
            type: o.type,
            x: o.x,
            y: o.y,
            width: o.width,
            height: o.height,
            rotation: o.rotation,
            aspectLocked: o.aspectLocked,
            fillEnabled: o.fillEnabled,
            fillColor: o.fillColor,
            strokeEnabled: o.strokeEnabled,
            strokeColor: o.strokeColor,
            strokeWidth: o.strokeWidth,
            opacity: o.opacity,
            ...(o.groupId !== undefined ? { groupId: o.groupId } : {}),
          })),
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

function canonicalResourcesString(ctx: PDFContext, pageNode: PDFPageLeaf, gsPrefix: string): string {
  const cleaned = stripEditorGsFromDict(ctx, pageNode.Resources(), gsPrefix)
  return cleaned ? String(cleaned) : 'none'
}

// Compare every unrelated registered object, including annotation appearances,
// against the opened graph. Touched pages have a small explicit change set.
function verifyOriginal(
  input: Input,
  next: PDFDocument,
  touchedPages: Set<number>,
  changed: Set<PDFRef>,
  gsPrefix: string,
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
        canonicalResourcesString(input.doc.context, page.node, gsPrefix) ===
          canonicalResourcesString(next.context, next.getPage(i).node, gsPrefix),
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

async function rewrite(input: Input, request: { scene: Scene | V1Scene; plain: boolean }) {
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

  for (let index = 0; index < info.length; index++) {
    const owned = ownedByPage.get(index)
    const target = targetByPage.get(index)
    if (!owned && !target) continue

    touchedPages.add(index)
    const { g, hash, base } = info[index]
    const node = doc.getPage(index).node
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
      check(!hasOwnedGs(c, node, gsPrefix), 'Conflicting editor resource key detected.')
    }

    if (target && target.objects.length) {
      const begin = owned?.begin ?? c.nextRef()
      const end = owned?.end ?? c.nextRef()
      changed.add(begin)
      changed.add(end)
      c.assign(begin, c.stream(prefix))
      c.assign(end, c.stream(artwork(g, target.objects, scene.id)))
      expected = [begin, ...base, end]
      syncPageExtGState(doc, node, gsPrefix, pageOpacities(target.objects))
      if (!plain) {
        const data = owned?.data ?? c.nextRef()
        changed.add(data)
        c.assign(data, c.stream(await metadata(scene.id, hash, target)))
        writePagePieceInfo(doc, node, { begin, end, data })
      } else if (owned) {
        c.delete(owned.data)
      }
    } else if (owned) {
      syncPageExtGState(doc, node, gsPrefix, [])
      for (const ref of [owned.begin, owned.end, owned.data]) c.delete(ref)
    }

    node.set(PDFName.Contents, c.obj(expected))
  }

  const out = await doc.save({ updateFieldAppearances: false })
  const validated = await read(out)
  const expectedScene: Scene | null = !plain && scene.pages.length ? scene : null
  check(JSON.stringify(validated.scene) === JSON.stringify(expectedScene))
  check(
    validated.info.length === info.length &&
      validated.info.every(({ g }, i) => JSON.stringify(g) === JSON.stringify(info[i].g)),
  )
  verifyOriginal(input, validated.doc, touchedPages, changed, gsPrefix)
  for (const i of touchedPages) {
    check(String(validated.doc.getPage(i).node.Contents()) === String(doc.getPage(i).node.Contents()))
  }
  for (const r of changed) {
    check(String(c.lookup(r)) === String(validated.doc.context.lookup(r)))
  }
  return out
}

export async function openEditor(buffer: Uint8Array): Promise<OpenResult> {
  const input = await read(buffer)
  const scene = input.scene
  const background = scene
    ? await rewrite(input, { scene: { id: scene.id, pages: [] }, plain: true })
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
  return rewrite(await read(request.buffer), request)
}
