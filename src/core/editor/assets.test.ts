import { expect, it } from 'vitest'
import { PDFDocument, PDFRawStream, PDFName, degrees } from 'pdf-lib'
import { execFileSync } from 'node:child_process'
import { createCanvas } from '@napi-rs/canvas'
import { assetId, checkDimensions, checkAssetBudget, jpegSize } from './assets'
import { imageHeader } from '../../editor/imageImport'
import { openEditor, saveEditor } from './document'
import { rotatePdfPages } from '../rotate'
import { mergePdfs } from '../merge'
import { createTextBox, type ImageObject } from './scene'

const raw = {
  width: 2,
  height: 1,
  rgb: Uint8Array.of(255, 0, 0, 0, 0, 255),
  alpha: Uint8Array.of(0, 255),
  jpeg: false,
}
it('bounds local image decoding and identifies supported formats from bytes', () => {
  expect(() => imageHeader(new Uint8Array(42))).toThrow()
  expect(() => jpegSize(Uint8Array.of(255, 216, 255))).toThrow()
  expect(() => checkDimensions(4000, 3000)).toThrow()
  expect(() => checkAssetBudget(Array(65).fill(raw))).toThrow()
  const c = createCanvas(32, 12)
  for (const format of ['png', 'jpeg', 'webp'] as const)
    expect(imageHeader(format === 'png' ? c.encodeSync('png') : c.encodeSync(format, 90))).toMatchObject({
      width: 32,
      height: 12,
    })
})

it('deduplicates transparent images and stamps across pages, validates ownership and removes unused assets', async () => {
  const doc = await PDFDocument.create()
  doc.addPage([200, 200]).drawText('Base', { x: 10, y: 10 })
  doc.addPage([200, 200])
  const a = { ...raw, id: await assetId(raw) }
  const image: ImageObject = {
    type: 'image',
    id: 'a'.repeat(32),
    asset: a.id,
    signature: false,
    aspectLocked: true,
    x: 20,
    y: 20,
    width: 100,
    height: 50,
    rotation: 0,
    opacity: 1,
  }
  const scene = {
    id: 'b'.repeat(32),
    pages: [0, 1].map((page) => ({
      page,
      groups: [],
      objects: [
        page ? { ...image, signature: true, y: 50, rotation: 30, opacity: 0.6, id: 'c'.repeat(32) } : image,
      ],
    })),
  }
  const buffer = await saveEditor({ buffer: await doc.save(), scene, assets: [a], plain: false })
  const streams = async (b: Uint8Array) =>
    (await PDFDocument.load(b)).context
      .enumerateIndirectObjects()
      .filter(
        ([, s]) => s instanceof PDFRawStream && s.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'),
      )
  expect(await streams(buffer)).toHaveLength(2)
  const opened = await openEditor(buffer)
  expect(opened.assets).toEqual([a])
  expect(opened.scene).toEqual(scene)
  expect(await streams(opened.background!)).toHaveLength(0)
  const plain = await saveEditor({ buffer, scene, plain: true })
  expect((await openEditor(plain)).scene).toBeNull()
  expect(await streams(plain)).toHaveLength(2)
  const render = (input: Uint8Array) =>
    execFileSync('pdftoppm', ['-f', '1', '-l', '1', '-r', '72', '-'], { input })
  const pixels = render(buffer)
  expect(render(plain).equals(pixels)).toBe(true)
  expect(pixels.subarray(15 + (45 * 200 + 40) * 3, 18 + (45 * 200 + 40) * 3)).toEqual(
    Buffer.from([255, 255, 255]),
  )
  expect(pixels.subarray(15 + (45 * 200 + 100) * 3, 18 + (45 * 200 + 100) * 3)).toEqual(
    Buffer.from([0, 0, 255]),
  )
  expect(execFileSync('pdftotext', ['-', '-'], { input: buffer }).toString()).toContain('Base')
  expect((await openEditor(await rotatePdfPages(buffer, { rotationDegrees: 90 }))).assets).toEqual([a])
  expect((await openEditor(await mergePdfs([buffer, buffer]))).assets).toEqual([a])
  const deleted = await saveEditor({ buffer, scene: { ...scene, pages: [] }, plain: false })
  expect(await streams(deleted)).toHaveLength(0)
  await expect(
    saveEditor({ buffer, scene, assets: [{ ...a, rgb: new Uint8Array(6) }], plain: false }),
  ).rejects.toThrow()
})

it('keeps compatible JPEG data intact through rotation, save and tracking changes', async () => {
  const doc = await PDFDocument.create()
  doc.addPage([400, 400])
  const c = createCanvas(32, 24)
  c.getContext('2d').fillRect(4, 4, 12, 12)
  // Remove the test encoder's ICC segment to exercise direct DeviceRGB.
  const encoded = c.encodeSync('jpeg', 95)
  const icc = encoded.indexOf(Buffer.from([255, 226]))
  const rgb = new Uint8Array(icc < 0 ? encoded : Buffer.concat([
    encoded.subarray(0, icc), encoded.subarray(icc + 2 + encoded.readUInt16BE(icc + 2)),
  ]))
  const raw = { width: 32, height: 24, jpeg: true, rgb }
  const a = { ...raw, id: await assetId(raw) }
  const image: ImageObject = {
    type: 'image',
    id: 'a'.repeat(32),
    asset: a.id,
    signature: false,
    aspectLocked: true,
    x: 40,
    y: 50,
    width: 160,
    height: 120,
    rotation: 15,
    opacity: 0.5,
  }
  const text = { ...createTextBox('c'.repeat(32), 20, 210, 'Track', '#123456'), letterSpacing: 1.5 }
  const scene = { id: 'b'.repeat(32), pages: [{ page: 0, groups: [], objects: [image, text] }] }
  const editable = await saveEditor({ buffer: await doc.save(), scene, assets: [a], plain: false })
  const restored = await openEditor(editable)
  expect(restored.assets?.[0].rgb).toEqual(rgb)
  expect(restored.scene).toEqual(scene)
  const rotated = await rotatePdfPages(editable, { rotationDegrees: 90 })
  expect((await openEditor(rotated)).assets?.[0].rgb).toEqual(rgb)
  const plain = await saveEditor({ buffer: editable, scene, plain: true })
  expect(Buffer.from(plain).includes(Buffer.from(rgb))).toBe(true)
  expect(execFileSync('pdftotext', ['-', '-'], { input: plain }).toString().replace(/\s/g, '')).toContain(
    'Track',
  )
  text.letterSpacing = 13
  await expect(saveEditor({ buffer: editable, scene, plain: false })).rejects.toThrow()
})

it('renders an independently resized, rotated visual signature in display points on a rotated page', async () => {
  const doc = await PDFDocument.create()
  doc.addPage([180, 240]).setRotation(degrees(90))
  const data = { width: 2, height: 2, jpeg: false,
    rgb: Uint8Array.of(255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0) }
  const asset = { ...data, id: await assetId(data) }
  const stamp: ImageObject = {
    type: 'image', signature: true, asset: asset.id, id: 'd'.repeat(32),
    x: 60, y: 60, width: 120, height: 60, rotation: 90, opacity: 0.5, aspectLocked: false,
  }
  const scene = { id: 'e'.repeat(32), pages: [{ page: 0, objects: [stamp], groups: [] }] }
  const editable = await saveEditor({ buffer: await doc.save(), scene, assets: [asset], plain: false })
  expect((await openEditor(editable)).scene).toEqual(scene)
  const plain = await saveEditor({ buffer: editable, scene, plain: true })
  const render = (input: Uint8Array) => execFileSync('pdftoppm', ['-r', '72', '-'], { input })
  const pixels = render(plain)
  expect(render(editable).equals(pixels)).toBe(true)
  const start = pixels.indexOf('255\n') + 4
  // The clockwise turn puts the red upper-left sample in the upper right.
  for (const [x, y, r, g, b] of [
    [135, 60, 255, 128, 128], [135, 120, 128, 255, 128],
    [105, 60, 128, 128, 255], [105, 120, 128, 128, 128],
    [85, 90, 255, 255, 255], [120, 155, 255, 255, 255],
  ]) {
    const i = start + (y * 240 + x) * 3
    for (const [channel, value] of [r, g, b].entries())
      expect(Math.abs(pixels[i + channel] - value)).toBeLessThanOrEqual(1)
  }
})
