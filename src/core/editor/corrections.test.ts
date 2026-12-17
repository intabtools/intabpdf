import { readFileSync } from 'node:fs'
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { rotatePdfPages } from '../rotate'
import { openEditor, saveEditor } from './document'
import { prepareMergeSourceDoc } from './interop'
import { inputLimit, InspectionLimitError, outputLimit, editorEligibility } from './limits'
import { key, pieces } from './ownership'
import { createLine, createRect, createTextBox, textBoxIssue, type Scene, type SceneObject } from './scene'
import { checkBalance } from './streams'

const n = PDFName.of
const id = '1'.repeat(32)
const obj = '2'.repeat(32)
const scene = (object: SceneObject): Scene => ({ id, pages: [{ page: 0, groups: [], objects: [object] }] })
const rect = scene(createRect(obj, 10, 10))
const fixture = () => new Uint8Array(readFileSync(new URL('./fixtures/phase3-empty-font.pdf', import.meta.url)))

function record(doc: PDFDocument) {
  const privateInfo = doc.getPage(0).node.lookup(pieces, PDFDict).lookup(key, PDFDict).lookup(n('Private'), PDFDict)
  return doc.context.lookup(privateInfo.get(n('Data'))) as PDFRawStream
}

describe('Editor ownership and output budgets', () => {
  it('reads a genuine Phase 3 empty Font record, rotates and migrates it without dropping objects', async () => {
    // Frozen with the writer from 1b5a897 using /Resources << /Font << >> >>.
    const buffer = fixture()
    expect(JSON.parse(record(await PDFDocument.load(buffer)).getContentsString()).version).toBe(2)
    expect((await openEditor(buffer)).scene).toEqual(rect)
    expect((await openEditor(await rotatePdfPages(buffer))).scene?.pages[0].objects[0].rotation).toBe(90)
    const out = await saveEditor({ buffer, scene: rect, plain: false })
    expect(JSON.parse(record(await PDFDocument.load(out)).getContentsString()).version).toBe(4)
    expect((await openEditor(out)).scene).toEqual(rect)
    const tampered = await PDFDocument.load(buffer)
    tampered.getPage(0).node.Resources()!.delete(n('Font'))
    await expect(openEditor(await tampered.save())).rejects.toThrow()
  })

  it.each(['Font', 'ExtGState'])('keeps shared indirect %s resources through edits, clearing and plain export', async category => {
    const doc = await PDFDocument.create()
    const c = doc.context
    const original = c.register(c.obj({ Foreign: category === 'Font'
      ? { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' }
      : { Type: 'ExtGState', CA: 0.4 } }))
    for (let i = 0; i < 2; i++) doc.addPage().node.set(n('Resources'), c.obj({ [category]: original }))
    const edit = scene({ ...createTextBox(obj, 40, 40), opacity: 0.75 })
    const saved = await saveEditor({ buffer: await doc.save(), scene: edit, plain: false })
    expect((await openEditor(saved)).scene).toEqual(edit)
    for (const [plain, next] of [[true, edit], [false, edit], [false, { id, pages: [] }]] as const) {
      const out = await saveEditor({ buffer: saved, scene: next as Scene, plain })
      const after = await PDFDocument.load(out)
      expect(after.getPage(1).node.Resources()!.get(n(category))).toBe(original)
      expect(after.getPage(0).node.Resources()!.lookup(n(category), PDFDict).has(n('Foreign'))).toBe(true)
      expect((await openEditor(out)).scene).toEqual(plain || !next.pages.length ? null : edit)
    }
  })

  it.each([true, false])('rejects orphan records with extra keys (compressed %s)', async compressed => {
    const doc = await PDFDocument.load(fixture())
    const bytes = record(doc).contents
    const props = { DL: bytes.length, Extra: 1 }
    doc.context.register(compressed ? doc.context.flateStream(bytes, props) : doc.context.stream(bytes, props))
    await expect(saveEditor({ buffer: await doc.save(), scene: rect, plain: true })).rejects.toThrow(/verify/)
    const plain = await saveEditor({ buffer: fixture(), scene: rect, plain: true })
    expect(Buffer.from(plain).includes(Buffer.from(bytes))).toBe(false)
    expect((await PDFDocument.load(plain)).context.enumerateIndirectObjects().some(([, v]) =>
      v instanceof PDFRawStream && v.getContentsString().startsWith('{"version":'))).toBe(false)
  })

  it('keeps unrecognized future data intact when a tool cannot verify it', async () => {
    const doc = await PDFDocument.load(fixture())
    const data = record(doc)
    const bytes = new TextEncoder().encode(JSON.stringify({ version: 6, id, layers: ['future content'] }))
    doc.context.assign(doc.context.getObjectRef(data)!, doc.context.stream(bytes))
    await expect(prepareMergeSourceDoc(doc, 0, 0)).rejects.toThrow(/version/)
    expect(record(doc).contents).toEqual(bytes)
  })

  it.each(['pages', 'stream'])('blocks cross-tool rewrites on %s limits and leaves the record intact', async kind => {
    const doc = await PDFDocument.load(fixture())
    const before = record(doc).contents.slice()
    if (kind === 'pages') for (let i = 0; i < 50; i++) doc.addPage()
    else doc.addPage().node.set(n('Contents'), doc.context.register(doc.context.stream(new Uint8Array(4194305))))
    await expect(prepareMergeSourceDoc(doc, 0, 0)).rejects.toThrow(InspectionLimitError)
    expect(record(doc).contents).toEqual(before)
    await expect(rotatePdfPages(await doc.save())).rejects.toThrow(/50 pages|stream is too large/)
  })

  it('allows verified serialization overhead and reopening while rejecting oversized ordinary sources', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage()
    const ref = doc.context.register(doc.context.stream(new Uint8Array(inputLimit - 4096),
      { Type: 'XObject', Subtype: 'Image', Width: 4096, Height: 4095, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }))
    page.node.set(n('Resources'), doc.context.obj({ XObject: { Stamp: ref } }))
    page.node.set(n('Contents'), doc.context.register(doc.context.stream('q 400 0 0 400 0 0 cm /Stamp Do Q ' + ' '.repeat(2900))))
    const buffer = await doc.save()
    expect(buffer.length).toBeLessThan(inputLimit)
    const edited = await saveEditor({ buffer, scene: rect, plain: false })
    expect(edited.length).toBeGreaterThan(inputLimit)
    expect(edited.length).toBeLessThanOrEqual(outputLimit)
    expect((await openEditor(edited)).scene).toEqual(rect)
    expect((await saveEditor({ buffer: edited, scene: rect, plain: true })).length).toBeGreaterThan(0)
    expect(editorEligibility(new Uint8Array(inputLimit + 1))).toMatch(/16 MiB/)
    expect(editorEligibility(edited, 51)).toMatch(/50 pages/)
    expect(editorEligibility(new Uint8Array(outputLimit + 1))).toMatch(/16 MiB/)
  }, 20000)
})

describe('Paint validation', () => {
  it('rejects unsafe text and round caps before writing either PDF format', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([460, 620])
    const buffer = await doc.save()
    const box = createTextBox(obj, 20, 570)
    expect(textBoxIssue({ ...box, text: 'x'.repeat(4096) })).toBe('')
    expect(textBoxIssue({ ...box, text: 'x'.repeat(4097) })).toMatch(/4,096/)
    for (const object of [
      { ...box, text: ' ' }, { ...box, text: '😀' }, { ...box, text: 'a\nb\nc\nd\ne' },
      { ...box, width: 9, text: 'W' }, { ...box, rotation: 45, underline: true }, createLine(obj, 0, 30),
    ]) {
      for (const plain of [true, false]) await expect(saveEditor({ buffer, scene: scene(object), plain })).rejects.toThrow()
    }
    expect(() => checkBalance('BT BT ET ET')).toThrow()
  })
})
