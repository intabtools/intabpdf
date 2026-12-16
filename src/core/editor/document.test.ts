import { describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import {
  degrees,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFString,
} from 'pdf-lib'
import { createCanvas } from '@napi-rs/canvas'
import { saveEditor, openEditor } from './document'
import { computePageDigest, key, metadataV1, pieces } from './ownership'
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
  toDisplay,
  toPdf,
  type Scene,
  type V1Scene,
} from './scene'
import { fontResourcePrefix, matchesFontPrefix } from './textLayout'
import { checkBalance, decode } from './streams'
import { mergePdfs } from '../merge'
import { rotatePdfPages } from '../rotate'
import { compressPdf } from '../compress'
import { splitPdfPages } from '../split'
import { removePdfPages } from '../remove-pages'
import { reorderPdfPages } from '../reorder'
import { signPdf } from '../sign'

const n = PDFName.of
const r1 = createRect('1'.repeat(32), 12, 35, colors.blue)
const r2 = createRect('2'.repeat(32), 99, 41, colors.orange)
const scene: Scene = {
  id: '0'.repeat(32),
  pages: [{ page: 0, objects: [r1, r2], groups: [] }],
}

async function source() {
  const doc = await PDFDocument.create()
  for (const a of [0, 90, 180, 270]) {
    const p = doc.addPage()
    p.setMediaBox(-20, 10, 420.5, 550.5)
    p.setCropBox(-10, 20.75, 390.25, 510.5)
    p.node.set(n('UserUnit'), doc.context.obj(2))
    p.setRotation(degrees(a))
    p.drawText('Original (Q)', { x: 50, y: 130 })
  }
  return doc.save()
}

const save = (buffer: Uint8Array, s: Scene | V1Scene = scene, plain = false) =>
  saveEditor({ buffer, scene: s as Scene, plain })

function owned(doc: PDFDocument, pageIndex = 0) {
  return doc
    .getPage(pageIndex)
    .node.lookup(pieces, PDFDict)
    .lookup(key, PDFDict)
    .lookup(n('Private'), PDFDict)
}

function stream(dict: PDFDict, k: string) {
  const value = dict.lookup(n(k))
  if (!(value instanceof PDFRawStream)) throw new Error('Missing stream')
  return value
}

describe('editable PDF core', () => {
  it('uses a replaceable isolated stream and restores a clean background', async () => {
    const b = await source()
    const copy = b.slice()
    const two = await save(b)
    expect(b).toEqual(copy)
    const opened = await openEditor(two)
    expect(opened.scene).toEqual(scene)
    const original = await PDFDocument.load(b)
    const count = original.context.enumerateIndirectObjects().length
    for (const page of opened.pages) {
      for (const zoom of [0.25, 1, 1.375, 4]) {
        for (const dpr of [1, 2, 3]) {
          const x = 17.125
          const y = 87.75
          const p = toDisplay(
            page,
            ...(toPdf(page, (x * zoom * dpr) / dpr / zoom, (y * zoom * dpr) / dpr / zoom) as [
              number,
              number,
            ]),
          )
          expect(p.x).toBeCloseTo(x, 8)
          expect(p.y).toBeCloseTo(y, 8)
        }
      }
    }
    const initial = await PDFDocument.load(two)
    expect(initial.context.enumerateIndirectObjects()).toHaveLength(count + 3)
    expect(stream(owned(initial), 'Begin').getContentsString()).toBe(prefix)
    const sizes: number[] = []
    let result = two
    for (let x = 20; x < 45; x++) {
      const previous = (await openEditor(result)).scene!
      const next: Scene = {
        ...previous,
        pages: [{ ...previous.pages[0], objects: [{ ...previous.pages[0].objects[0], x }] }],
      }
      result = await save(result, next)
      const out = await PDFDocument.load(result)
      expect(out.context.enumerateIndirectObjects()).toHaveLength(count + 3)
      expect(stream(owned(out), 'End').getContentsString().match(/\bre [fBS]\b/g)).toHaveLength(1)
      expect(stream(owned(out), 'Data').getContentsString()).not.toContain(r2.id)
      sizes.push(result.length)
    }
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(128)
    for (const clean of [
      opened.background!,
      await save(two, { id: scene.id, pages: [] }),
      await save(two, scene, true),
    ]) {
      expect((await openEditor(clean)).scene).toBeNull()
      expect(new TextDecoder().decode(clean)).not.toContain(r1.id)
    }
    expect((await PDFDocument.load(opened.background!)).context.enumerateIndirectObjects()).toHaveLength(
      count,
    )
  }, 20000)

  it('persists rotated, stroked, translucent rectangles and cleans ExtGState cleanly', async () => {
    const b = await source()
    const transformed: Scene = {
      id: 'c'.repeat(32),
      pages: [
        {
          page: 1,
          groups: [],
          objects: [
            {
              id: 'd'.repeat(32),
              type: 'rect',
              x: 80,
              y: 95,
              width: 110,
              height: 60,
              rotation: 32.5,
              aspectLocked: true,
              fillEnabled: true,
              fillColor: '#16a34a',
              strokeEnabled: true,
              strokeColor: '#172554',
              strokeWidth: 4,
              opacity: 0.45,
            },
          ],
        },
      ],
    }
    const saved = await save(b, transformed)
    const opened = await openEditor(saved)
    expect(opened.scene).toEqual(transformed)
    const loaded = await PDFDocument.load(saved)
    const gs = loaded
      .getPage(1)
      .node.lookup(n('Resources'), PDFDict)
      .lookup(n('ExtGState'), PDFDict)
      .lookup(n('xxIT_cccccc_450'), PDFDict)
    expect(gs.lookup(n('ca'))?.toString()).toBe('0.45')

    // Tampered ExtGState is rejected
    const tampered = await PDFDocument.load(saved)
    tampered
      .getPage(1)
      .node.lookup(n('Resources'), PDFDict)
      .lookup(n('ExtGState'), PDFDict)
      .lookup(n('xxIT_cccccc_450'), PDFDict)
      .set(n('ca'), tampered.context.obj(0.9))
    await expect(openEditor(await tampered.save())).rejects.toThrow()

    // Plain PDF preserves artwork + ExtGState without scene metadata; delete-all cleans ExtGState
    const plain = await save(saved, transformed, true)
    expect((await openEditor(plain)).scene).toBeNull()
    const plainDoc = await PDFDocument.load(plain)
    expect(
      plainDoc
        .getPage(1)
        .node.lookup(n('Resources'), PDFDict)
        .lookup(n('ExtGState'), PDFDict)
        .has(n('xxIT_cccccc_450')),
    ).toBe(true)

    // Reopening plain-exported translucent PDF and adding another translucent object preserves BOTH ExtGStates
    const secondSession: Scene = {
      id: '7'.repeat(32),
      pages: [
        {
          page: 1,
          groups: [],
          objects: [{ ...transformed.pages[0].objects[0], id: '8'.repeat(32), opacity: 0.6 }],
        },
      ],
    }
    const reEdited = await save(plain, secondSession)
    const reEditedGs = (await PDFDocument.load(reEdited))
      .getPage(1)
      .node.lookup(n('Resources'), PDFDict)
      .lookup(n('ExtGState'), PDFDict)
    expect(reEditedGs.has(n('xxIT_cccccc_450'))).toBe(true)
    expect(reEditedGs.has(n('xxIT_777777_600'))).toBe(true)

    const cleared = await save(saved, { id: transformed.id, pages: [] })
    expect(
      (await PDFDocument.load(cleared))
        .getPage(1)
        .node.lookup(n('Resources'), PDFDict)
        .has(n('ExtGState')),
    ).toBe(false)

    // Inherited /Pages /Resources + shared indirect Resources ref remain intact on opacity edits
    const inhDoc = await PDFDocument.create()
    const sharedResRef = inhDoc.context.register(
      inhDoc.context.obj({
        ExtGState: { ForeignGS: inhDoc.context.obj({ Type: n('ExtGState'), ca: 0.3 }) },
      }),
    )
    const pA = inhDoc.addPage([400, 400])
    const pB = inhDoc.addPage([400, 400])
    pA.node.delete(n('Resources'))
    pB.node.delete(n('Resources'))
    inhDoc.catalog.lookup(n('Pages'), PDFDict).set(n('Resources'), sharedResRef)
    const inhBytes = await inhDoc.save()
    const inhScene: Scene = {
      id: '9'.repeat(32),
      pages: [
        {
          page: 0,
          groups: [],
          objects: [{ ...createRect('4'.repeat(32), 20, 20), opacity: 0.5 }],
        },
      ],
    }
    const inhSaved = await save(inhBytes, inhScene)
    const inhLoaded = await PDFDocument.load(inhSaved)
    const p0Gs = inhLoaded
      .getPage(0)
      .node.lookup(n('Resources'), PDFDict)
      .lookup(n('ExtGState'), PDFDict)
    expect(p0Gs.has(n('ForeignGS'))).toBe(true)
    expect(p0Gs.has(n('xxIT_999999_500'))).toBe(true)
    expect((await openEditor(inhSaved)).scene).toEqual(inhScene)
  })

  it('supports backwards-compatible Phase 1 v1 PDFs and multi-page grouped v2 scenes', async () => {
    const b = await source()
    const doc = await PDFDocument.load(b)
    const v1: V1Scene = {
      id: '0'.repeat(32),
      page: 0,
      objects: [
        { id: '1'.repeat(32), x: 12, y: 35, fill: 'blue' },
        { id: '2'.repeat(32), x: 99, y: 41, fill: 'orange' },
      ],
    }
    const tmpSave = await save(b, v1)
    const openedV2FromSave = await openEditor(tmpSave)
    expect(openedV2FromSave.scene).toEqual(scene)

    // Construct an actual version:1 stream to verify legacy v1 reopen
    const firstOpened = await openEditor(b)
    const basePage = doc.getPage(0)
    const c = doc.context
    const g0 = firstOpened.pages[0]
    const begin = c.register(c.stream(prefix))
    const end = c.register(c.stream(artworkV1(g0, v1.objects)))
    // Compute exact v1 metadata via existing inspect() base hash by replacing a fresh save
    const resDoc = await PDFDocument.load(await save(b, scene))
    const priv1 = owned(resDoc)
    const dataRaw = stream(priv1, 'Data').getContentsString()
    const v2Parsed = JSON.parse(dataRaw) as { base: string }
    const v1Meta = await metadataV1(v1.id, v2Parsed.base, v1.objects)
    resDoc.context.assign(priv1.get(n('End')) as PDFRef, resDoc.context.stream(artworkV1(g0, v1.objects)))
    resDoc.context.assign(priv1.get(n('Data')) as PDFRef, resDoc.context.stream(v1Meta))
    expect((await openEditor(await resDoc.save())).scene).toEqual(scene)
    void begin
    void end
    void basePage

    // Multi-page + group persistence + cycle rejection
    const gId = 'e'.repeat(32)
    const multi: Scene = {
      id: 'f'.repeat(32),
      pages: [
        {
          page: 0,
          groups: [{ id: gId, rotation: 15 }],
          objects: [
            { ...r1, groupId: gId },
            { ...r2, groupId: gId },
          ],
        },
        {
          page: 2,
          groups: [],
          objects: [createRect('3'.repeat(32), 40, 60, colors.orange)],
        },
      ],
    }
    const multiBytes = await save(b, multi)
    expect((await openEditor(multiBytes)).scene).toEqual(multi)

    // Delete objects on page 2 while keeping page 0 cleans page 2's PieceInfo & refs
    const shrunk: Scene = { id: multi.id, pages: [multi.pages[0]] }
    const shrunkBytes = await save(multiBytes, shrunk)
    const shrunkLoaded = await PDFDocument.load(shrunkBytes)
    expect(shrunkLoaded.getPage(2).node.has(pieces)).toBe(false)
    expect((await openEditor(shrunkBytes)).scene).toEqual(shrunk)

    // Reject cyclic groups and 1-item groups
    const badGroup: Scene = {
      id: 'a'.repeat(32),
      pages: [
        {
          page: 0,
          groups: [{ id: gId, parentId: gId, rotation: 0 }],
          objects: [{ ...r1, groupId: gId }, { ...r2, groupId: gId }],
        },
      ],
    }
    await expect(save(b, badGroup)).rejects.toThrow(/Cyclic/i)

    // Hostile/malformed v2 scene cases
    const gA = 'a'.repeat(32)
    const gB = 'b'.repeat(32)
    const hostileScenes: [string, Scene][] = [
      ['non-finite', { id: 'f'.repeat(32), pages: [{ page: 0, groups: [], objects: [{ ...r1, x: Number.NaN }] }] }],
      ['negative width', { id: 'f'.repeat(32), pages: [{ page: 0, groups: [], objects: [{ ...r1, width: -5 }] }] }],
      ['excessive strokeWidth', { id: 'f'.repeat(32), pages: [{ page: 0, groups: [], objects: [{ ...r1, strokeEnabled: true, strokeWidth: 40 }] }] }],
      ['too low opacity', { id: 'f'.repeat(32), pages: [{ page: 0, groups: [], objects: [{ ...r1, opacity: 0.01 }] }] }],
      ['cross-page dup id', { id: 'f'.repeat(32), pages: [{ page: 0, groups: [], objects: [r1] }, { page: 1, groups: [], objects: [r1] }] }],
      ['dangling groupId', { id: 'f'.repeat(32), pages: [{ page: 0, groups: [], objects: [{ ...r1, groupId: gA }] }] }],
      ['2-node cycle', { id: 'f'.repeat(32), pages: [{ page: 0, groups: [{ id: gA, parentId: gB, rotation: 0 }, { id: gB, parentId: gA, rotation: 0 }], objects: [{ ...r1, groupId: gA }, { ...r2, groupId: gB }] }] }],
      ['too many objects', { id: 'f'.repeat(32), pages: [{ page: 0, groups: [], objects: Array.from({ length: 65 }, (_, i) => ({ ...r1, id: (i + 1).toString(16).padStart(32, '0') })) }] }],
    ]
    for (const [label, sc] of hostileScenes) {
      await expect(save(b, sc), label).rejects.toThrow()
    }
  })

  it('checks ownership before replacement or preview', async () => {
    const b = await save(await source())
    for (const change of [
      'alias',
      'geometry',
      'resources',
      'art',
      'data',
      'version',
      'id',
      'foreign',
      'sign',
      'date',
      'checksum',
      'base',
      'array',
      'empty',
    ]) {
      const d = await PDFDocument.load(b)
      const c = d.context
      const p = d.getPage(0)
      const priv = owned(d)
      const data = stream(priv, 'Data')
      const raw = data.getContentsString()
      const body = JSON.parse(raw)
      if (change === 'alias') d.catalog.set(n('Other'), c.obj([priv.get(n('End'))!]))
      if (change === 'geometry') p.setRotation(degrees(90))
      if (change === 'resources') p.node.Resources()!.set(n('Extra'), c.obj(1))
      if (change === 'art') stream(priv, 'End').contents.fill(32)
      if (change === 'data') data.contents.fill(0)
      if (change === 'version') body.version = 4
      if (change === 'id') body.objects[1].id = body.objects[0].id
      if (change === 'empty') body.objects = []
      if (change === 'checksum') body.checksum = 'stale'
      if (change === 'foreign') p.node.lookup(pieces, PDFDict).set(n('Other'), c.obj({}))
      if (change === 'sign') d.catalog.set(n('Perms'), c.obj({}))
      if (change === 'date') p.node.set(n('LastModified'), PDFString.of('yesterday'))
      if (change === 'base') p.node.lookup(PDFName.Contents, PDFArray).set(1, c.register(c.stream('q Q')))
      if (change === 'array') p.node.set(PDFName.Contents, c.register(p.node.Contents()!))
      if (['version', 'id', 'empty', 'checksum'].includes(change)) {
        c.assign(priv.get(n('Data')) as PDFRef, c.stream(JSON.stringify(body)))
      }
      const bytes = await d.save()
      await expect(openEditor(bytes), change).rejects.toThrow()
      await expect(save(bytes), change).rejects.toThrow()
    }
  })

  it('declines ambiguous documents even on plain export', async () => {
    const b = await save(await source())
    for (const change of [
      'image',
      'signature',
      'page',
      'date',
      'missing',
      'orphan',
      'flate orphan',
      'large orphan',
      'large flate orphan',
      'duplicate key',
    ]) {
      const d = await PDFDocument.load(b)
      const c = d.context
      const p = d.getPage(0).node
      const priv = owned(d)
      const raw = stream(priv, 'Data').getContentsString()
      if (change === 'image') {
        c.register(c.stream('x', { Subtype: c.register(n('Image')), Width: 9000, Height: 9000 }))
      }
      if (change === 'signature') d.catalog.set(n('Example'), c.obj({ Type: c.register(n('Sig')) }))
      if (change === 'page') {
        p.set(n('Annots'), c.obj([{ Subtype: 'Link', Rect: [0, 0, 1, 1], P: d.getPage(1).ref }]))
      }
      if (change === 'date') {
        const invalid = PDFString.of('D:20260230000000Z')
        p.set(n('LastModified'), invalid)
        p.lookup(pieces, PDFDict).lookup(key, PDFDict).set(n('LastModified'), invalid)
      }
      if (change === 'missing') d.getPage(1).node.set(PDFName.Contents, c.nextRef())
      if (change === 'orphan') c.register(c.stream(raw))
      if (change === 'flate orphan') c.register(c.flateStream(raw))
      if (change === 'large orphan') c.register(c.stream(raw + ' '.repeat(4500)))
      if (change === 'large flate orphan') {
        const deflated = deflateSync(Buffer.concat([Buffer.from(raw), randomBytes(6000)]))
        expect(deflated.length).toBeGreaterThan(4096)
        c.register(
          PDFRawStream.of(c.obj({ Length: deflated.length, Filter: n('FlateDecode') }), deflated),
        )
      }
      if (change === 'duplicate key') {
        c.assign(priv.get(n('Data')) as PDFRef, c.stream('{"version":2,' + raw.slice(1)))
      }
      const bytes = await d.save()
      await expect(openEditor(bytes), change).rejects.toThrow()
      await expect(save(bytes, scene, true), change).rejects.toThrow()
    }
  })

  it('limits inflation and rejects unfinished graphics states', async () => {
    const doc = await PDFDocument.create()
    await expect(decode(doc.context.flateStream('x'.repeat(50000)), 4096)).rejects.toThrow()
    expect(() => checkBalance('q BT (Q) Tj ET % Q\n Q')).not.toThrow()
    expect(() =>
      checkBalance('/Artifact BMC\nq 0 0 595 842 re W* n\nEMC\nq 0 0 0 rg BT /F1 12 Tf (Tagged) Tj ET Q\nQ'),
    ).not.toThrow()
    for (const s of ['Q', 'q', 'BT', 'BI', 'q (unterminated', '/Span BMC', '<< [ >> ]']) {
      expect(() => checkBalance(s)).toThrow()
    }
  })

  it('opens tagged PDFs with interleaved BMC/q, v1 empty resource dicts, /Filter arrays, and benign stream keys', async () => {
    const tagged = await PDFDocument.create()
    const page = tagged.addPage([400, 300])
    const contentStream = tagged.context.flateStream(
      '/Artifact BMC\nq 0 0 400 300 re\nW* n\nEMC\n0 0 0 rg\n/Span << /MCID 0 >> BDC\nBT /F1 12 Tf 24 240 Td (LibreOffice tagged) Tj ET\nEMC\nQ',
    )
    contentStream.dict.set(n('DL'), tagged.context.obj(120))
    contentStream.dict.set(n('Filter'), tagged.context.obj([n('FlateDecode')]))
    page.node.set(n('Contents'), tagged.context.register(contentStream))

    const openedTagged = await openEditor(await tagged.save())
    expect(openedTagged.pages).toHaveLength(1)
    expect(openedTagged.scene).toBeNull()

    const taggedId = 'c'.repeat(32)
    const editedTagged = await save(await tagged.save(), {
      id: taggedId,
      pages: [{ page: 0, groups: [], objects: [createRect('a'.repeat(32), 40, 40, colors.blue)] }],
    })
    const reopenedTagged = await openEditor(editedTagged)
    expect(reopenedTagged.scene?.pages[0].objects.map((o) => o.id)).toEqual(['a'.repeat(32)])
    const plainTagged = await save(editedTagged, { id: taggedId, pages: [] }, true)
    expect((await openEditor(plainTagged)).scene).toBeNull()

    // Phase 1 v1 PDF whose unedited Resources had empty ExtGState and Font sub-dictionaries:
    // construct an authentic v1 metadata payload using the raw resourceHash (including empty subdicts).
    const v1Base = await PDFDocument.create()
    const v1Page = v1Base.addPage([400, 300])
    v1Page.node.set(
      n('Resources'),
      v1Base.context.obj({ ExtGState: {}, Font: {} }),
    )
    const v1Id = '0123456789abcdef0123456789abcdef'
    const v1Obj = { id: 'b'.repeat(32), x: 20, y: 20, fill: 'blue' as const }
    const v1Saved = await PDFDocument.load(
      await save(await v1Base.save(), { id: v1Id, page: 0, objects: [v1Obj] }),
    )
    const { g: v1G, hash: rawEmptyResHash } = await computePageDigest(v1Page, [], undefined, undefined, true)
    const v1Priv = owned(v1Saved)
    v1Saved.context.assign(v1Priv.get(n('End')) as PDFRef, v1Saved.context.stream(artworkV1(v1G, [v1Obj])))
    v1Saved.context.assign(
      v1Priv.get(n('Data')) as PDFRef,
      v1Saved.context.stream(await metadataV1(v1Id, rawEmptyResHash, [v1Obj])),
    )
    const v1Bytes = await v1Saved.save()
    const v1Opened = await openEditor(v1Bytes)
    expect(v1Opened.scene?.id).toBe(v1Id)
    expect(v1Opened.scene?.pages[0].objects).toHaveLength(1)
    // Saving a new edit (migrating v1 -> v3) onto that v1 empty-subdict PDF must succeed too
    const v1ReEdited = await save(v1Bytes, {
      id: v1Id,
      pages: [{ page: 0, groups: [], objects: [createRect('b'.repeat(32), 25, 25, colors.orange)] }],
    })
    expect((await openEditor(v1ReEdited)).scene?.pages[0].objects[0].x).toBe(25)

    // Unsupported DecodeParms predictor and non-FlateDecode filters still fail closed with clear messages
    const badFilterDoc = await PDFDocument.create()
    const bfPage = badFilterDoc.addPage([200, 200])
    const lzw = badFilterDoc.context.stream('x')
    lzw.dict.set(n('Filter'), n('LZWDecode'))
    bfPage.node.set(n('Contents'), badFilterDoc.context.register(lzw))
    await expect(openEditor(await badFilterDoc.save())).rejects.toThrow(/unsupported stream decoding/i)

    const badParmsDoc = await PDFDocument.create()
    const bpPage = badParmsDoc.addPage([200, 200])
    const dp = badParmsDoc.context.flateStream('0 0 0 rg')
    dp.dict.set(n('DecodeParms'), badParmsDoc.context.obj({ Predictor: 12 }))
    bpPage.node.set(n('Contents'), badParmsDoc.context.register(dp))
    await expect(openEditor(await badParmsDoc.save())).rejects.toThrow(/compressed stream parameters/i)
  })

  it('checks existing tool rewrites, preserves interop edits, and refuses externally altered pages', async () => {
    const b = await save(await source())
    const signed = await signPdf(b, createCanvas(5, 5).toBuffer('image/png'), { pageIndex: 0 })
    await expect(openEditor(signed)).rejects.toThrow()

    const merged = await openEditor(await mergePdfs([b, b]))
    expect(merged.scene?.pages.map((p) => p.page)).toEqual([0, 4])
    const mergedObjIds = merged.scene!.pages.flatMap((p) => p.objects.map((o) => o.id))
    expect(new Set(mergedObjIds).size).toBe(4)

    const rotated = await openEditor(await rotatePdfPages(b))
    expect(rotated.scene?.pages[0].objects[0].rotation).toBe(90)

    const split = await splitPdfPages(b, [{ start: 1, end: 1 }])
    for (const good of [
      split.outputs[0].bytes,
      await removePdfPages(b, [3]),
      await compressPdf(b, { stripMetadata: false }),
    ]) {
      expect((await openEditor(good)).scene).toEqual(scene)
    }
    expect((await openEditor(await reorderPdfPages(b, [3, 2, 1, 0]))).scene?.pages[0].page).toBe(3)
    expect((await openEditor(await removePdfPages(b, [0]))).scene).toBeNull()
    const stripped = await openEditor(await compressPdf(b, { stripMetadata: true }))
    expect(stripped.scene).toBeNull()
    expect(stripped.readonlyPages).toBeUndefined()
  })

  it('supports multi-stream boundaries, preserves foreign orphans and rejects upfront with clean errors', async () => {
    const doc = await PDFDocument.create()
    const c = doc.context
    const page = doc.addPage([300, 300])
    const s1 = c.register(c.stream('q 0 0 10 10 re f'))
    const s2 = c.register(c.stream('Q'))
    page.node.set(PDFName.Contents, c.obj([s1, s2]))
    const foreignData = Buffer.from('% foreign comment\n'.repeat(350))
    const foreignRef = c.register(c.stream(foreignData))
    const multiBytes = await doc.save({ useObjectStreams: false })
    expect((await openEditor(multiBytes)).scene).toBeNull()
    const singleScene: Scene = {
      id: 'a'.repeat(32),
      pages: [{ page: 0, objects: [createRect('b'.repeat(32), 20, 20, colors.blue)], groups: [] }],
    }
    const editedMulti = await save(multiBytes, singleScene)
    expect((await openEditor(editedMulti)).scene).toEqual(singleScene)
    const plainMulti = await save(editedMulti, singleScene, true)
    const loadedPlain = await PDFDocument.load(plainMulti)
    expect((loadedPlain.context.lookup(foreignRef) as PDFRawStream).contents).toEqual(
      new Uint8Array(foreignData),
    )

    const lmDoc = await PDFDocument.load(await source())
    lmDoc.getPage(0).node.set(n('LastModified'), PDFString.fromDate(new Date()))
    const lmBytes = await lmDoc.save()
    expect((await openEditor(lmBytes)).readonlyPages).toEqual([0])
    await expect(save(lmBytes, singleScene, false)).rejects.toThrow(/modification dates/i)
    expect((await openEditor(await save(lmBytes, singleScene, true))).scene).toBeNull()

    const editable = await save(await source())
    const cases: [string, (d: PDFDocument) => void][] = [
      [
        'bad json',
        (d) => d.context.assign(owned(d).get(n('Data')) as PDFRef, d.context.stream('{not json')),
      ],
      [
        'corrupt zlib',
        (d) =>
          d.context.assign(
            owned(d).get(n('Data')) as PDFRef,
            PDFRawStream.of(
              d.context.obj({ Length: 6, Filter: n('FlateDecode') }),
              new Uint8Array([120, 156, 255, 0, 1, 2]),
            ),
          ),
      ],
      [
        'missing image dims',
        (d) => d.context.register(d.context.stream('x', { Subtype: n('Image') })),
      ],
      [
        'bad annot rect',
        (d) =>
          d.getPage(0).node.set(n('Annots'), d.context.obj([{ Subtype: 'Link', Rect: ['bad'] }])),
      ],
    ]
    for (const [label, mutate] of cases) {
      const d = await PDFDocument.load(editable)
      mutate(d)
      const err = await openEditor(await d.save()).catch((e) => e as Error)
      expect(err, label).toBeInstanceOf(Error)
      if (!(err instanceof Error)) throw new Error('Expected error')
      expect(err.message, label).not.toMatch(/SyntaxError|Unexpected token|Expected instance of|zlib/i)
      if (label === 'bad json' || label === 'corrupt zlib') expect(err.cause, label).toBeDefined()
    }
  })

  it('persists Phase 4A v3 text, vector shapes and freehand paths with Font resource ownership and cleanup', async () => {
    const baseBytes = await source()
    const sceneId = 'f'.repeat(32)
    const fPfx = fontResourcePrefix(sceneId)
    const gsPfx = opacityGsPrefix(sceneId)
    const sceneV3: Scene = {
      id: sceneId,
      pages: [
        {
          page: 1, // rotation: 90, unit: 2, cropped
          groups: [],
          objects: [
            {
              ...createTextBox('1'.repeat(32), 40, 60, 'Alpha Phase4A\nSecond line', '#111827'),
              fontFamily: 'times',
              bold: true,
              italic: true,
              underline: true,
              strikeThrough: true,
              align: 'center',
              fontSize: 16,
              opacity: 0.85,
            },
            {
              ...createEllipse('2'.repeat(32), 200, 70, colors.orange),
              strokeEnabled: true,
              strokeColor: '#111827',
              strokeWidth: 3,
              rotation: 20,
              opacity: 0.7,
            },
            createLine('3'.repeat(32), 40, 180, colors.blue, 140),
            {
              ...createArrow('4'.repeat(32), 40, 220, colors.orange, 140),
              headStart: true,
              headEnd: true,
            },
            createFreehand(
              '5'.repeat(32),
              { x: 220, y: 180, width: 120, height: 60, points: [0, 0.2, 0.4, 0.9, 1, 0.1] },
              '#16a34a',
              3,
              0.8,
            ),
          ],
        },
      ],
    }

    // The old fixture painted a second line outside its 36 pt frame.
    await expect(save(baseBytes, sceneV3, false)).rejects.toThrow(/Text does not fit/)
    sceneV3.pages[0].objects[0].height = 48
    const savedBytes = await save(baseBytes, sceneV3, false)
    const opened = await openEditor(savedBytes)
    expect(opened.scene).toEqual(sceneV3)

    // Verify owned Font and ExtGState resources exist on page 1 alongside foreign font F1
    const doc = await PDFDocument.load(savedBytes)
    const res1 = doc.getPage(1).node.Resources()!
    const fonts = res1.lookup(PDFName.of('Font'), PDFDict)
    const gs = res1.lookup(PDFName.of('ExtGState'), PDFDict)
    expect(fonts.keys().some((k) => matchesFontPrefix(k.asString().replace(/^\//, ''), fPfx))).toBe(true)
    expect(gs.keys().some((k) => k.asString().replace(/^\//, '').startsWith(gsPfx))).toBe(true)

    // Verify PDF operator balance on exported streams
    const plainBytes = await save(savedBytes, sceneV3, true)
    expect((await openEditor(plainBytes)).scene).toBeNull()

    // Deleting all objects clears owned Font and ExtGState dictionaries cleanly without harming original fonts
    const clearedBytes = await save(savedBytes, { id: sceneId, pages: [] }, false)
    const clearedDoc = await PDFDocument.load(clearedBytes)
    const clearedFonts = clearedDoc.getPage(1).node.Resources()?.lookupMaybe(PDFName.of('Font'), PDFDict)
    const clearedGs = clearedDoc.getPage(1).node.Resources()?.lookupMaybe(PDFName.of('ExtGState'), PDFDict)
    expect(
      clearedFonts?.keys().some((k) => matchesFontPrefix(k.asString().replace(/^\//, ''), fPfx)) ?? false,
    ).toBe(false)
    expect(
      clearedGs?.keys().some((k) => k.asString().replace(/^\//, '').startsWith(gsPfx)) ?? false,
    ).toBe(false)
  })
})
