import { execFileSync } from 'node:child_process';
import { createCanvas } from '@napi-rs/canvas';
import { decodePDFRawStream, degrees, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { mergePdfs } from './merge';
import { signPdf, type SignaturePosition } from './sign';

// Two tones distinguish an upright stamp from an upside-down one.
const canvas = createCanvas(140, 50);
const ctx = canvas.getContext('2d');
ctx.fillRect(0, 0, 70, 50);
ctx.fillStyle = '#888';
ctx.fillRect(70, 0, 70, 50);
const stamp = canvas.toBuffer('image/png');

const geometries = [0, 90, 180, 270].flatMap(angle => [
  { angle, media: [0, 0, 300, 420], crop: null, size: [300, 420] },
  { angle, media: [-120, 80, 480, 320], crop: null, size: [480, 320] },
  { angle, media: [0, 0, 600, 800], crop: [100, 140, 400, 540], size: [400, 540] },
  // Crop extends past the left and top edges of the media.
  { angle, media: [40, -80, 600, 360], crop: [-10, 0, 500, 340], size: [450, 280] },
]);

async function mixedPages() {
  const doc = await PDFDocument.create();
  for (const { angle, media, crop } of geometries) {
    const page = doc.addPage();
    page.setMediaBox(media[0], media[1], media[2], media[3]);
    if (crop) page.setCropBox(crop[0], crop[1], crop[2], crop[3]);
    page.setRotation(degrees(angle));
    page.drawText('KEEP', { x: 180, y: 220, size: 12 });
  }
  return doc.save();
}

async function pageGeometry(pdf: Uint8Array) {
  const doc = await PDFDocument.load(pdf);
  return doc.getPages().map(page => ({
    media: page.getMediaBox(), crop: page.getCropBox(), angle: page.getRotation().angle,
  }));
}

// Poppler, one pixel per point. All bounds below are in screen coordinates.
function render(pdf: Uint8Array) {
  const pgm = execFileSync('pdftoppm', ['-gray', '-cropbox', '-r', '72', '-'], {
    input: pdf, maxBuffer: 8 * 1024 * 1024, timeout: 5000,
  });
  // pdftoppm writes a sequence of binary PGM images to stdout.
  let offset = 0;
  const pages = [];
  while (offset < pgm.length) {
    const header = /^P5\n(\d+) (\d+)\n255\n/.exec(pgm.toString('ascii', offset, offset + 32));
    if (!header) throw new Error('Missing PGM header');
    const width = Number(header[1]), height = Number(header[2]);
    offset += header[0].length;
    const pixels = pgm.subarray(offset, offset + width * height);
    offset += pixels.length;
    pages.push({ width, height, pixels });
  }
  return pages;
}

type RenderedPage = ReturnType<typeof render>[number];

function changedBounds(before: RenderedPage, after: RenderedPage) {
  const { width, height } = before;
  expect([after.width, after.height]).toEqual([width, height]);
  let left = Infinity, right = -1, top = Infinity, bottom = -1;
  for (let i = 0; i < after.pixels.length; i++) {
    if (before.pixels[i] === after.pixels[i]) continue;
    const x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  expect(right).toBeGreaterThanOrEqual(0);
  return { left, right, top, bottom };
}

const positions: SignaturePosition[] = [
  'top-left', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right',
];

describe('visible PDF placement', () => {
  it.each(positions)('renders upright %s signatures on mixed pages', async position => {
    const source = await mixedPages();
    let signed = source;
    for (const pageIndex of geometries.keys()) {
      const addDate = pageIndex % 2 === 0;
      signed = await signPdf(signed, stamp, { pageIndex, position, addDate, dateText: '2026-12-13' });
    }
    expect(await pageGeometry(signed)).toEqual(await pageGeometry(source));
    const before = render(source), after = render(signed);
    for (const [i, { angle, size }] of geometries.entries()) {
      const addDate = i % 2 === 0;
      const [w, h] = angle % 180 ? [size[1], size[0]] : size;
      expect([after[i].width, after[i].height]).toEqual([w, h]);
      const x = position.endsWith('left') ? 36 : position.endsWith('right') ? w - 176 : (w - 140) / 2;
      const y = position.startsWith('top') ? 36 : h - 86;
      const bounds = changedBounds(before[i], after[i]);
      expect(bounds.left).toBe(x);
      expect(Math.abs(bounds.right - (x + 139))).toBeLessThanOrEqual(1);
      expect(bounds.top).toBe(y);
      expect(Math.abs(bounds.bottom - (y + (addDate ? 61 : 49)))).toBeLessThanOrEqual(1);
      expect(after[i].pixels[(y + 25) * w + x + 10]).toBe(0);
      expect(after[i].pixels[(y + 25) * w + x + 130]).toBe(136);
    }
  });

  it('keeps each page number centered at the visible bottom and preserves the source', async () => {
    const source = await mixedPages();
    const numbered = await mergePdfs([source], { addPageNumbers: true });
    expect(await pageGeometry(numbered)).toEqual(await pageGeometry(source));
    const before = render(source), after = render(numbered);
    for (const [i, { angle, size }] of geometries.entries()) {
      const [w, h] = angle % 180 ? [size[1], size[0]] : size;
      const bounds = changedBounds(before[i], after[i]);
      expect(Math.abs((bounds.left + bounds.right + 1 - w) / 2)).toBeLessThanOrEqual(2);
      expect(bounds.right - bounds.left).toBeGreaterThan(18);
      expect(bounds.top).toBeGreaterThanOrEqual(h - 30);
      expect(bounds.top).toBeLessThan(h - 24);
      expect(Math.abs(bounds.bottom - (h - 20))).toBeLessThanOrEqual(1);
    }
    const text = execFileSync('pdftotext', ['-cropbox', '-', '-'], {
      input: numbered, encoding: 'utf8', timeout: 5000,
    }).split('\f');
    for (const i of geometries.keys()) {
      expect(text[i]).toContain('KEEP');
      expect(text[i].replace(/\s/g, '')).toContain(`${i + 1}/${geometries.length}`);
    }
  });

  it('maps custom coordinates through inherited boxes and rotation without changing other pages', async () => {
    const doc = await PDFDocument.create();
    const first = doc.addPage();
    first.drawText('KEEP', { x: 180, y: 220 });
    doc.addPage();
    const parent = doc.catalog.Pages();
    parent.set(PDFName.CropBox, doc.context.obj([100, 140, 500, 680]));
    parent.set(PDFName.Rotate, doc.context.obj(-90));
    const source = await doc.save();
    const signed = await signPdf(source, stamp, { x: 25, y: 70, width: 110, height: 40 });
    const before = render(source), after = render(signed);
    expect(after[0].pixels.equals(before[0].pixels)).toBe(true);
    const bounds = changedBounds(before[1], after[1]);
    expect(bounds.left).toBe(25);
    expect(bounds.top).toBe(290);
    expect(Math.abs(bounds.right - 134)).toBeLessThanOrEqual(1);
    expect(Math.abs(bounds.bottom - 329)).toBeLessThanOrEqual(1);
  });

  it('rejects a crop with no visible intersection instead of saving an invisible mark', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([100, 200]).setCropBox(300, 300, 40, 50);
    const source = await doc.save();
    await expect(signPdf(source, stamp)).rejects.toThrow(/no visible area/);
    await expect(mergePdfs([source], { addPageNumbers: true })).rejects.toThrow(/no visible area/);
  });

  it('uses the full stamp area without a date on a tight rotated crop', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    // Exactly 140 × 50 points for the image after rotation and the two-point inset.
    page.setCropBox(100, 140, 54, 144);
    page.setRotation(degrees(90));
    const source = await doc.save();
    const signed = await signPdf(source, stamp, { addDate: false, dateText: '2026-01-02' });
    const bounds = changedBounds(render(source)[0], render(signed)[0]);
    expect(bounds.left).toBe(2);
    expect(bounds.top).toBe(2);
    expect(Math.abs(bounds.right - 141)).toBeLessThanOrEqual(1);
    expect(Math.abs(bounds.bottom - 51)).toBeLessThanOrEqual(1);
    const text = execFileSync('pdftotext', ['-cropbox', '-', '-'], { input: signed, encoding: 'utf8' });
    expect(text.trim()).toBe('');
  });

  it('fits a dated signature and a footer on tiny cropped pages', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    page.setCropBox(100, 140, 36, 84);
    page.setRotation(degrees(90));
    const tiny = doc.addPage();
    tiny.setCropBox(100, 140, 14, 12);
    const source = await doc.save();
    const signed = await signPdf(source, stamp, { pageIndex: 0, addDate: true });
    const numbered = await mergePdfs([source], { addPageNumbers: true });
    const before = render(source);
    for (const [pdf, i, w, h] of [[signed, 0, 84, 36], [numbered, 1, 14, 12]] as const) {
      const bounds = changedBounds(before[i], render(pdf)[i]);
      expect(bounds.left).toBeGreaterThan(0);
      expect(bounds.top).toBeGreaterThan(0);
      expect(bounds.right).toBeLessThan(w - 1);
      expect(bounds.bottom).toBeLessThan(h - 1);
      expect(bounds.right - bounds.left).toBeGreaterThan(w / 2);
    }
  });
});

const originalStreams = ['q 0.4 g', '80 110 50 30 re f Q'];

function checkStreams(doc: PDFDocument) {
  const refs = doc.getPages().map(({ node }) => {
    const contents = node.lookup(PDFName.Contents, PDFArray).asArray();
    const decoded = contents.map(ref => {
      const stream = doc.context.lookup(ref);
      if (!(stream instanceof PDFRawStream)) throw new Error('Missing content stream');
      return new TextDecoder().decode(decodePDFRawStream(stream).decode());
    });
    const index = decoded.indexOf(originalStreams[0]);
    expect(index).toBeGreaterThanOrEqual(0);
    expect(decoded.slice(index, index + 2)).toEqual(originalStreams);
    return contents.slice(index, index + 2);
  });
  expect(refs[0]).toEqual(refs[1]);
}

async function sharedPages() {
  const doc = await PDFDocument.create();
  const { context } = doc;
  const streams = originalStreams.map(s => context.register(context.flateStream(s)));
  const contents = context.register(context.obj(streams));
  const resources = context.register(context.obj({ XObject: context.register(context.obj({})) }));
  for (const angle of [0, 90]) {
    const page = doc.addPage([350, 450]);
    page.setRotation(degrees(angle));
    page.setCropBox(20, 30, 300, 360 + angle / 3);
    page.node.set(PDFName.Contents, contents);
    page.node.set(PDFName.Resources, resources);
  }
  return doc.save();
}

describe('shared indirect page contents', () => {
  it.each([0, 1])('isolates a dated stamp on page index %i', async pageIndex => {
    const input = await sharedPages();
    const signed = await signPdf(input, stamp, { pageIndex, addDate: true });
    const before = render(input), after = render(signed);
    const other = 1 - pageIndex;
    expect(after[other].pixels.equals(before[other].pixels)).toBe(true);
    expect(changedBounds(before[pageIndex], after[pageIndex]).top).toBe(after[pageIndex].height - 86);
    const doc = await PDFDocument.load(signed);
    checkStreams(doc);
    const original = (await PDFDocument.load(input)).getPage(other).node;
    const untouched = doc.getPage(other).node;
    expect(untouched.Resources()?.lookup(PDFName.XObject, PDFDict).keys()).toEqual([]);
    expect(untouched.Contents()?.toString()).toBe(original.Contents()?.toString());
    expect(untouched.Resources()?.toString()).toBe(original.Resources()?.toString());
  });

  it.each([
    { indices: [], labels: ['', ''] },
    { indices: [0], labels: ['1/2', ''] },
    { indices: [1], labels: ['', '2/2'] },
    { indices: undefined, labels: ['1/2', '2/2'] },
  ])('draws exactly the requested footers $labels', async ({ indices, labels }) => {
    const input = await sharedPages();
    const numbered = await mergePdfs([input], { addPageNumbers: true, pageNumberIndices: indices });
    const text = execFileSync('pdftotext', ['-cropbox', '-', '-'], { input: numbered, encoding: 'utf8' });
    expect(text.split('\f').slice(0, -1).map(s => s.replace(/\s/g, ''))).toEqual(labels);
    checkStreams(await PDFDocument.load(numbered));
    const before = render(input), after = render(numbered);
    for (const [i, label] of labels.entries()) {
      if (label) expect(changedBounds(before[i], after[i]).top).toBeGreaterThanOrEqual(after[i].height - 30);
      else expect(after[i].pixels.equals(before[i].pixels)).toBe(true);
    }
  });
});

it('isolates numbering resources inherited from a common page tree', async () => {
  const doc = await PDFDocument.load(await sharedPages());
  doc.catalog.Pages().set(PDFName.Resources, doc.context.obj({ Font: {} }));
  for (const page of doc.getPages()) page.node.delete(PDFName.Resources);
  const input = await doc.save();
  const numbered = await mergePdfs([input], { addPageNumbers: true, pageNumberIndices: [1] });
  const output = await PDFDocument.load(numbered);
  expect(output.getPages().map(page => page.node.Resources()?.lookup(PDFName.Font, PDFDict).keys().length)).toEqual([0, 1]);
  await expect(mergePdfs([input], { addPageNumbers: true, pageNumberIndices: [2] })).rejects.toThrow(/index/);
});
