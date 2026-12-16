import { execFileSync } from 'node:child_process'
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { expect, it } from 'vitest'
import { mergePdfs } from '../merge'
import { rotatePdfPages } from '../rotate'
import { bundledFaces, loadFace } from './bundledFonts'
import { openEditor, saveEditor } from './document'
import { verifyFace } from './liberation'
import { createTextBox } from './scene'
import { parseSceneMetadata } from './sceneVersion'
import { findUnsupportedTextChars, layoutTextBox } from './textLayout'

const sample = 'Café Αθήνα Москва'
const objects = bundledFaces.map((face, index) => ({
  ...createTextBox(String(index + 1).repeat(32), 20, 80 + 44 * index, sample),
  fontFamily: 'liberation' as const,
  bold: face.includes('B'),
  italic: face.includes('I'),
  width: 300,
}))
const scene = {
  id: 'a'.repeat(32),
  pages: [
    { page: 0, groups: [], objects },
    { page: 1, groups: [], objects: [{ ...objects[0], id: 'b'.repeat(32), letterSpacing: 0.5 }] },
  ],
}

it('pins all faces, measures supported characters and rejects unsupported sequences and pre-v4 use', async () => {
  for (const [i, face] of bundledFaces.entries()) {
    const bytes = await loadFace(face)
    const invalid = bytes.slice()
    invalid[invalid.length - 1] ^= 1
    await expect(verifyFace(face, invalid)).rejects.toThrow(/Invalid Liberation/)
    const box = objects[i]
    const layout = layoutTextBox({ ...box, width: 70, height: 200, align: 'right' })
    expect(layout.face).toBe(face)
    expect(layout.lines.length).toBeGreaterThan(1)
    for (const line of layout.lines) expect(line.width + line.x).toBeCloseTo(31)
    for (const text of ['e\u0301', 'ह', 'ଓ', 'ع', '漢', '😀', '\u202e', 'ﬁ'])
      expect(findUnsupportedTextChars(text, 'liberation', box.bold, box.italic)).toHaveLength(1)
  }
  const hash = '0'.repeat(64)
  expect(() =>
    parseSceneMetadata(
      JSON.stringify({
        version: 3,
        id: scene.id,
        base: hash,
        checksum: hash,
        objects,
        groups: [],
      }),
      0,
    ),
  ).toThrow()
})

it('embeds one copy per face, preserves Unicode, artwork and source text, and removes unused programs', async () => {
  const doc = await PDFDocument.create()
  doc.addPage([460, 620]).drawText('Phase 45 marker', { x: 30, y: 580, size: 16 })
  doc.addPage([460, 620])
  const buffer = await saveEditor({ buffer: await doc.save(), scene, plain: false })
  const restored = await openEditor(buffer)
  expect(restored.scene).toEqual(scene)
  const plain = await saveEditor({ buffer, scene, plain: true })
  expect((await openEditor(plain)).scene).toBeNull()
  const render = (input: Uint8Array) =>
    execFileSync('pdftoppm', ['-f', '1', '-l', '1', '-r', '72', '-'], { input })
  expect(render(buffer).equals(render(plain))).toBe(true)
  for (const input of [buffer, plain]) {
    const fonts = execFileSync('pdffonts', ['-'], { input }).toString()
    expect(fonts.match(/LiberationSans\S*\s+CID TrueType\s+Identity-H\s+yes\s+no\s+yes/g)).toHaveLength(4)
    const text = execFileSync('pdftotext', ['-', '-'], { input }).toString()
    expect(text).toContain('Phase 45 marker')
    expect(text.split(sample)).toHaveLength(6)
  }
  const programs = (pdf: PDFDocument) =>
    pdf.context
      .enumerateIndirectObjects()
      .filter(([, v]) => v instanceof PDFRawStream && v.dict.has(PDFName.of('Length1')))
  expect(programs(await PDFDocument.load(restored.background!))).toHaveLength(0)
  expect((await openEditor(await rotatePdfPages(buffer, { rotationDegrees: 90 }))).scene?.pages).toHaveLength(
    2,
  )
  expect((await openEditor(await mergePdfs([buffer, buffer]))).scene?.pages).toHaveLength(4)
  const tampered = await PDFDocument.load(buffer)
  const [[ref]] = programs(tampered)
  const wrong = await loadFace('LB')
  tampered.context.assign(ref, tampered.context.flateStream(wrong, { Length1: wrong.length }))
  await expect(openEditor(await tampered.save())).rejects.toThrow()
  const bad = { ...scene, pages: [{ page: 0, groups: [], objects: [{ ...objects[0], text: 'Oops 😀' }] }] }
  await expect(saveEditor({ buffer, scene: bad, plain: true })).rejects.toThrow(/Unsupported character/)
}, 20000)
