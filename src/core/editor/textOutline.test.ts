import { describe, expect, it } from 'vitest';
import {
  artwork,
  createTextBox,
  objectStrokePad,
  pageOpacities,
  validatePageScene,
  type Geometry,
  type PageScene,
} from './scene';
import {
  CURRENT_SCENE_VERSION,
  parseSceneMetadata,
  sceneWriteVersion,
  SYMBOL_FREE_SCENE_VERSION,
} from './sceneVersion';

const geom: Geometry = {
  width: 400,
  height: 600,
  rotation: 0,
  unit: 1,
  crop: [0, 0, 400, 600],
  blocked: [],
};

const id = (n: number) => n.toString(16).padStart(32, '0');
const hash64 = 'a'.repeat(64);

describe('text box outline schema, geometry, opacity and PDF export', () => {
  it('keeps default text boxes outline-free on legacy schema version', () => {
    const text = createTextBox(id(1), 40, 60, 'Hello');
    expect(text.outlineEnabled).toBeUndefined();
    expect(text.outlineColor).toBeUndefined();
    expect(text.outlineWidth).toBeUndefined();
    expect(text.outlineOpacity).toBeUndefined();
    expect(objectStrokePad(text)).toBe(0);

    const page: PageScene = { page: 0, objects: [text], groups: [] };
    expect(sceneWriteVersion([page])).toBe(SYMBOL_FREE_SCENE_VERSION);
    validatePageScene(page, geom, new Set([id(99)]));

    const stream = artwork(geom, [text], id(99));
    expect(stream).not.toContain(' re S');
    expect(stream).toContain('BT ');
  });

  it('validates, pads, exports and round-trips outlined text boxes with independent opacity on v8', () => {
    const text = {
      ...createTextBox(id(2), 50, 80, 'Outlined'),
      rotation: 15,
      color: '#111827',
      opacity: 0.7,
      outlineEnabled: true,
      outlineColor: '#dc2626',
      outlineWidth: 3,
      outlineOpacity: 0.4,
    };
    const page: PageScene = { page: 0, objects: [text], groups: [] };
    expect(CURRENT_SCENE_VERSION).toBe(9);
    expect(sceneWriteVersion([page])).toBe(8);
    expect(objectStrokePad(text)).toBe(1.5);
    expect(pageOpacities([text])).toEqual([{ key: '07000400', fill: 0.7, stroke: 0.4 }]);
    validatePageScene(page, geom, new Set([id(99)]));

    const stream = artwork(geom, [text], id(99));
    expect(stream).toContain('/xxIT_000000_07000400 gs');
    expect(stream).toContain('3 w 0 j 0 J');
    expect(stream).toContain('re S');
    expect(stream.indexOf('re S')).toBeLessThan(stream.indexOf('BT '));

    const payload = JSON.stringify({
      version: 8,
      id: id(99),
      base: hash64,
      objects: [text],
      groups: [],
      checksum: hash64,
    });
    const parsed = parseSceneMetadata(payload, 0);
    expect(parsed.version).toBe(8);
    expect(parsed.pageScene.objects[0]).toEqual(text);
  });

  it('rejects outline fields in legacy versions (< 8) and disabled outline leftover fields', () => {
    const text = {
      ...createTextBox(id(3), 50, 80, 'Old'),
      outlineEnabled: true,
      outlineColor: '#2556cb',
      outlineWidth: 1.5,
    };
    const v7Payload = JSON.stringify({
      version: 7,
      id: id(99),
      base: hash64,
      objects: [text],
      groups: [],
      checksum: hash64,
    });
    expect(() => parseSceneMetadata(v7Payload, 0)).toThrow();

    const invalidDisabled = {
      ...createTextBox(id(4), 50, 80, 'Bad'),
      outlineEnabled: false,
      outlineColor: '#2556cb',
    };
    expect(() =>
      validatePageScene({ page: 0, objects: [invalidDisabled], groups: [] }, geom, new Set([id(99)])),
    ).toThrow(/Disabled text outline/);
  });
});
