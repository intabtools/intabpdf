import { expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { PDFDocument } from 'pdf-lib'
import { openEditor, saveEditor } from './document'
import { mergePdfs } from '../merge'
import { rotatePdfPages } from '../rotate'
import { symbolLabels, type SymbolKind } from './symbols'
import { createRect, type SymbolObject } from './scene'
import { parseSceneMetadata } from './sceneVersion'

it('preserves all eight vector symbols and their transforms across save, rotation and plain export', async () => {
  const doc = await PDFDocument.create()
  doc.addPage([400, 200])
  const objects = (Object.keys(symbolLabels) as SymbolKind[]).map((symbol, i): SymbolObject => ({
    id: String(i + 1).repeat(32),
    type: 'symbol',
    symbol,
    x: 20 + (i % 4) * 100,
    y: i < 4 ? 20 : 120,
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
