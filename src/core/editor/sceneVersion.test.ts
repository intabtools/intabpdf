import { describe, expect, it } from 'vitest'
import { createRect, colors, validatePageScene, type PageScene } from './scene'
import {
  CURRENT_SCENE_VERSION,
  deterministicHexId,
  parseSceneMetadata,
  rebasePageSceneForPageRotation,
  rehomePageScene,
  SUPPORTED_SCENE_VERSIONS,
} from './sceneVersion'
import { digest } from './streams'

const baseHash = 'a'.repeat(64)
const checksumHash = 'b'.repeat(64)
const sceneId = '0'.repeat(32)

describe('sceneVersion', () => {
  it('declares bounded supported versions and parses strict v1 and v2 metadata', () => {
    expect(CURRENT_SCENE_VERSION).toBe(9)
    expect(SUPPORTED_SCENE_VERSIONS).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])

    const v1Raw = JSON.stringify({
      version: 1,
      id: sceneId,
      base: baseHash,
      objects: [{ id: '1'.repeat(32), x: 10, y: 20, fill: 'blue' }],
      checksum: checksumHash,
    })
    const parsedV1 = parseSceneMetadata(v1Raw, 0)
    expect(parsedV1.version).toBe(1)
    expect(parsedV1.pageScene.page).toBe(0)
    expect(parsedV1.pageScene.groups).toEqual([])
    expect(parsedV1.pageScene.objects[0]).toMatchObject({
      id: '1'.repeat(32),
      type: 'rect',
      x: 10,
      y: 20,
      fillColor: colors.blue,
      rotation: 0,
      opacity: 1,
    })

    const v2Raw = JSON.stringify({
      version: 2,
      id: sceneId,
      base: baseHash,
      objects: [createRect('2'.repeat(32), 30, 40, colors.orange)],
      groups: [{ id: '3'.repeat(32), rotation: 15 }],
      checksum: checksumHash,
    })
    const parsedV2 = parseSceneMetadata(v2Raw, 2)
    expect(parsedV2.version).toBe(2)
    expect(parsedV2.pageScene.page).toBe(2)
    expect(parsedV2.pageScene.groups).toEqual([{ id: '3'.repeat(32), rotation: 15 }])
  })

  it('rejects unsupported versions, unexpected keys, malformed arrays, and bad digests fail-closed', () => {
    const validV2 = {
      version: 2,
      id: sceneId,
      base: baseHash,
      objects: [],
      groups: [],
      checksum: checksumHash,
    }

    for (const version of [2, 3, 4, 5]) {
      const objects = [{ ...createRect('1'.repeat(32), 20, 20), strokeOpacity: 0.4 }]
      expect(() => parseSceneMetadata(JSON.stringify({ ...validV2, version, objects }), 0)).toThrow()
    }

    for (const version of [0, 1.5, 10, 99, '3', null]) {
      expect(() => parseSceneMetadata(JSON.stringify({ ...validV2, version }), 0)).toThrow(
        /Unsupported editor data version/i,
      )
    }

    expect(() =>
      parseSceneMetadata(JSON.stringify({ ...validV2, requiredFeatures: ['text'] }), 0),
    ).toThrow()
    expect(() =>
      parseSceneMetadata(
        JSON.stringify({ ...validV2, objects: [null] }),
        0,
      ),
    ).toThrow()
    expect(() =>
      parseSceneMetadata(JSON.stringify({ ...validV2, base: 'short' }), 0),
    ).toThrow()
    expect(() => parseSceneMetadata('{invalid-json', 0)).toThrow()
  })

  it('rebases object centers and group/object rotations across 90, 180, and 270 degree page rotations', () => {
    const g0 = { width: 400, height: 600, rotation: 0, unit: 1, crop: [0, 0, 400, 600], blocked: [] }
    const g90 = { width: 600, height: 400, rotation: 90, unit: 1, crop: [0, 0, 400, 600], blocked: [] }
    const g180 = { width: 400, height: 600, rotation: 180, unit: 1, crop: [0, 0, 400, 600], blocked: [] }
    const g270 = { width: 600, height: 400, rotation: 270, unit: 1, crop: [0, 0, 400, 600], blocked: [] }

    const initial: PageScene = {
      page: 0,
      objects: [
        {
          ...createRect('4'.repeat(32), 20, 30, colors.blue),
          width: 80,
          height: 40,
          rotation: 15,
          groupId: '5'.repeat(32),
        },
      ],
      groups: [{ id: '5'.repeat(32), rotation: -20 }],
    }

    const r90 = rebasePageSceneForPageRotation(initial, g0, 90)
    // Center was (60, 50) in 400x600 -> rotates clockwise to (600-50, 60) = (550, 60).
    expect(r90.objects[0].x + r90.objects[0].width / 2).toBeCloseTo(550, 6)
    expect(r90.objects[0].y + r90.objects[0].height / 2).toBeCloseTo(60, 6)
    expect(r90.objects[0].rotation).toBe(105)
    expect(r90.groups[0].rotation).toBe(70)

    const r180Direct = rebasePageSceneForPageRotation(initial, g0, 180)
    const r180Step = rebasePageSceneForPageRotation(r90, g90, 90)
    expect(r180Step).toEqual(r180Direct)

    const r270Direct = rebasePageSceneForPageRotation(initial, g0, 270)
    const r270Step = rebasePageSceneForPageRotation(r180Step, g180, 90)
    expect(r270Step).toEqual(r270Direct)

    const fullTurn = rebasePageSceneForPageRotation(r270Step, g270, 90)
    expect(fullTurn).toEqual(initial)
  })

  it('re-homes page scenes deterministically, remapping only colliding IDs while preserving hierarchy', async () => {
    const gRoot = 'a'.repeat(32)
    const gChild = 'b'.repeat(32)
    const o1 = 'c'.repeat(32)
    const o2 = 'd'.repeat(32)
    const source: PageScene = {
      page: 0,
      groups: [
        { id: gRoot, rotation: 0 },
        { id: gChild, parentId: gRoot, rotation: 30 },
      ],
      objects: [
        { ...createRect(o1, 10, 10), groupId: gChild },
        { ...createRect(o2, 40, 40), groupId: gChild },
      ],
    }

    const used = new Set<string>(['f'.repeat(32)])
    const first = await rehomePageScene(source, 0, used, 'scope-a')
    expect(first.changed).toBe(false)
    expect(first.pageScene).toEqual(source)

    // Second copy has colliding IDs with first: every colliding ID must remap deterministically.
    const secondA = await rehomePageScene(source, 2, new Set(used), 'scope-b')
    const secondB = await rehomePageScene(source, 2, new Set(used), 'scope-b')
    expect(secondA).toEqual(secondB)
    expect(secondA.changed).toBe(true)
    expect(secondA.pageScene.page).toBe(2)
    expect(secondA.pageScene.groups[0].id).not.toBe(gRoot)
    expect(secondA.pageScene.groups[1].parentId).toBe(secondA.pageScene.groups[0].id)
    expect(secondA.pageScene.objects[0].groupId).toBe(secondA.pageScene.groups[1].id)
    expect(secondA.pageScene.objects[1].groupId).toBe(secondA.pageScene.groups[1].id)

    expect(await deterministicHexId('seed-1')).toBe((await digest('seed-1')).slice(0, 32))
  })

  it('validates v3 objects (text, ellipse, line, arrow, freehand) strictly and rejects unsupported WinAnsi or v2 text', () => {
    const textObj = {
      id: '4'.repeat(32),
      type: 'text',
      x: 20,
      y: 30,
      width: 140,
      height: 50,
      rotation: 0,
      opacity: 0.9,
      text: 'Phase 4A Text',
      fontFamily: 'helvetica',
      fontSize: 14,
      color: '#111827',
      bold: true,
      italic: false,
      underline: true,
      strikeThrough: false,
      align: 'center',
      lineHeight: 1.25,
    }
    const v3Raw = JSON.stringify({
      version: 3,
      id: sceneId,
      base: baseHash,
      objects: [textObj],
      groups: [],
      checksum: checksumHash,
    })
    const parsedV3 = parseSceneMetadata(v3Raw, 0)
    expect(parsedV3.version).toBe(3)
    expect(parsedV3.pageScene.objects[0]).toEqual(textObj)

    // v2 payload cannot smuggle v3-only object types
    expect(() =>
      parseSceneMetadata(
        JSON.stringify({
          version: 2,
          id: sceneId,
          base: baseHash,
          objects: [textObj],
          groups: [],
          checksum: checksumHash,
        }),
        0,
      ),
    ).toThrow()

    // Non-WinAnsi text fails deep scene validation strictly
    const badWinAnsi = parseSceneMetadata(
      JSON.stringify({
        version: 3,
        id: sceneId,
        base: baseHash,
        objects: [{ ...textObj, text: 'Bad 😀' }],
        groups: [],
        checksum: checksumHash,
      }),
      0,
    )
    const g = { width: 400, height: 600, rotation: 0, unit: 1, crop: [0, 0, 400, 600], blocked: [] }
    expect(() => validatePageScene(badWinAnsi.pageScene, g, new Set())).toThrow()
    expect(() =>
      validatePageScene(parsedV3.pageScene, g, new Set(), false, new Set(['rect'])),
    ).toThrow()
  })
})
