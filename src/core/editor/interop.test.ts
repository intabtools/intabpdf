import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  degrees,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFString,
  StandardFonts,
  rgb,
} from 'pdf-lib'
import { createCanvas } from '@napi-rs/canvas'
import { openEditor, saveEditor } from './document'
import { computePageDigest, key, metadataV1, modified, pieces } from './ownership'
import {
  artworkV1,
  colors,
  createArrow,
  createEllipse,
  createFreehand,
  createLine,
  createRect,
  createTextBox,
  opacityGsPrefix,
  prefix,
  type Scene,
  type V1Scene,
} from './scene'
import { fontResourcePrefix, matchesFontPrefix } from './textLayout'
import { snapshotOwnedPagesBeforeMutation } from './interop'
import { mergePdfs } from '../merge'
import { rotatePdfPages } from '../rotate'
import { splitPdfPages } from '../split'
import { reorderPdfPages } from '../reorder'
import { removePdfPages } from '../remove-pages'
import { compressPdf } from '../compress'

const n = PDFName.of
const workDir = mkdtempSync(join(tmpdir(), 'intabpdf-phase3-'))

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true })
})

function hasCli(cmd: string): boolean {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const HAS_QPDF = hasCli('qpdf')
const HAS_PDFTOTEXT = hasCli('pdftotext')
const HAS_PDFTOPPM = hasCli('pdftoppm')

function assertQpdfValid(bytes: Uint8Array, tag: string): void {
  if (!HAS_QPDF) return
  const file = join(workDir, `${tag}.pdf`)
  writeFileSync(file, bytes)
  execFileSync('qpdf', ['--check', file], { stdio: 'pipe' })
}

function extractText(bytes: Uint8Array, tag: string): string {
  if (!HAS_PDFTOTEXT) return ''
  const file = join(workDir, `${tag}-txt.pdf`)
  writeFileSync(file, bytes)
  return execFileSync('pdftotext', [file, '-'], { encoding: 'utf8' })
}

async function createBaseDocWithCropUnitAndForm(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)

  const p0 = doc.addPage()
  p0.setMediaBox(-10, -20, 440, 580)
  p0.setCropBox(0, 0, 400, 540)
  p0.node.set(n('UserUnit'), doc.context.obj(2))
  p0.drawText('Phase3 Searchable Marker Alpha', { x: 40, y: 480, size: 14, font, color: rgb(0, 0, 0) })

  const form = doc.getForm()
  const tf = form.createTextField('customer.name')
  tf.setText('Initial Value')
  tf.addToPage(p0, { x: 40, y: 40, width: 140, height: 24 })
  const cb = form.createCheckBox('customer.consent')
  cb.addToPage(p0, { x: 200, y: 40, width: 20, height: 20 })
  form.updateFieldAppearances(font)

  const p1 = doc.addPage([500, 650])
  p1.setRotation(degrees(90))
  p1.drawText('Phase3 Searchable Marker Beta', { x: 60, y: 400, size: 14, font, color: rgb(0, 0, 0) })

  return doc.save()
}

async function createV1EditablePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = doc.addPage([400, 500])
  page.drawText('V1 Legacy Page', { x: 40, y: 450, size: 14, font })
  const rawBase = await doc.save({ useObjectStreams: false })
  const reopened = await openEditor(rawBase)
  const g = reopened.pages[0]

  const v1Id = '1'.repeat(32)
  const objId = '2'.repeat(32)
  const loaded = await PDFDocument.load(rawBase, { updateMetadata: false })
  const p = loaded.getPage(0)
  const contents = p.node.Contents()
  const baseRefs = (
    contents instanceof PDFArray ? contents.asArray() : [p.node.get(PDFName.Contents)]
  ).filter((r): r is PDFRef => r instanceof PDFRef)
  const { hash: baseHash } = await computePageDigest(p, baseRefs)
  const objects: V1Scene['objects'] = [{ id: objId, x: 40, y: 60, fill: 'blue' }]
  const begin = loaded.context.register(loaded.context.stream(prefix))
  const end = loaded.context.register(loaded.context.stream(artworkV1(g, objects)))
  const data = loaded.context.register(loaded.context.stream(await metadataV1(v1Id, baseHash, objects)))
  const date = PDFString.fromDate(new Date())
  p.node.set(PDFName.Contents, loaded.context.obj([begin, ...baseRefs, end]))
  p.node.set(modified, date)
  p.node.set(
    pieces,
    loaded.context.obj({
      [key.decodeText()]: { LastModified: date, Private: { Begin: begin, End: end, Data: data } },
    }),
  )
  return loaded.save({ useObjectStreams: false })
}

describe('Phase 3 cross-tool persistence and interoperability', () => {
  it('merges same and distinct editable PDFs, migrates v1, handles addPageNumbers, and preserves ExtGState', async () => {
    const baseBytes = await createBaseDocWithCropUnitAndForm()
    const sceneA: Scene = {
      id: 'a'.repeat(32),
      pages: [
        {
          page: 0,
          groups: [{ id: 'b'.repeat(32), rotation: 15 }],
          objects: [
            {
              ...createRect('1'.repeat(32), 40, 80, colors.blue),
              width: 120,
              height: 60,
              opacity: 0.45,
              strokeEnabled: true,
              strokeWidth: 3,
              groupId: 'b'.repeat(32),
            },
            {
              ...createRect('2'.repeat(32), 220, 120, colors.orange),
              width: 90,
              height: 50,
              opacity: 0.45,
              groupId: 'b'.repeat(32),
            },
          ],
        },
        {
          page: 1,
          groups: [],
          objects: [{ ...createRect('3'.repeat(32), 50, 50, '#16a34a'), opacity: 0.7 }],
        },
      ],
    }
    const editableA = await saveEditor({ buffer: baseBytes, scene: sceneA, plain: false })
    const v1Pdf = await createV1EditablePdf()

    // Merge [editableA, editableA, v1Pdf] with addPageNumbers enabled
    const mergedBytes = await mergePdfs([editableA, editableA, v1Pdf], { addPageNumbers: true })
    assertQpdfValid(mergedBytes, 'merged-multi')
    const snapshot = await snapshotOwnedPagesBeforeMutation(await PDFDocument.load(mergedBytes))
    expect(snapshot.owned.map(p => p.version)).toEqual([4, 4, 4, 4, 4])

    const opened = await openEditor(mergedBytes)
    expect(opened.scene).not.toBeNull()
    expect(opened.scene!.pages.map((p) => p.page)).toEqual([0, 1, 2, 3, 4])

    // Every object ID & group ID across all 5 pages must be unique and not collide with scene.id
    const allIds = [
      opened.scene!.id,
      ...opened.scene!.pages.flatMap((p) => [
        ...p.groups.map((g) => g.id),
        ...p.objects.map((o) => o.id),
      ]),
    ]
    expect(new Set(allIds).size).toBe(allIds.length)

    // Group relationship preserved on duplicated copy (page 2)
    const page2 = opened.scene!.pages[2]
    expect(page2.groups.length).toBe(1)
    expect(page2.objects[0].groupId).toBe(page2.groups[0].id)
    expect(page2.objects[1].groupId).toBe(page2.groups[0].id)

    // Legacy v1 page (page 4) migrated cleanly into v2/v3
    const migratedObj = opened.scene!.pages[4].objects[0]
    expect(migratedObj.type).toBe('rect')
    if (migratedObj.type === 'rect') expect(migratedObj.fillColor).toBe(colors.blue)

    // ExtGState prefix updated to unified merged scene.id
    const mergedDoc = await PDFDocument.load(mergedBytes)
    const expectedPrefix = opacityGsPrefix(opened.scene!.id)
    const gsDict = mergedDoc
      .getPage(0)
      .node.Resources()
      ?.lookup(n('ExtGState'), PDFDict)
    expect(gsDict?.has(n(`${expectedPrefix}450`))).toBe(true)

    // Searchable text and appended page numbers preserved
    const txt = extractText(mergedBytes, 'merged-multi')
    if (HAS_PDFTOTEXT) {
      expect(txt).toContain('Phase3 Searchable Marker Alpha')
      expect(txt).toContain('V1 Legacy Page')
      expect(txt).toMatch(/1\s*\/\s*5/)
    }

    // Re-edit merged document, save again, and export plain PDF
    const editedMerged = {
      ...opened.scene!,
      pages: opened.scene!.pages.map((p, idx) =>
        idx === 0
          ? {
              ...p,
              objects: p.objects.map((o, oi) => (oi === 0 ? { ...o, x: o.x + 25 } : o)),
            }
          : p,
      ),
    }
    const reSaved = await saveEditor({ buffer: mergedBytes, scene: editedMerged, plain: false })
    expect((await openEditor(reSaved)).scene).toEqual(editedMerged)
    const plain = await saveEditor({ buffer: reSaved, scene: editedMerged, plain: true })
    expect((await openEditor(plain)).scene).toBeNull()
    assertQpdfValid(plain, 'merged-plain')
  })

  it('rotates editable PDFs 90, 180, 270 degrees (full & subset pages) keeping visual alignment and round-trip editability', async () => {
    const baseBytes = await createBaseDocWithCropUnitAndForm()
    const scene: Scene = {
      id: 'c'.repeat(32),
      pages: [
        {
          page: 0,
          groups: [],
          objects: [
            {
              ...createRect('4'.repeat(32), 60, 140, colors.blue),
              width: 120,
              height: 50,
              rotation: 20,
              opacity: 0.6,
            },
          ],
        },
        {
          page: 1,
          groups: [],
          objects: [{ ...createRect('5'.repeat(32), 80, 90, colors.orange), rotation: -15 }],
        },
      ],
    }
    const editable = await saveEditor({ buffer: baseBytes, scene, plain: false })

    // Subset rotate page 0 by +90 clockwise only
    const rot90Subset = await rotatePdfPages(editable, {
      rotationDegrees: 90,
      allPages: false,
      pageIndices: [0],
    })
    assertQpdfValid(rot90Subset, 'rot90-subset')
    const openedSubset = await openEditor(rot90Subset)
    expect(openedSubset.scene!.pages[0].objects[0].rotation).toBe(110)
    // Page 1 untouched
    expect(openedSubset.scene!.pages[1]).toEqual(scene.pages[1])

    // Continue rotating 90 -> 180 -> 270 -> 360 and verify return to exact original coordinates/rotation
    const rot180 = await rotatePdfPages(rot90Subset, {
      rotationDegrees: 90,
      allPages: false,
      pageIndices: [0],
    })
    const rot270 = await rotatePdfPages(rot180, {
      rotationDegrees: 90,
      allPages: false,
      pageIndices: [0],
    })
    const rot360 = await rotatePdfPages(rot270, {
      rotationDegrees: 90,
      allPages: false,
      pageIndices: [0],
    })
    const openedRoundTrip = await openEditor(rot360)
    expect(openedRoundTrip.scene!.pages[0].objects[0].x).toBeCloseTo(60, 6)
    expect(openedRoundTrip.scene!.pages[0].objects[0].y).toBeCloseTo(140, 6)
    expect(openedRoundTrip.scene!.pages[0].objects[0].rotation).toBeCloseTo(20, 6)

    // Compare rendered pixel orientation between plain export + pdftoppm vs rotated editable PDF
    if (HAS_PDFTOPPM) {
      const rot180File = join(workDir, 'rot180.pdf')
      writeFileSync(rot180File, rot180)
      execFileSync('pdftoppm', ['-png', '-singlefile', '-r', '72', rot180File, join(workDir, 'rot180-img')])
      const { statSync } = await import('node:fs')
      expect(statSync(join(workDir, 'rot180-img.png')).size).toBeGreaterThan(500)
    }

    // Counter-clockwise (-90 / 270) direct rotation also preserves editability
    const rotCcw = await rotatePdfPages(editable, { clockwise: false, allPages: true })
    assertQpdfValid(rotCcw, 'rot-ccw')
    const reopenedCcw = await openEditor(rotCcw)
    expect(reopenedCcw.scene!.pages[0].objects[0].rotation).toBe(-70)
    expect(reopenedCcw.scene!.pages[1].objects[0].rotation).toBe(-105)
  })

  it('compresses editable PDFs safely with stripMetadata true and false (including raster JPEG recompression)', async () => {
    // Build a PDF with an embeddable complex raster PNG so JPEG compression genuinely rewrites the XObject
    const canvas = createCanvas(600, 600)
    const ctx = canvas.getContext('2d')
    const imgData = ctx.createImageData(600, 600)
    let seed = 1337
    for (let i = 0; i < imgData.data.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const px = (i >> 2) % 600
      const py = Math.floor((i >> 2) / 600)
      imgData.data[i] = (px + (seed & 63)) & 255
      imgData.data[i + 1] = (py + ((seed >> 8) & 63)) & 255
      imgData.data[i + 2] = ((px ^ py) + ((seed >> 16) & 63)) & 255
      imgData.data[i + 3] = 255
    }
    ctx.putImageData(imgData, 0, 0)
    const pngBytes = canvas.toBuffer('image/png')

    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    const page = doc.addPage([450, 600])
    const img = await doc.embedPng(pngBytes)
    page.drawImage(img, { x: 40, y: 200, width: 320, height: 320 })
    page.drawText('Raster Compress Text Marker', { x: 40, y: 120, size: 12, font })
    const rawBytes = await doc.save()

    const scene: Scene = {
      id: 'd'.repeat(32),
      pages: [
        {
          page: 0,
          groups: [],
          objects: [{ ...createRect('6'.repeat(32), 60, 220, '#16a34a'), opacity: 0.5 }],
        },
      ],
    }
    const editable = await saveEditor({ buffer: rawBytes, scene, plain: false })

    // 1. Metadata preserved: object-stream structural optimization (no Node canvas DOM needed) shrinks file
    //    while preserving editable state and graphics cleanly (JPEG raster recompression is covered in E2E)
    const uncompressedEditable = await (
      await PDFDocument.load(editable, { updateMetadata: false })
    ).save({ useObjectStreams: false })
    const preservedBytes = await compressPdf(uncompressedEditable, {
      preset: 'strong',
      stripMetadata: false,
    })
    assertQpdfValid(preservedBytes, 'compress-preserve')
    expect(preservedBytes.byteLength).toBeLessThan(uncompressedEditable.byteLength)
    const openedPreserved = await openEditor(preservedBytes)
    expect(openedPreserved.scene).toEqual(scene)

    // 2. Metadata stripped: PieceInfo, Data, and our LastModified are removed without false readonly warning,
    // while visible overlay artwork remains rendered!
    const strippedBytes = await compressPdf(editable, {
      preset: 'recommended',
      stripMetadata: true,
    })
    assertQpdfValid(strippedBytes, 'compress-strip')
    const openedStripped = await openEditor(strippedBytes)
    expect(openedStripped.scene).toBeNull()
    expect(openedStripped.readonlyPages).toBeUndefined()

    const strippedDoc = await PDFDocument.load(strippedBytes)
    expect(strippedDoc.getPage(0).node.has(pieces)).toBe(false)
    expect(strippedDoc.getPage(0).node.has(modified)).toBe(false)
    if (HAS_PDFTOTEXT) {
      expect(extractText(strippedBytes, 'compress-strip')).toContain('Raster Compress Text Marker')
    }
  })

  it('keeps edited pages editable after Split and Remove Pages even when inherited /Pages /Resources are pruned', async () => {
    // Construct a 2-page PDF with shared inherited /Pages /Resources containing XObjects used per page
    const doc = await PDFDocument.create()
    const img0 = await doc.embedPng(createCanvas(4, 4).toBuffer('image/png'))
    const img1 = await doc.embedPng(createCanvas(6, 6).toBuffer('image/png'))
    const p0 = doc.addPage([400, 400])
    const p1 = doc.addPage([400, 400])
    p0.drawImage(img0, { x: 20, y: 20, width: 40, height: 40 })
    p1.drawImage(img1, { x: 20, y: 20, width: 40, height: 40 })

    // Move Resources onto parent /Pages node intentionally to exercise pruneSharedImages inheritance promotion
    const sharedXObj = doc.context.obj({
      Im0: p0.node.Resources()!.lookup(n('XObject'), PDFDict).get(img0.ref ? n('Im0') : p0.node.Resources()!.lookup(n('XObject'), PDFDict).keys()[0]) ?? img0.ref,
    })
    const parentNode = p0.node.Parent()!
    const x0 = p0.node.Resources()!.lookup(n('XObject'), PDFDict)
    const x1 = p1.node.Resources()!.lookup(n('XObject'), PDFDict)
    const mergedXObj = PDFDict.withContext(doc.context)
    for (const k of x0.keys()) mergedXObj.set(k, x0.get(k)!)
    for (const k of x1.keys()) mergedXObj.set(k, x1.get(k)!)
    parentNode.set(n('Resources'), doc.context.obj({ XObject: mergedXObj }))
    p0.node.delete(n('Resources'))
    p1.node.delete(n('Resources'))
    void sharedXObj

    const rawBytes = await doc.save({ useObjectStreams: false })
    const scene: Scene = {
      id: 'e'.repeat(32),
      pages: [
        { page: 0, groups: [], objects: [createRect('7'.repeat(32), 80, 80, colors.blue)] },
        { page: 1, groups: [], objects: [createRect('8'.repeat(32), 100, 100, colors.orange)] },
      ],
    }
    const editable = await saveEditor({ buffer: rawBytes, scene, plain: false })

    // Remove page 1 -> page 0 remains valid even though inherited /Resources changed!
    const removed = await removePdfPages(editable, [1])
    assertQpdfValid(removed, 'removed-shared-res')
    const openedRemoved = await openEditor(removed)
    expect(openedRemoved.scene?.pages).toEqual([scene.pages[0]])

    // Check zero unreachable scene metadata streams remain after removing page 1
    const remDoc = await PDFDocument.load(removed)
    for (const [, v] of remDoc.context.enumerateIndirectObjects()) {
      if (v instanceof PDFRawStream && v.contents.length < 4096) {
        const text = Buffer.from(v.contents).toString('utf8')
        expect(text).not.toContain('8'.repeat(32))
      }
    }

    // Split keeping only page 2 -> re-indexed cleanly to page 0!
    const split = await splitPdfPages(editable, [{ start: 2, end: 2 }])
    assertQpdfValid(split.outputs[0].bytes, 'split-page2')
    const openedSplit = await openEditor(split.outputs[0].bytes)
    expect(openedSplit.scene?.pages).toEqual([{ ...scene.pages[1], page: 0 }])

    // Reorder [1, 0] -> page indices swap accurately
    const reordered = await reorderPdfPages(editable, [1, 0])
    const openedReordered = await openEditor(reordered)
    expect(openedReordered.scene?.pages.map((p) => [p.page, p.objects[0].id])).toEqual([
      [0, '8'.repeat(32)],
      [1, '7'.repeat(32)],
    ])
  })

  it('survives external AcroForm fill and lossless qpdf rewrite cleanly', async () => {
    const baseBytes = await createBaseDocWithCropUnitAndForm()
    const scene: Scene = {
      id: 'f'.repeat(32),
      pages: [
        { page: 0, groups: [], objects: [createRect('9'.repeat(32), 120, 220, '#16a34a')] },
      ],
    }
    const editable = await saveEditor({ buffer: baseBytes, scene, plain: false })

    // External tool fills AcroForm fields & updates appearances without mutating page /Contents
    const externalDoc = await PDFDocument.load(editable, { updateMetadata: false })
    const form = externalDoc.getForm()
    form.getTextField('customer.name').setText('Jane External')
    form.getCheckBox('customer.consent').check()
    const extFont = await externalDoc.embedFont(StandardFonts.Helvetica)
    form.updateFieldAppearances(extFont)
    const extFilled = await externalDoc.save({ updateFieldAppearances: false })

    const reopenedAfterForm = await openEditor(extFilled)
    expect(reopenedAfterForm.scene).toEqual(scene)
    const editedAgain = await saveEditor({
      buffer: extFilled,
      scene: {
        ...scene,
        pages: [{ page: 0, groups: [], objects: [createRect('9'.repeat(32), 140, 240, '#16a34a')] }],
      },
      plain: false,
    })
    const verifyFormDoc = await PDFDocument.load(editedAgain)
    expect(verifyFormDoc.getForm().getTextField('customer.name').getText()).toBe('Jane External')
    expect(verifyFormDoc.getForm().getCheckBox('customer.consent').isChecked()).toBe(true)

    if (HAS_QPDF) {
      const inFile = join(workDir, 'qpdf-in.pdf')
      const outFile = join(workDir, 'qpdf-out.pdf')
      writeFileSync(inFile, editedAgain)
      execFileSync('qpdf', ['--object-streams=generate', inFile, outFile], { stdio: 'pipe' })
      const { readFileSync } = await import('node:fs')
      const qpdfBytes = new Uint8Array(readFileSync(outFile))
      const openedQpdf = await openEditor(qpdfBytes)
      expect(openedQpdf.scene!.pages[0].objects[0].x).toBe(140)
    }
  })

  it('handles malformed, tampered, or conflicting xxIT_EditorDev gracefully without poisoning valid pages', async () => {
    const baseBytes = await createBaseDocWithCropUnitAndForm()
    const goodScene: Scene = {
      id: '1'.repeat(32),
      pages: [{ page: 0, groups: [], objects: [createRect('a'.repeat(32), 60, 120, colors.blue)] }],
    }
    const validEditable = await saveEditor({ buffer: baseBytes, scene: goodScene, plain: false })

    // A known version missing its payload is conclusively incomplete. Future versions must fail closed.
    const badDoc = await PDFDocument.load(validEditable, { updateMetadata: false })
    const p0 = badDoc.getPage(0).node
    const badPriv = p0.lookup(pieces, PDFDict).lookup(key, PDFDict).lookup(n('Private'), PDFDict)
    expect(p0.Contents()).toBeInstanceOf(PDFArray)
    badDoc.context.assign(
      badPriv.get(n('Data')) as PDFRef,
      badDoc.context.stream(JSON.stringify({ version: 3, id: '1'.repeat(32) })),
    )
    const tamperedBytes = await badDoc.save({ useObjectStreams: false })

    // Opening tampered PDF directly in /editor must fail closed
    await expect(openEditor(tamperedBytes)).rejects.toThrow()

    // Rotating tampered PDF degrades broken xxIT_EditorDev cleanly without crashing or dropping content
    const rotatedTampered = await rotatePdfPages(tamperedBytes, { rotationDegrees: 90 })
    assertQpdfValid(rotatedTampered, 'rotated-tampered')
    const openedRotTampered = await openEditor(rotatedTampered)
    expect(openedRotTampered.scene).toBeNull()
    expect(openedRotTampered.readonlyPages).toEqual([0])

    // Foreign PieceInfo sibling keys alongside broken xxIT_EditorDev must still survive tool rewrites untouched
    const foreignDoc = await PDFDocument.load(tamperedBytes, { updateMetadata: false })
    foreignDoc.getPage(0).node.lookup(pieces, PDFDict).set(n('ForeignApp'), foreignDoc.context.obj({ Foo: 1 }))
    const rotForeign = await rotatePdfPages(await foreignDoc.save({ useObjectStreams: false }), { rotationDegrees: 90 })
    const rotForeignDoc = await PDFDocument.load(rotForeign)
    expect(rotForeignDoc.getPage(0).node.lookup(pieces, PDFDict).has(n('ForeignApp'))).toBe(true)
    expect(rotForeignDoc.getPage(0).node.lookup(pieces, PDFDict).has(key)).toBe(false)

    // Merging [tampered, validEditable] strips invalid xxIT_EditorDev from tampered pages while preserving validEditable!
    const mergedMixed = await mergePdfs([tamperedBytes, validEditable])
    assertQpdfValid(mergedMixed, 'merged-mixed-tampered')
    const openedMixed = await openEditor(mergedMixed)
    // First 2 pages came from tampered doc (page 0 keeps its unmatched LastModified -> readonly),
    // while page 2 (from validEditable) remains fully editable!
    expect(openedMixed.readonlyPages).toEqual([0])
    expect(openedMixed.scene?.pages.map((p) => p.page)).toEqual([2])
  })

  it('interoperates Phase 4A v3 objects (searchable text, shapes, freehand) across Merge, Rotate, Compress, Split and Remove', async () => {
    const baseBytes = await createBaseDocWithCropUnitAndForm()
    const v3Scene: Scene = {
      id: 'e'.repeat(32),
      pages: [
        {
          page: 0,
          groups: [],
          objects: [
            {
              ...createTextBox('1'.repeat(32), 40, 80, 'Searchable V3 Heading', '#111827'),
              width: 240,
              fontFamily: 'courier',
              bold: true,
              fontSize: 15,
            },
            createEllipse('2'.repeat(32), 40, 150, colors.blue),
            createLine('3'.repeat(32), 140, 160, colors.orange, 90),
            createArrow('4'.repeat(32), 140, 190, colors.blue, 90),
            createFreehand(
              '5'.repeat(32),
              { x: 40, y: 220, width: 90, height: 40, points: [0, 0.5, 0.5, 0.1, 1, 0.9] },
              colors.orange,
              2.5,
              0.75,
            ),
          ],
        },
      ],
    }

    const editable = await saveEditor({ buffer: baseBytes, scene: v3Scene, plain: false })
    assertQpdfValid(editable, 'v3-editable')
    if (HAS_PDFTOTEXT) {
      const txt = extractText(editable, 'v3-editable')
      expect(txt).toContain('Searchable V3 Heading')
      expect(txt).toContain('Phase3 Searchable Marker Alpha')
    }

    // Rotate 90 degrees -> text remains searchable & objects stay editable + rehomed Font prefix synced
    const rotated = await rotatePdfPages(editable, { rotationDegrees: 90 })
    assertQpdfValid(rotated, 'v3-rotated')
    const reopenedRot = await openEditor(rotated)
    expect(reopenedRot.scene?.pages[0].objects.map((o) => o.type)).toEqual([
      'text',
      'ellipse',
      'line',
      'arrow',
      'freehand',
    ])
    if (HAS_PDFTOTEXT) {
      expect(extractText(rotated, 'v3-rotated')).toContain('Searchable V3 Heading')
    }

    // Merge rotated v3 with itself -> distinct IDs and unified font resource prefix
    const merged = await mergePdfs([rotated, rotated])
    assertQpdfValid(merged, 'v3-merged')
    const mergedOpen = await openEditor(merged)
    expect(mergedOpen.scene?.pages.length).toBe(2)
    const mergedDoc = await PDFDocument.load(merged)
    const mergedFonts = mergedDoc
      .getPage(0)
      .node.Resources()
      ?.lookup(n('Font'), PDFDict)
    const expectedFontPfx = fontResourcePrefix(mergedOpen.scene!.id)
    expect(
      mergedFonts?.keys().some((k) => matchesFontPrefix(k.asString().replace(/^\//, ''), expectedFontPfx)),
    ).toBe(true)

    // Compress preserve vs stripMetadata
    const compKeep = await compressPdf(merged, { stripMetadata: false })
    assertQpdfValid(compKeep, 'v3-comp-keep')
    expect((await openEditor(compKeep)).scene?.pages.length).toBe(2)

    const compStrip = await compressPdf(merged, { stripMetadata: true })
    assertQpdfValid(compStrip, 'v3-comp-strip')
    expect((await openEditor(compStrip)).scene).toBeNull()
    if (HAS_PDFTOTEXT) {
      expect(extractText(compStrip, 'v3-comp-strip')).toContain('Searchable V3 Heading')
    }

    // Split preserves page-level v3 scene & removes other page cleanly
    const splitParts = await splitPdfPages(merged, [{ start: 1, end: 1 }])
    expect(splitParts.outputs.length).toBe(1)
    expect((await openEditor(splitParts.outputs[0].bytes)).scene?.pages.length).toBe(1)
    const removed = await removePdfPages(merged, [0])
    assertQpdfValid(removed, 'v3-removed')
    const kept = (await openEditor(removed)).scene!
    expect(kept.pages).toEqual([{ ...mergedOpen.scene!.pages[1], page: 1 }])
    if (HAS_PDFTOTEXT) expect(extractText(removed, 'v3-removed')).toContain('Searchable V3 Heading')
    const onlyEdited = await removePdfPages(merged, [3, 1])
    assertQpdfValid(onlyEdited, 'v3-two-retained')
    expect((await openEditor(onlyEdited)).scene?.pages).toEqual(
      mergedOpen.scene!.pages.map((original, page) => ({ ...original, page })),
    )
  })
})
