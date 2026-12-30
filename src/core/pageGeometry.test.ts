import { PDFDocument, PDFName, PDFNumber, type PDFPage } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import '../viewer/pdfjs-polyfills';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { displayRectToPdf, displayToPdf, pageGeometry, pdfBoxToDisplay, pdfToDisplay } from './pageGeometry';

function setNumbers(page: PDFPage, angle: number, unit: number) {
  page.node.set(PDFName.Rotate, PDFNumber.of(angle));
  page.node.set(PDFName.of('UserUnit'), PDFNumber.of(unit));
}

describe('composition page geometry', () => {
  it('agrees with independent PDF.js viewports at every quarter turn', async () => {
    const doc = await PDFDocument.create();
    for (const angle of [0, 90, 180, 270, -90, 450]) {
      const page = doc.addPage();
      page.setMediaBox(-100, -50, 380, 600);
      page.setCropBox(-80, 20, 300, 560);
      setNumbers(page, angle, 1.25);
    }
    const task = getDocument({ data: await doc.save() });
    try {
      const pdf = await task.promise;
      for (const [i, page] of doc.getPages().entries()) {
        const g = pageGeometry(page);
        const viewport = (await pdf.getPage(i + 1)).getViewport({ scale: 1 });
        expect(g.rotation).toBe(viewport.rotation);
        expect([g.width, g.height]).toEqual([viewport.width, viewport.height]);
        expect(g.visible).toEqual({ left: -80, bottom: 20, right: 220, top: 550 });
        for (const [x, y] of [
          [-80, 20],
          [220, 550],
          [-80, 550],
          [220, 20],
          [41.5, 102.25],
        ]) {
          const [dx, dy] = viewport.convertToViewportPoint(x, y);
          expect(pdfToDisplay(g, x, y)).toEqual({ x: dx, y: dy });
          expect(displayToPdf(g, dx, dy)).toEqual({ x, y });
        }
        const rect = { x: 31.25, y: 75, width: 100, height: 125 };
        const box = displayRectToPdf(g, rect);
        expect(pdfBoxToDisplay(g, box)).toEqual(rect);
        const corners = [
          ...viewport.convertToViewportPoint(box.left, box.bottom),
          ...viewport.convertToViewportPoint(box.right, box.top),
        ];
        expect([corners[0], corners[2]].sort((a, b) => a - b)).toEqual([31.25, 131.25]);
        expect([corners[1], corners[3]].sort((a, b) => a - b)).toEqual([75, 200]);
      }
    } finally {
      await task.destroy();
    }
  });

  it('resolves inherited boxes and rotation without changing source dictionaries', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    const parent = doc.catalog.Pages();
    page.node.delete(PDFName.MediaBox);
    parent.set(PDFName.MediaBox, doc.context.obj([-300, -100, 200, 600]));
    parent.set(PDFName.CropBox, doc.context.register(doc.context.obj([100, 500, -200, 0])));
    parent.set(PDFName.Rotate, PDFNumber.of(-90));
    const before = [parent.toString(), page.node.toString()];
    const g = pageGeometry(page);
    expect(g).toMatchObject({ width: 500, height: 300, rotation: 270, unit: 1 });
    expect(displayRectToPdf(g, { x: 0, y: 0, width: 500, height: 150 })).toEqual({
      left: -50,
      bottom: 0,
      right: 100,
      top: 500,
    });
    expect([parent.toString(), page.node.toString()]).toEqual(before);
  });

  it('keeps fractional full-page crops inside the media box with no CropBox', async () => {
    const page = (await PDFDocument.create()).addPage([500.02, 841.89]);
    setNumbers(page, 90, 1.3);
    const g = pageGeometry(page);
    expect(g.visible).toEqual(g.media);
    expect(displayRectToPdf(g, { x: 0, y: 0, width: g.width, height: g.height })).toEqual(g.media);
  });

  it('rejects invalid source geometry instead of exposing additional content', async () => {
    const page = (await PDFDocument.create()).addPage([200, 300]);
    for (const [angle, unit] of [
      [45, 1],
      [0, 0],
      [0, -1],
      [90, 75001],
    ]) {
      setNumbers(page, angle, unit);
      expect(() => pageGeometry(page)).toThrow();
    }
    setNumbers(page, 0, 1);
    for (const box of [
      [0, 0, 20],
      [20, 20, 20, 30],
      [201, 0, 220, 50],
      [0, 300, 10, 400],
    ]) {
      page.node.set(PDFName.CropBox, page.doc.context.obj(box));
      expect(() => pageGeometry(page)).toThrow();
    }
  });

  it('rejects empty, non-finite and out-of-view selections in both directions', async () => {
    const page = (await PDFDocument.create()).addPage([200, 300]);
    page.setCropBox(20, 30, 100, 120);
    const g = pageGeometry(page);
    for (const override of [
      { x: -1 },
      { y: NaN },
      { height: 0 },
      { width: -1 },
      { width: 101 },
      { height: Infinity },
    ]) {
      expect(() => displayRectToPdf(g, { x: 0, y: 0, width: 100, height: 120, ...override })).toThrow();
    }
    for (const override of [
      { left: 19 },
      { bottom: 29 },
      { right: 121 },
      { top: 151 },
      { left: 120 },
      { right: NaN },
    ]) {
      expect(() => pdfBoxToDisplay(g, { ...g.visible, ...override })).toThrow();
    }
  });
});
