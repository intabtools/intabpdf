import { execFileSync } from 'node:child_process';
import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { imageCells, imagePages } from './image-layout';
import { imagesToPdf } from './images-to-pdf';

const images = ['red', 'lime', 'blue', 'cyan', 'magenta', 'yellow', 'black'].map((color, index) => {
  const canvas = createCanvas(60, 30);
  const context = canvas.getContext('2d');
  context.fillStyle = color;
  context.fillRect(0, 0, 60, 30);
  return { name: color, bytes: canvas.encodeSync('png'), rotation: index === 1 ? 90 : 0 };
});

describe('image page layouts', () => {
  it.each([1, 2, 4, 6] as const)(
    'places each image once at %i per sheet, including the last partial sheet',
    async (count) => {
      const pdf = await PDFDocument.load(await imagesToPdf(images, { imagesPerPage: count }));
      expect(pdf.getPageCount()).toBe(Math.ceil(images.length / count));
      pdf.getPages().forEach((page, index) => {
        expect(page.node.normalizedEntries().XObject.keys()).toHaveLength(
          Math.min(count, images.length - index * count),
        );
      });
    },
  );

  it('keeps natural page sizing independent of grid choices', async () => {
    const pdf = await PDFDocument.load(
      await imagesToPdf(images, { pageSize: 'fit', imagesPerPage: 6 }),
    );
    expect(pdf.getPageCount()).toBe(7);
    expect(pdf.getPage(1).getSize()).toEqual({ width: 30, height: 60 });
  });

  it('maps column and row order, margins, gaps and page overrides consistently', () => {
    expect(imagePages(7, { imagesPerPage: 4, pageOverrides: { 0: 2 } })).toEqual([
      { start: 0, count: 2 },
      { start: 2, count: 4 },
      { start: 6, count: 4 },
    ]);
    const rows = imageCells(612, 792, 6, 18, false, { spacing: 18 });
    expect(rows[1]).toEqual({ x: 216, y: 18, width: 180, height: 369 });
    const cols = imageCells(612, 792, 6, 18, false, { spacing: 18, order: 'vertical' });
    expect(cols[1]).toEqual({ x: 18, y: 276, width: 279, height: 240 });
    expect(() => imageCells(612, 792, 6, 18, false, { spacing: 999 })).toThrow(/gap/);
  });

  it('renders cover within each cell, keeps gutters clear and numbers sheets', async () => {
    const input = await imagesToPdf(images, {
      pageSize: 'letter',
      imagesPerPage: 4,
      pageOverrides: { 0: 2 },
      margin: 'small',
      spacing: 18,
      imageFit: 'cover',
      addPageNumbers: true,
    });
    const bytes = execFileSync('pdftoppm', ['-singlefile', '-r', '72', '-'], {
      input,
      maxBuffer: 2000000,
    });
    const pixels = bytes.subarray(-612 * 792 * 3);
    const pixel = (x: number, y: number) =>
      pixels.toString('hex', (y * 612 + x) * 3, (y * 612 + x + 1) * 3);
    expect(pixel(10, 300)).toBe('ffffff');
    expect(pixel(150, 300)).toBe('ff0000');
    expect(pixel(306, 300)).toBe('ffffff');
    expect(pixel(480, 300)).toBe('00ff00');
    expect(pixel(480, 790)).toBe('ffffff');
    const text = execFileSync('pdftotext', ['-', '-'], { input, encoding: 'utf8' });
    expect(text.replace(/\s/g, '')).toBe('1/32/33/3');
  });
});
