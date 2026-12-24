import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { assetId, type ImageAsset } from './assets';
import { openEditor, saveEditor } from './document';
import {
  applyCropHandleDelta,
  commitImageCrop,
  cropPixelRect,
  materializeCroppedImageAsset,
  resetImageCrop,
} from './imageCrop';
import { resizeSelectionObjects } from './actions';
import {
  artwork,
  cloneSceneObject,
  isDefaultCrop,
  normalizeCrop,
  validImageCrop,
  type Geometry,
  type ImageObject,
  type PageScene,
} from './scene';
import { CURRENT_SCENE_VERSION, parseSceneMetadata, sceneWriteVersion } from './sceneVersion';
import { decode } from './streams';

async function makeQuadrantAsset(withAlpha = false): Promise<ImageAsset> {
  // 40x20 image with 4 distinct solid quadrants:
  // TL = blue (37, 99, 235), TR = red (220, 38, 38),
  // BL = green (22, 163, 74), BR = yellow (234, 179, 8).
  const width = 40;
  const height = 20;
  const rgb = new Uint8Array(width * height * 3);
  const alpha = withAlpha ? new Uint8Array(width * height) : undefined;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const top = y < height / 2;
      const left = x < width / 2;
      const color = top
        ? left
          ? [37, 99, 235]
          : [220, 38, 38]
        : left
          ? [22, 163, 74]
          : [234, 179, 8];
      const idx = (y * width + x) * 3;
      rgb[idx] = color[0];
      rgb[idx + 1] = color[1];
      rgb[idx + 2] = color[2];
      if (alpha) alpha[y * width + x] = top && left ? 128 : 255;
    }
  }
  const base: Omit<ImageAsset, 'id'> = { width, height, rgb, ...(alpha ? { alpha } : {}), jpeg: false };
  return { ...base, id: await assetId(base) };
}

async function basePdfBytes(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([600, 800]);
  return doc.save();
}

async function extractEmbeddedImages(doc: PDFDocument) {
  const images: {
    width: number;
    height: number;
    rgb: Uint8Array;
    alpha?: Uint8Array;
  }[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    if (obj.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
    if (obj.dict.get(PDFName.of('ColorSpace')) !== PDFName.of('DeviceRGB')) continue;
    const width = Number(obj.dict.get(PDFName.of('Width')));
    const height = Number(obj.dict.get(PDFName.of('Height')));
    const rgb = await decode(obj, 1024 * 1024);
    const smaskRef = obj.dict.get(PDFName.of('SMask'));
    let alpha: Uint8Array | undefined;
    if (smaskRef) {
      const smask = doc.context.lookup(smaskRef);
      if (smask instanceof PDFRawStream) alpha = await decode(smask, 1024 * 1024);
    }
    images.push({ width, height, rgb, alpha });
  }
  return images;
}

const ASSET = 'a'.repeat(64);
const ID = '1'.repeat(32);

function makeImage(overrides: Partial<ImageObject> = {}): ImageObject {
  return {
    type: 'image',
    id: ID,
    x: 100,
    y: 120,
    width: 200,
    height: 100,
    rotation: 0,
    opacity: 1,
    asset: ASSET,
    signature: false,
    aspectLocked: true,
    ...overrides,
  };
}

const GEOM: Geometry = {
  width: 600,
  height: 800,
  rotation: 0,
  unit: 1,
  crop: [0, 0, 600, 800],
  blocked: [],
};

describe('Editor reversible image crop', () => {
  it('validates normalized crop metadata and rejects malformed values', () => {
    expect(isDefaultCrop(undefined)).toBe(true);
    expect(isDefaultCrop({ left: 0, top: 0, right: 0, bottom: 0 })).toBe(true);
    expect(validImageCrop({ left: 0.1, top: 0.2, right: 0.15, bottom: 0.05 })).toBe(true);

    // Non-finite, negative, >=1, empty span, extra/missing keys
    expect(validImageCrop({ left: Number.NaN, top: 0, right: 0, bottom: 0 })).toBe(false);
    expect(validImageCrop({ left: -0.1, top: 0, right: 0, bottom: 0 })).toBe(false);
    expect(validImageCrop({ left: 1, top: 0, right: 0, bottom: 0 })).toBe(false);
    expect(validImageCrop({ left: 0.5, top: 0, right: 0.49, bottom: 0 })).toBe(false);
    expect(validImageCrop({ left: 0.1, top: 0.1, right: 0.1 })).toBe(false);
    expect(validImageCrop({ left: 0.1, top: 0.1, right: 0.1, bottom: 0.1, extra: 0 })).toBe(false);
    expect(validImageCrop(null)).toBe(false);
    expect(validImageCrop([0, 0, 0, 0])).toBe(false);
  });

  it('keeps scene version unchanged without crop and bumps to v7 only when cropped', () => {
    const plain = makeImage();
    expect(sceneWriteVersion([{ page: 0, objects: [plain], groups: [] }])).toBe(4);

    const cropped = makeImage({ crop: { left: 0.1, top: 0.1, right: 0.1, bottom: 0.1 } });
    expect(CURRENT_SCENE_VERSION).toBe(9);
    expect(sceneWriteVersion([{ page: 0, objects: [cropped], groups: [] }])).toBe(7);

    // Version 6 payload sneaking a crop field must be rejected
    const base = 'b'.repeat(64);
    const checksum = 'c'.repeat(64);
    const rawV6 = JSON.stringify({
      version: 6,
      id: ID,
      base,
      objects: [cropped],
      groups: [],
      checksum,
    });
    expect(() => parseSceneMetadata(rawV6, 0)).toThrow();
  });

  it('clamps corner and edge crop handle deltas cleanly', () => {
    const start = { left: 0.1, top: 0.1, right: 0.1, bottom: 0.1 };
    const nw = applyCropHandleDelta(start, 'nw', 20, 10, 200, 100);
    expect(nw).toEqual({ left: 0.2, top: 0.2, right: 0.1, bottom: 0.1 });

    // Extreme inward drag clamps at MIN_CROP_SPAN (0.02)
    const clamped = applyCropHandleDelta(start, 'e', -500, 0, 200, 100);
    expect(clamped.left + clamped.right).toBeCloseTo(0.98, 4);

    // Outward drag clamps at 0
    const outward = applyCropHandleDelta(start, 's', 0, 500, 200, 100);
    expect(outward.bottom).toBe(0);
  });

  it('preserves center position and underlying pixels on unrotated and rotated images', () => {
    const obj = makeImage({ x: 100, y: 120, width: 200, height: 100, rotation: 0 });
    const next = commitImageCrop(obj, { left: 0.25, top: 0.1, right: 0.25, bottom: 0.1 });
    expect(next.width).toBeCloseTo(100, 3);
    expect(next.height).toBeCloseTo(80, 3);
    expect(next.x).toBeCloseTo(150, 3);
    expect(next.y).toBeCloseTo(130, 3);
    expect(next.crop).toEqual(normalizeCrop({ left: 0.25, top: 0.1, right: 0.25, bottom: 0.1 }));

    // Rotated 90°: cropping left edge shifts center vertically in page space
    const rot = makeImage({ x: 100, y: 100, width: 200, height: 100, rotation: 90 });
    const rotNext = commitImageCrop(rot, { left: 0.5, top: 0, right: 0, bottom: 0 });
    expect(rotNext.width).toBeCloseTo(100, 3);
    expect(rotNext.height).toBeCloseTo(100, 3);
    const oldCx = rot.x + rot.width / 2;
    const oldCy = rot.y + rot.height / 2;
    const newCx = rotNext.x + rotNext.width / 2;
    const newCy = rotNext.y + rotNext.height / 2;
    // Local +50 x rotated 90° -> (0, +50) in page space
    expect(newCx - oldCx).toBeCloseTo(0, 3);
    expect(newCy - oldCy).toBeCloseTo(50, 3);
  });

  it('resets crop proportionally around the current center and deep-clones crop', () => {
    const cropped = makeImage({
      x: 150,
      y: 130,
      width: 100,
      height: 80,
      crop: { left: 0.25, top: 0.1, right: 0.25, bottom: 0.1 },
    });
    const cloned = cloneSceneObject(cropped);
    expect(cloned.crop).toEqual(cropped.crop);
    expect(cloned.crop).not.toBe(cropped.crop);

    const restored = resetImageCrop(cropped);
    expect(restored.crop).toBeUndefined();
    expect(restored.width).toBeCloseTo(200, 3);
    expect(restored.height).toBeCloseTo(100, 3);
    expect(restored.x + restored.width / 2).toBeCloseTo(cropped.x + cropped.width / 2, 3);
    expect(restored.y + restored.height / 2).toBeCloseTo(cropped.y + cropped.height / 2, 3);
  });

  it('emits PDF clip path for cropped images and omits it for uncropped images', () => {
    const uncropped = artwork(GEOM, [makeImage()]);
    expect(uncropped).not.toContain('re W n');

    const cropped = artwork(GEOM, [makeImage({ crop: { left: 0.2, top: 0.1, right: 0.2, bottom: 0.1 } })]);
    expect(cropped).toContain('re W n');
    expect(cropped).toContain(`/xxIT_I_${ASSET} Do Q`);
  });

  it('supports independent resizing, aspect-ratio lock on visible crop, and reset after resize/rotation', () => {
    // 200x100 image cropped to right half -> visible 100x100 (1:1 aspect ratio)
    const cropped = makeImage({
      x: 100,
      y: 120,
      width: 200,
      height: 100,
      rotation: 30,
      aspectLocked: true,
      crop: undefined,
    });
    const geom = commitImageCrop(cropped, { left: 0.5, top: 0, right: 0, bottom: 0 });
    const afterCrop: ImageObject = { ...cropped, ...geom };
    expect(afterCrop.width).toBeCloseTo(100, 3);
    expect(afterCrop.height).toBeCloseTo(100, 3);

    // Locked resize uses the visible 1:1 cropped aspect ratio (150 -> 150)
    const sceneLocked: PageScene = { page: 0, objects: [afterCrop], groups: [] };
    const resizedLocked = resizeSelectionObjects(sceneLocked, [afterCrop.id], 'e', 50, 0, false)!;
    const lockedObj = resizedLocked.objects[0] as ImageObject;
    expect(lockedObj.width).toBeGreaterThan(afterCrop.width);
    expect(lockedObj.height / lockedObj.width).toBeCloseTo(1, 2);

    // Unlocked resize scales width independently of height
    const unlocked: ImageObject = { ...afterCrop, aspectLocked: false };
    const sceneUnlocked: PageScene = { page: 0, objects: [unlocked], groups: [] };
    const resizedUnlocked = resizeSelectionObjects(sceneUnlocked, [unlocked.id], 'e', 50, 0, false)!;
    const unlockedObj = resizedUnlocked.objects[0] as ImageObject;
    expect(unlockedObj.width).toBeCloseTo(100 + 50 * Math.cos((30 * Math.PI) / 180), 2);
    expect(unlockedObj.height).toBeCloseTo(100, 1);

    // Reset after resize & rotation preserves rotated center and restores uncropped proportions (2:1)
    const restored = resetImageCrop(lockedObj);
    expect(restored.crop).toBeUndefined();
    expect(restored.width / restored.height).toBeCloseTo(2, 2);
    expect(restored.x + restored.width / 2).toBeCloseTo(lockedObj.x + lockedObj.width / 2, 3);
    expect(restored.y + restored.height / 2).toBeCloseTo(lockedObj.y + lockedObj.height / 2, 3);
  });

  it('round-trips reversible crop & original asset in editable PDF and strips hidden pixels in plain PDF', async () => {
    const asset = await makeQuadrantAsset(true);
    const pdfBytes = await basePdfBytes();
    const croppedObj = makeImage({
      asset: asset.id,
      x: 50,
      y: 60,
      width: 120,
      height: 60,
      rotation: 15,
      crop: { left: 0, top: 0, right: 0.5, bottom: 0.5 }, // top-left blue quadrant ONLY
    });
    const scene = { id: '2'.repeat(32), pages: [{ page: 0, objects: [croppedObj], groups: [] }] };

    // 1. Editable PDF preserves full 40x20 original asset + crop metadata
    const editableBytes = await saveEditor({ buffer: pdfBytes, scene, plain: false, assets: [asset] });
    const reopened = await openEditor(editableBytes);
    expect(reopened.scene?.pages[0].objects[0]).toMatchObject({
      type: 'image',
      asset: asset.id,
      crop: { left: 0, top: 0, right: 0.5, bottom: 0.5 },
    });
    expect(reopened.assets?.[0]).toMatchObject({ id: asset.id, width: 40, height: 20 });

    // 2. Plain PDF materializes ONLY the cropped 20x10 top-left blue pixels + preserves alpha SMask
    const plainBytes = await saveEditor({ buffer: editableBytes, scene, plain: true, assets: [asset] });
    const plainDoc = await PDFDocument.load(plainBytes);
    const embedded = await extractEmbeddedImages(plainDoc);
    expect(embedded).toHaveLength(1);
    expect(embedded[0].width).toBe(20);
    expect(embedded[0].height).toBe(10);
    // Every single RGB pixel must be blue (37, 99, 235) — zero red/green/yellow retained!
    for (let i = 0; i < embedded[0].rgb.length; i += 3) {
      expect([embedded[0].rgb[i], embedded[0].rgb[i + 1], embedded[0].rgb[i + 2]]).toEqual([37, 99, 235]);
    }
    // Every single alpha pixel must match the top-left quadrant's alpha (128)!
    expect(embedded[0].alpha).toBeDefined();
    expect(embedded[0].alpha!.length).toBe(20 * 10);
    expect([...embedded[0].alpha!].every((v) => v === 128)).toBe(true);

    // No PieceInfo / editor crop metadata retained in plain export
    const plainReopened = await openEditor(plainBytes);
    expect(plainReopened.scene).toBeNull();
  });

  it('keeps cropPixelRect and materializeCroppedImageAsset exact without mutation', async () => {
    const asset = await makeQuadrantAsset(false);
    expect(cropPixelRect(40, 20, { left: 0.5, top: 0.5, right: 0, bottom: 0 })).toEqual({
      x: 20,
      y: 10,
      width: 20,
      height: 10,
    });
    const cropped = await materializeCroppedImageAsset(asset, { left: 0.5, top: 0.5, right: 0, bottom: 0 });
    expect(cropped.width).toBe(20);
    expect(cropped.height).toBe(10);
    expect(cropped.id).not.toBe(asset.id);
    // Bottom-right quadrant is pure yellow (234, 179, 8)
    for (let i = 0; i < cropped.rgb.length; i += 3) {
      expect([cropped.rgb[i], cropped.rgb[i + 1], cropped.rgb[i + 2]]).toEqual([234, 179, 8]);
    }
    // Original asset untouched
    expect(asset.width).toBe(40);
    expect(asset.height).toBe(20);
  });
});
