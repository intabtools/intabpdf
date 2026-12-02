import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Canvas, createCanvas, ImageData as NapiImageData, loadImage } from '@napi-rs/canvas';
import { PDFArray, PDFDocument, PDFName, PDFRawStream, type PDFObject } from 'pdf-lib';
import '../viewer/pdfjs-polyfills';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { compressPdf } from './compress';

const ORIGINAL_OFFSCREEN_CANVAS = globalThis.OffscreenCanvas;
const ORIGINAL_IMAGE_DATA = globalThis.ImageData;
const ORIGINAL_CREATE_IMAGE_BITMAP = globalThis.createImageBitmap;

function installCanvasTestShims(): void {
  class ShimOffscreenCanvas {
    readonly width: number;
    readonly height: number;
    private readonly backingCanvas: Canvas;

    constructor(width: number, height: number) {
      this.width = width;
      this.height = height;
      this.backingCanvas = createCanvas(width, height);
    }

    getContext(type: string) {
      if (type !== '2d') return null;
      const ctx = this.backingCanvas.getContext('2d');
      const origDraw = ctx.drawImage.bind(ctx);
      (ctx as unknown as { drawImage: (...args: unknown[]) => void }).drawImage = (
        source: unknown,
        ...rest: unknown[]
      ) => {
        const unwrapped =
          source && typeof source === 'object'
            ? ((source as { backingCanvas?: unknown; nativeImage?: unknown }).backingCanvas ??
              (source as { nativeImage?: unknown }).nativeImage ??
              source)
            : source;
        (origDraw as (...a: unknown[]) => void)(unwrapped, ...rest);
      };
      return ctx;
    }

    async convertToBlob(options?: { type?: string; quality?: number }): Promise<Blob> {
      const mimeType = options?.type ?? 'image/png';
      const qualityPct = Math.round((options?.quality ?? 0.8) * 100);
      const encoded =
        mimeType === 'image/jpeg'
          ? await this.backingCanvas.encode('jpeg', qualityPct)
          : await this.backingCanvas.encode('png');
      return new Blob([new Uint8Array(encoded)], { type: mimeType });
    }
  }

  globalThis.ImageData = NapiImageData as unknown as typeof ImageData;
  globalThis.OffscreenCanvas = ShimOffscreenCanvas as unknown as typeof OffscreenCanvas;
  globalThis.createImageBitmap = (async (source: ImageBitmapSource) => {
    if (!(source instanceof Blob)) {
      throw new Error('Unsupported ImageBitmapSource in test shim');
    }
    const buf = Buffer.from(await source.arrayBuffer());
    const img = await loadImage(buf);
    return {
      width: img.width,
      height: img.height,
      nativeImage: img,
      close() {},
    } as unknown as ImageBitmap;
  }) as typeof createImageBitmap;
}

function restoreCanvasTestShims(): void {
  globalThis.OffscreenCanvas = ORIGINAL_OFFSCREEN_CANVAS;
  globalThis.ImageData = ORIGINAL_IMAGE_DATA;
  globalThis.createImageBitmap = ORIGINAL_CREATE_IMAGE_BITMAP;
}

function parseJpegSofComponents(bytes: Uint8Array): number | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = bytes[i + 1];
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return bytes[i + 9];
    }
    const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
    if (segLen < 2) break;
    i += 2 + segLen;
  }
  return null;
}

async function renderFirstPixelRgba(
  pdfBytes: Uint8Array
): Promise<{ rgba: [number, number, number, number]; warnings: string[] }> {
  const warnings: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(' '));
  };

  try {
    const loadingTask = pdfjsLib.getDocument({
      data: pdfBytes.slice(),
      verbosity: pdfjsLib.VerbosityLevel.WARNINGS,
    });
    const doc = await loadingTask.promise;
    try {
      const page = await doc.getPage(1);
      const viewport = page.getViewport({ scale: 1 });
      const w = Math.max(1, Math.floor(viewport.width));
      const h = Math.max(1, Math.floor(viewport.height));
      const canvas = createCanvas(w, h);
      const ctx = canvas.getContext('2d');
      await page.render({
        canvas: canvas as unknown as HTMLCanvasElement,
        canvasContext: ctx as unknown as CanvasRenderingContext2D,
        viewport,
      }).promise;
      const data = ctx.getImageData(Math.floor(w / 2), Math.floor(h / 2), 1, 1).data;
      return { rgba: [data[0], data[1], data[2], data[3]], warnings };
    } finally {
      await loadingTask.destroy();
    }
  } finally {
    console.warn = origWarn;
  }
}

function makeNoisyCyanCmykPixels(w: number, h: number, invert = false): Uint8Array {
  const buf = new Uint8Array(w * h * 4);
  let seed = 1234567;
  for (let p = 0; p < w * h; p++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const c = 210 + ((seed >>> 16) & 31);
    const m = (seed >>> 8) & 15;
    const y = (seed >>> 20) & 15;
    const k = 0;
    const i = p * 4;
    buf[i] = invert ? 255 - c : c;
    buf[i + 1] = invert ? 255 - m : m;
    buf[i + 2] = invert ? 255 - y : y;
    buf[i + 3] = invert ? 255 - k : k;
  }
  return buf;
}

function makeNoisyCyanRgbPixels(w: number, h: number): Uint8Array {
  const buf = new Uint8Array(w * h * 3);
  let seed = 99991;
  for (let p = 0; p < w * h; p++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    buf[p * 3] = 20 + ((seed >>> 16) & 31);
    buf[p * 3 + 1] = 230 + ((seed >>> 8) & 15);
    buf[p * 3 + 2] = 230 + ((seed >>> 20) & 15);
  }
  return buf;
}

async function makeSingleImageFlatePdf(opts: {
  width?: number;
  height?: number;
  colorSpace?: string;
  colorSpaceObj?: PDFObject;
  pixels: Uint8Array;
  decode?: number[];
  mask?: number[];
}): Promise<Uint8Array> {
  const width = opts.width ?? 150;
  const height = opts.height ?? 150;
  const doc = await PDFDocument.create();
  const page = doc.addPage([width, height]);
  const stream = doc.context.flateStream(opts.pixels, {
    Type: 'XObject',
    Subtype: 'Image',
    Width: width,
    Height: height,
    BitsPerComponent: 8,
    ...(opts.colorSpace ? { ColorSpace: opts.colorSpace } : {}),
  });
  if (opts.colorSpaceObj) {
    stream.dict.set(PDFName.of('ColorSpace'), opts.colorSpaceObj);
  }
  if (opts.decode) {
    stream.dict.set(PDFName.of('Decode'), doc.context.obj(opts.decode));
  }
  if (opts.mask) {
    stream.dict.set(PDFName.of('Mask'), doc.context.obj(opts.mask));
  }
  const imgRef = doc.context.register(stream);
  page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { Im1: imgRef } }));
  page.node.set(
    PDFName.of('Contents'),
    doc.context.register(
      doc.context.flateStream(new TextEncoder().encode(`q ${width} 0 0 ${height} 0 0 cm /Im1 Do Q`))
    )
  );
  return await doc.save();
}

function getAllImageStreams(doc: PDFDocument): PDFRawStream[] {
  const images: PDFRawStream[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype'))?.toString() === '/Image') {
      images.push(obj);
    }
  }
  return images;
}

describe('Finding 4: Color-Space-Safe PDF Image Recompression', () => {
  beforeAll(() => {
    installCanvasTestShims();
  });

  afterAll(() => {
    restoreCanvasTestShims();
  });

  it('converts FlateDecode DeviceCMYK without /Decode to valid 3-channel DeviceRGB JPEG', async () => {
    const pdf = await makeSingleImageFlatePdf({
      colorSpace: 'DeviceCMYK',
      pixels: makeNoisyCyanCmykPixels(150, 150, false),
    });

    const beforeRender = await renderFirstPixelRgba(pdf);
    const out = await compressPdf(pdf, { preset: 'recommended' });
    expect(out.byteLength).toBeLessThan(pdf.byteLength);

    const outDoc = await PDFDocument.load(out);
    const [img] = getAllImageStreams(outDoc);
    expect(img.dict.get(PDFName.of('Filter'))?.toString()).toBe('/DCTDecode');
    expect(img.dict.get(PDFName.of('ColorSpace'))?.toString()).toBe('/DeviceRGB');
    expect(img.dict.get(PDFName.of('Decode'))).toBeUndefined();
    expect(img.dict.get(PDFName.of('BitsPerComponent'))?.toString()).toBe('8');
    expect(parseJpegSofComponents(img.getContents())).toBe(3);

    const afterRender = await renderFirstPixelRgba(out);
    expect(afterRender.warnings).toEqual([]);
    // Original was cyan (low R, high G/B); output must preserve cyan polarity
    expect(beforeRender.rgba[2]).toBeGreaterThan(200);
    expect(afterRender.rgba[0]).toBeLessThan(60);
    expect(afterRender.rgba[1]).toBeGreaterThan(210);
    expect(afterRender.rgba[2]).toBeGreaterThan(210);
  });

  it('removes default 8-element /Decode when converting FlateDecode DeviceCMYK to DeviceRGB', async () => {
    const pdf = await makeSingleImageFlatePdf({
      colorSpace: 'DeviceCMYK',
      pixels: makeNoisyCyanCmykPixels(150, 150, false),
      decode: [0, 1, 0, 1, 0, 1, 0, 1],
    });

    const out = await compressPdf(pdf, { preset: 'recommended' });
    expect(out.byteLength).toBeLessThan(pdf.byteLength);

    const outDoc = await PDFDocument.load(out);
    const [img] = getAllImageStreams(outDoc);
    expect(img.dict.get(PDFName.of('Filter'))?.toString()).toBe('/DCTDecode');
    expect(img.dict.get(PDFName.of('ColorSpace'))?.toString()).toBe('/DeviceRGB');
    expect(img.dict.get(PDFName.of('Decode'))).toBeUndefined();
    expect(parseJpegSofComponents(img.getContents())).toBe(3);

    const afterRender = await renderFirstPixelRgba(out);
    expect(afterRender.rgba[0]).toBeLessThan(60);
    expect(afterRender.rgba[1]).toBeGreaterThan(210);
    expect(afterRender.rgba[2]).toBeGreaterThan(210);
  });

  it('preserves accurate color for FlateDecode DeviceCMYK with inverted /Decode [1 0 1 0 1 0 1 0]', async () => {
    const pdf = await makeSingleImageFlatePdf({
      colorSpace: 'DeviceCMYK',
      pixels: makeNoisyCyanCmykPixels(150, 150, true),
      decode: [1, 0, 1, 0, 1, 0, 1, 0],
    });

    const beforeRender = await renderFirstPixelRgba(pdf);
    const out = await compressPdf(pdf, { preset: 'recommended' });

    const outDoc = await PDFDocument.load(out);
    const [img] = getAllImageStreams(outDoc);
    expect(img.dict.get(PDFName.of('Filter'))?.toString()).toBe('/DCTDecode');
    expect(img.dict.get(PDFName.of('ColorSpace'))?.toString()).toBe('/DeviceRGB');
    expect(img.dict.get(PDFName.of('Decode'))).toBeUndefined();
    expect(parseJpegSofComponents(img.getContents())).toBe(3);

    const afterRender = await renderFirstPixelRgba(out);
    // Regression check: previously corrupted cyan into near-white [254, 254, 254]
    expect(beforeRender.rgba[0]).toBeLessThan(30);
    expect(afterRender.rgba[0]).toBeLessThan(60);
    expect(afterRender.rgba[1]).toBeGreaterThan(210);
    expect(afterRender.rgba[2]).toBeGreaterThan(210);
  });

  it('preserves FlateDecode DeviceCMYK image intact when color-key /Mask array is present', async () => {
    const pdf = await makeSingleImageFlatePdf({
      colorSpace: 'DeviceCMYK',
      pixels: makeNoisyCyanCmykPixels(150, 150, false),
      mask: [0, 250, 0, 20, 0, 20, 0, 20],
    });

    const beforeRender = await renderFirstPixelRgba(pdf);
    const out = await compressPdf(pdf, { preset: 'recommended' });

    const outDoc = await PDFDocument.load(out);
    const [img] = getAllImageStreams(outDoc);
    expect(img.dict.get(PDFName.of('Filter'))?.toString()).toBe('/FlateDecode');
    expect(img.dict.get(PDFName.of('ColorSpace'))?.toString()).toBe('/DeviceCMYK');
    expect(img.dict.get(PDFName.of('Mask'))).toBeInstanceOf(PDFArray);

    // Mask must continue hiding pixels (white page background), never turning opaque cyan
    const afterRender = await renderFirstPixelRgba(out);
    expect(beforeRender.rgba).toEqual([255, 255, 255, 255]);
    expect(afterRender.rgba).toEqual([255, 255, 255, 255]);
  });

  it('preserves FlateDecode DeviceCMYK parent and SMask /Matte relationship intact', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([150, 150]);

    const smask = doc.context.flateStream(new Uint8Array(150 * 150).fill(128), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 150,
      Height: 150,
      ColorSpace: 'DeviceGray',
      BitsPerComponent: 8,
    });
    smask.dict.set(PDFName.of('Matte'), doc.context.obj([1, 0, 0, 0]));
    const smaskRef = doc.context.register(smask);

    const parent = doc.context.flateStream(makeNoisyCyanCmykPixels(150, 150, false), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 150,
      Height: 150,
      ColorSpace: 'DeviceCMYK',
      BitsPerComponent: 8,
    });
    parent.dict.set(PDFName.of('SMask'), smaskRef);
    const parentRef = doc.context.register(parent);

    page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { Im1: parentRef } }));
    page.node.set(
      PDFName.of('Contents'),
      doc.context.register(
        doc.context.flateStream(new TextEncoder().encode('q 150 0 0 150 0 0 cm /Im1 Do Q'))
      )
    );
    const pdf = await doc.save();

    const beforeRender = await renderFirstPixelRgba(pdf);
    const out = await compressPdf(pdf, { preset: 'recommended' });
    const outDoc = await PDFDocument.load(out);
    const images = getAllImageStreams(outDoc);
    const outParent = images.find((s) => s.dict.has(PDFName.of('SMask')))!;
    const outSmask = images.find((s) => s.dict.has(PDFName.of('Matte')))!;

    expect(outParent.dict.get(PDFName.of('Filter'))?.toString()).toBe('/FlateDecode');
    expect(outParent.dict.get(PDFName.of('ColorSpace'))?.toString()).toBe('/DeviceCMYK');
    expect(outSmask.dict.get(PDFName.of('ColorSpace'))?.toString()).toBe('/DeviceGray');
    expect(outSmask.dict.get(PDFName.of('Matte'))?.toString()).toBe('[ 1 0 0 0 ]');

    const afterRender = await renderFirstPixelRgba(out);
    expect(afterRender.rgba).toEqual(beforeRender.rgba);
  });

  it('safely skips 4-colorant DeviceN with DeviceCMYK alternate instead of misclassifying as CMYK', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([150, 150]);
    // 4-spot-ink DeviceN has 150*150*4 bytes just like CMYK
    const tintFn = doc.context.stream(new Uint8Array(0));
    const csArray = doc.context.obj(['DeviceN', ['Cyan', 'Magenta', 'Yellow', 'Orange'], 'DeviceCMYK', tintFn]);
    const stream = doc.context.flateStream(makeNoisyCyanCmykPixels(150, 150, false), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 150,
      Height: 150,
      BitsPerComponent: 8,
    });
    stream.dict.set(PDFName.of('ColorSpace'), csArray);
    const imgRef = doc.context.register(stream);
    page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { Im1: imgRef } }));

    const pdf = await doc.save();
    const out = await compressPdf(pdf, { preset: 'recommended' });
    const outDoc = await PDFDocument.load(out);
    const [img] = getAllImageStreams(outDoc);

    expect(img.dict.get(PDFName.of('Filter'))?.toString()).toBe('/FlateDecode');
    expect(img.dict.get(PDFName.of('ColorSpace'))).toBeInstanceOf(PDFArray);
    expect((img.dict.get(PDFName.of('ColorSpace')) as PDFArray).get(0).toString()).toBe('/DeviceN');
  });

  it('safely skips ICCBased CMYK images (both direct array and indirect reference)', async () => {
    for (const indirect of [false, true]) {
      const doc = await PDFDocument.create();
      const page = doc.addPage([150, 150]);
      const iccStream = doc.context.flateStream(new Uint8Array(64), { N: 4 });
      const iccRef = doc.context.register(iccStream);
      const csArray = doc.context.obj(['ICCBased', iccRef]);
      const csEntry = indirect ? doc.context.register(csArray) : csArray;

      const stream = doc.context.flateStream(makeNoisyCyanCmykPixels(150, 150, false), {
        Type: 'XObject',
        Subtype: 'Image',
        Width: 150,
        Height: 150,
        BitsPerComponent: 8,
      });
      stream.dict.set(PDFName.of('ColorSpace'), csEntry);
      const imgRef = doc.context.register(stream);
      page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { Im1: imgRef } }));

      const pdf = await doc.save();
      const out = await compressPdf(pdf, { preset: 'recommended' });
      const outDoc = await PDFDocument.load(out);
      const [img] = getAllImageStreams(outDoc);

      expect(img.dict.get(PDFName.of('Filter'))?.toString()).toBe('/FlateDecode');
      const resolvedCs = outDoc.context.lookup(img.dict.get(PDFName.of('ColorSpace')), PDFArray);
      expect(resolvedCs.get(0).toString()).toBe('/ICCBased');
    }
  });

  it('does not overwrite DeviceCMYK or DeviceGray DCTDecode JPEGs with 3-channel RGB JPEG bytes', async () => {
    // High-quality JPEG payload that canvas recompression would shrink if allowed through
    const c = createCanvas(300, 300);
    const ctx = c.getContext('2d');
    for (let y = 0; y < 300; y += 15) {
      ctx.fillStyle = `rgb(${(y * 3) % 255}, ${(y * 5) % 255}, ${(y * 7) % 255})`;
      ctx.fillRect(0, y, 300, 15);
    }
    const q100Jpeg = new Uint8Array(await c.encode('jpeg', 100));

    for (const colorSpace of ['DeviceCMYK', 'DeviceGray'] as const) {
      const doc = await PDFDocument.create();
      const page = doc.addPage([300, 300]);
      const stream = doc.context.stream(q100Jpeg, {
        Type: 'XObject',
        Subtype: 'Image',
        Width: 300,
        Height: 300,
        ColorSpace: colorSpace,
        Filter: 'DCTDecode',
        BitsPerComponent: 8,
      });
      const imgRef = doc.context.register(stream);
      page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { Im1: imgRef } }));

      const pdf = await doc.save();
      const out = await compressPdf(pdf, { preset: 'strong' });
      const outDoc = await PDFDocument.load(out);
      const [img] = getAllImageStreams(outDoc);

      expect(img.dict.get(PDFName.of('ColorSpace'))?.toString()).toBe(`/${colorSpace}`);
      expect(img.getContents()).toEqual(q100Jpeg);
    }
  });

  it('recompresses plain DeviceRGB DCTDecode JPEG cleanly when no masks/custom decode exist', async () => {
    const c = createCanvas(400, 400);
    const ctx = c.getContext('2d');
    for (let y = 0; y < 400; y += 20) {
      ctx.fillStyle = `rgb(${(y * 3) % 255}, ${(y * 7) % 255}, ${(y * 11) % 255})`;
      ctx.fillRect(0, y, 400, 20);
    }
    const q100RgbJpeg = new Uint8Array(await c.encode('jpeg', 100));

    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 400]);
    const img = await doc.embedJpg(q100RgbJpeg);
    page.drawImage(img, { x: 0, y: 0, width: 400, height: 400 });
    const pdf = await doc.save();

    const out = await compressPdf(pdf, { preset: 'strong' });
    expect(out.byteLength).toBeLessThan(pdf.byteLength);

    const outDoc = await PDFDocument.load(out);
    const [outImg] = getAllImageStreams(outDoc);
    expect(outImg.dict.get(PDFName.of('Filter'))?.toString()).toBe('/DCTDecode');
    expect(outImg.dict.get(PDFName.of('ColorSpace'))?.toString()).toBe('/DeviceRGB');
    expect(outImg.getContents().byteLength).toBeLessThan(q100RgbJpeg.byteLength);
    expect(parseJpegSofComponents(outImg.getContents())).toBe(3);
  });

  it('keeps FlateDecode DeviceRGB control images visually equivalent after JPEG compression', async () => {
    const pdf = await makeSingleImageFlatePdf({
      colorSpace: 'DeviceRGB',
      pixels: makeNoisyCyanRgbPixels(150, 150),
    });

    const beforeRender = await renderFirstPixelRgba(pdf);
    const out = await compressPdf(pdf, { preset: 'recommended' });
    expect(out.byteLength).toBeLessThan(pdf.byteLength);

    const outDoc = await PDFDocument.load(out);
    const [img] = getAllImageStreams(outDoc);
    expect(img.dict.get(PDFName.of('Filter'))?.toString()).toBe('/DCTDecode');
    expect(img.dict.get(PDFName.of('ColorSpace'))?.toString()).toBe('/DeviceRGB');
    expect(parseJpegSofComponents(img.getContents())).toBe(3);

    const afterRender = await renderFirstPixelRgba(out);
    expect(afterRender.warnings).toEqual([]);
    for (let ch = 0; ch < 3; ch++) {
      expect(Math.abs(afterRender.rgba[ch] - beforeRender.rgba[ch])).toBeLessThan(35);
    }
  });

  it('does not downscale an image when a hard /Mask stream is present and preserves referenced mask stream', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([1200, 1200]);

    // 1-bit hard image mask stream (must stay lossless 1-bit / untouched)
    const hardMask = doc.context.flateStream(new Uint8Array(Math.ceil((1200 * 1200) / 8)).fill(0xff), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 1200,
      Height: 1200,
      ImageMask: true,
      BitsPerComponent: 1,
    });
    const hardMaskRef = doc.context.register(hardMask);

    const parent = doc.context.flateStream(makeNoisyCyanRgbPixels(1200, 1200), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 1200,
      Height: 1200,
      ColorSpace: 'DeviceRGB',
      BitsPerComponent: 8,
    });
    parent.dict.set(PDFName.of('Mask'), hardMaskRef);
    const parentRef = doc.context.register(parent);
    page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { Im1: parentRef } }));

    const pdf = await doc.save();
    // strong preset has maxDimension=1024; hard /Mask must prevent downscaling from 1200 to 1024
    const out = await compressPdf(pdf, { preset: 'strong', downsampleImages: true });
    const outDoc = await PDFDocument.load(out);
    const images = getAllImageStreams(outDoc);
    const outParent = images.find((s) => s.dict.has(PDFName.of('Mask')))!;
    const outMask = images.find((s) => s.dict.get(PDFName.of('ImageMask'))?.toString() === 'true')!;

    expect(outParent.dict.get(PDFName.of('Width'))?.toString()).toBe('1200');
    expect(outParent.dict.get(PDFName.of('Height'))?.toString()).toBe('1200');
    expect(outMask.dict.get(PDFName.of('Filter'))?.toString()).toBe('/FlateDecode');
  });
});
