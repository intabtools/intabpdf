import { expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { PDFDocument } from 'pdf-lib'
import { openEditor, saveEditor } from './document'
import { mergePdfs } from '../merge'
import { rotatePdfPages } from '../rotate'
import { symbolLabels, type SymbolKind } from './symbols'
import { createArrow, createEllipse, createRect, type SymbolObject } from './scene'
import { parseSceneMetadata } from './sceneVersion'

it('preserves all nine vector symbols and their transforms across save, rotation and plain export', async () => {
  const doc = await PDFDocument.create()
  doc.addPage([400, 300])
  const objects = (Object.keys(symbolLabels) as SymbolKind[]).map((symbol, i): SymbolObject => ({
    id: String(i + 1).repeat(32),
    type: 'symbol',
    symbol,
    x: 20 + (i % 4) * 100,
    y: 20 + Math.floor(i / 4) * 100,
    width: 60,
    height: 60,
    rotation: i === 4 ? 90 : 15,
    opacity: 0.5,
    aspectLocked: true,
    strokeColor: '#ff0000',
    strokeWidth: 6,
  }))
  const scene = {
    id: 'a'.repeat(32),
    pages: [{ page: 0, objects, groups: [] }],
  }
  const editable = await saveEditor({
    buffer: await doc.save(),
    scene,
    plain: false,
  })
  expect((await openEditor(editable)).scene).toEqual(scene)
  const rectangle = createRect('b'.repeat(32), 20, 20)
  const older = await saveEditor({
    buffer: await doc.save(),
    scene: { id: scene.id, pages: [{ page: 0, objects: [rectangle], groups: [] }] },
    plain: false,
  })
  const merged = await openEditor(await mergePdfs([older, editable]))
  expect(merged.scene?.pages.map(p => p.objects.map(o => o.type))).toEqual([
    ['rect'], objects.map(() => 'symbol'),
  ])
  const rotated = await openEditor(await rotatePdfPages(editable))
  expect(rotated.scene?.pages[0].objects[0]).toMatchObject({
    symbol: 'check',
    rotation: 105,
  })
  const plain = await saveEditor({ buffer: editable, scene, plain: true })
  expect((await openEditor(plain)).scene).toBeNull()
  const render = (input: Uint8Array) => execFileSync('pdftoppm', ['-r', '72', '-'], { input })
  const pixels = render(plain)
  expect(render(editable).equals(pixels)).toBe(true)
  const start = pixels.indexOf('255\n') + 4
  const green = (x: number, y: number) => pixels[start + (y * 400 + x) * 3 + 1]
  // Rotated minus is vertical, with 50% red over white.
  expect(green(50, 135)).toBeCloseTo(127.5, -1)
  expect(green(35, 150)).toBe(255)
  for (const obj of objects) {
    let painted = 0
    for (let y = obj.y; y < obj.y + 60; y++)
      for (let x = obj.x; x < obj.x + 60; x++) if (green(x, y) < 200) painted++
    expect(painted).toBeGreaterThan(150)
  }
  expect(() =>
    parseSceneMetadata(
      JSON.stringify({
        version: 4,
        id: scene.id,
        objects,
        groups: [],
        base: 'a'.repeat(64),
        checksum: 'b'.repeat(64),
      }),
      0,
    ),
  ).toThrow()
  Object.assign(objects[0], { symbol: 'constructor' })
  await expect(saveEditor({ buffer: editable, scene, plain: false })).rejects.toThrow()
})

it('paints independent vector colors and leaves unfilled interiors clear in both PDF exports', async () => {
  const doc = await PDFDocument.create()
  doc.addPage([400, 240])
  const objects = [
    ...(['check', 'cross', 'star'] as const).map((symbol, i): SymbolObject => ({
      id: String(i + 1).repeat(32), type: 'symbol', symbol, x: 20 + 100 * i, y: 20,
      width: 60, height: 60, rotation: 0, aspectLocked: true, opacity: 1,
      strokeColor: ['#16a34a', '#dc2626', '#facc15'][i], strokeWidth: 6,
    })),
    createArrow('4'.repeat(32), 20, 100, '#8653b9'),
    { ...createRect('5'.repeat(32), 20, 160, '#facc15'), strokeEnabled: true, strokeColor: '#2556cb', strokeWidth: 6 },
    { ...createEllipse('6'.repeat(32), 145, 160), fillEnabled: false, strokeEnabled: true, strokeColor: '#000000', strokeWidth: 6 },
  ]
  const scene = { id: 'a'.repeat(32), pages: [{ page: 0, objects, groups: [] }] }
  const editable = await saveEditor({ buffer: await doc.save(), scene, plain: false })
  expect((await openEditor(editable)).scene).toEqual(scene)
  const plain = await saveEditor({ buffer: editable, scene, plain: true })
  expect((await openEditor(plain)).scene).toBeNull()
  const render = (input: Uint8Array) => execFileSync('pdftoppm', ['-r', '72', '-'], { input })
  const pixels = render(plain)
  expect(render(editable).equals(pixels)).toBe(true)
  const start = pixels.indexOf('255\n') + 4
  function pixel(x: number, y: number) {
    const index = start + (y * 400 + x) * 3
    return pixels.subarray(index, index + 3).toString('hex')
  }
  expect(pixel(42, 67)).toBe('16a34a')
  expect(pixel(150, 50)).toBe('dc2626')
  expect(pixel(250, 24)).toBe('facc15')
  expect(pixel(50, 100 + objects[3].height / 2)).toBe('8653b9')
  expect(pixel(44, 174)).toBe('facc15')
  expect(pixel(20, 174)).toBe('2556cb')
  expect(pixel(177, 182)).toBe('ffffff')
  expect(pixel(145, 182)).toBe('000000')
})

it('preserves independent paint, including disabled channels, in editable and plain PDFs', async () => {
  const doc = await PDFDocument.create()
  doc.addPage([300, 160])
  const rect = { ...createRect('1'.repeat(32), 20, 20, '#ff0000'), opacity: 0.5,
    strokeEnabled: true, strokeColor: '#0000ff', strokeWidth: 8, strokeOpacity: 0.25 }
  const ellipse = { ...createEllipse('2'.repeat(32), 120, 20, '#ff0000'), fillEnabled: false,
    strokeEnabled: true, strokeColor: '#000000', strokeWidth: 8, strokeOpacity: 0.5 }
  const solid = { ...rect, id: '3'.repeat(32), x: 210, strokeEnabled: false }
  const scene = { id: 'a'.repeat(32), pages: [{ page: 0, objects: [rect, ellipse, solid], groups: [] }] }
  const buffer = await doc.save()
  const editable = await saveEditor({ buffer, scene, plain: false })
  expect((await openEditor(editable)).scene).toEqual(scene)
  const rotated = await openEditor(await rotatePdfPages(editable))
  expect(rotated.scene?.pages[0].objects[0]).toMatchObject({ opacity: 0.5, strokeOpacity: 0.25 })
  const plain = await saveEditor({ buffer: editable, scene, plain: true })
  expect((await openEditor(plain)).scene).toBeNull()
  const folder = mkdtempSync(join(tmpdir(), 'intabpdf-paint-'))
  try {
    const file = join(folder, 'shape.pdf')
    for (const bytes of [editable, plain]) {
      writeFileSync(file, bytes)
      execFileSync('qpdf', ['--check', file])
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
  const render = (input: Uint8Array) => execFileSync('pdftoppm', ['-r', '72', '-'], { input })
  const pixels = render(plain)
  expect(render(editable).equals(pixels)).toBe(true)
  const start = pixels.indexOf('255\n') + 4
  const sample = (x: number, y: number, expected: number[]) => {
    const offset = start + 3 * (300 * y + x)
    expected.forEach((v, i) => expect(Math.abs(pixels[offset + i] - v)).toBeLessThanOrEqual(1))
  }
  sample(40, 32, [255, 128, 128])
  sample(18, 32, [191, 191, 255])
  sample(22, 32, [191, 96, 159])
  sample(120, 42, [128, 128, 128])
  sample(152, 42, [255, 255, 255])
  sample(208, 32, [255, 255, 255])
  sample(212, 32, [255, 128, 128])
  for (const strokeOpacity of [0, 1.01, 0.1234]) {
    rect.strokeOpacity = strokeOpacity
    await expect(saveEditor({ buffer, scene, plain: false })).rejects.toThrow()
  }
  rect.strokeOpacity = 0.25
  rect.fillEnabled = rect.strokeEnabled = false
  await expect(saveEditor({ buffer, scene, plain: false })).rejects.toThrow(/fill or stroke/)
})
