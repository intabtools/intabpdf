import { execFileSync } from 'node:child_process';
import { createCanvas } from '@napi-rs/canvas';
import { PDFDict, PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { expect, it } from 'vitest';
import '../../viewer/pdfjs-polyfills';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { composePdf } from './export';
import type { PdfBox } from '../pageGeometry';

const n = PDFName.of;
const top = { left: 0, bottom: 300, right: 300, top: 600 };
async function fixture(body: string) {
  const doc = await PDFDocument.create(),
    page = doc.addPage([300, 600]),
    c = doc.context;
  const font = await doc.embedFont(StandardFonts.Courier);
  page.node.set(PDFName.Resources, c.obj({ Font: { F: font.ref } }));
  page.node.set(PDFName.Contents, c.register(c.flateStream(body)));
  return doc;
}
function compose(bytes: Uint8Array, box: PdfBox = top) {
  return composePdf(
    { id: 's', bytes },
    {
      sourceId: 's',
      regions: [{ page: 0, id: 'a', box }],
      sheets: [
        {
          kind: 'composed',
          id: 'out',
          width: 300,
          height: 600,
          placements: [{ region: 'a', x: box.left, y: 600 - box.top, scale: 1, rotation: 0 }],
        },
      ],
    },
  );
}
async function text(bytes: Uint8Array) {
  const task = getDocument({ data: bytes.slice(), useSystemFonts: true });
  try {
    const page = await (await task.promise).getPage(1);
    return (await page.getTextContent()).items
      .map((item) => ('str' in item ? item.str : ''))
      .join('')
      .replace(/\s/g, '');
  } finally {
    await task.destroy();
  }
}
function render(input: Uint8Array) {
  return execFileSync('pdftoppm', ['-singlefile', '-r', '72', '-gray', '-'], { input });
}

it('keeps text state, line positioning and string boundaries across removed TJ and Tj operations', async () => {
  const doc = await fixture(String.raw`% BT 0 0 Td (comment) Tj
 q 1 0 0 1 0 20 cm BT /F 12 Tf 20 90 Td [(HID) -20 (DEN)] TJ
 0 310 Td (KEEP\(Tj\)) Tj 100 TL T* <4142 43> Tj ET Q
 BT /F 10 Tf 20 250 Td 100 Ts (RISE) Tj ET`);
  const result = await compose(await doc.save());
  expect(await text(result)).toBe('KEEP(Tj)ABCRISE');
});

it('keeps a partially visible edge glyph, refusing a run with whole excluded characters', async () => {
  const source = await (await fixture('BT /F 20 Tf 94 390 Td (WIDE) Tj ET')).save();
  const result = await compose(source, { ...top, left: 100 });
  expect(await text(result)).toBe('WIDE');
  const reference = await (
    await fixture('q 100 300 200 300 re W n BT /F 20 Tf 94 390 Td (WIDE) Tj ET Q')
  ).save();
  expect(render(result).equals(render(reference))).toBe(true);
  await expect(compose(source, { ...top, left: 120 })).rejects.toThrow(/crosses a text run/);
});

it('removes horizontally excluded independent runs and preserves kept text in place', async () => {
  const doc = await fixture('BT /F 12 Tf 10 375 Td (HIDDEN) Tj 140 0 Td (KEEP) Tj 152 15 Td (X) Tj ET');
  expect(await text(await compose(await doc.save(), { ...top, left: 110 }))).toBe('KEEP');
});

it.each([
  ['BT /F 12 Tf 20 150 Td (HIDDEN) Tj (KEEP) Tj ET', /advances/],
  ['BT /F 12 Tf 7 Tr (MASK) Tj ET 10 10 20 20 re f', /clipping/],
  ['BT /F 12 Tf 0 1 -1 0 10 10 Tm (X) Tj ET', /skewed/],
  ['/Span << /ActualText (replacement) >> BDC BT /F 12 Tf 20 150 Td (HIDDEN) Tj ET EMC', /ActualText/],
  ['/Span << /Actual#54ext (replacement) >> BDC BT /F 12 Tf 20 150 Td (HIDDEN) Tj ET EMC', /ActualText/],
  ['/O#43 << /MCID 1 >> BDC EMC', /optional content/],
  ['/Span << /MCID 1 ) >> BDC EMC', /dictionary/],
  ['BI /W 1 /H 1 ID abc EI', /Inline images/],
  ['BT /F 12 Tf (missing', /Unterminated/],
  ['BT /F 12 Tf 20 390 Td [(KEEP)] (EXTRA) TJ ET', /array/],
  ['BT /F 12 Tf 20 390 Td <414G> Tj ET', /hex/],
  ['Q', /Unbalanced/],
  ['BT /F 12 Tf 20 299 Td (HIDDEN) Tj ET', /baseline/],
  ['BT /F 12 Tf 300.1 390 Td (X) Tj ET', /crosses/],
] as const)('refuses unsafe content %s without affecting standalone operations', async (body, reason) => {
  const bytes = await (await fixture(body)).save();
  await expect(compose(bytes)).rejects.toThrow(reason);
  const output = await composePdf(
    { id: 's', bytes },
    {
      sourceId: 's',
      regions: [{ page: 0, id: 'a', box: top }],
      sheets: [{ kind: 'crop', id: 'out', region: 'a' }],
    },
  );
  expect((await PDFDocument.load(output)).getPage(0).getHeight()).toBe(300);
});

it('keeps WinAnsi bytes and handles content split across streams without inserting delimiters', async () => {
  const doc = await fixture('');
  doc
    .getPage(0)
    .node.set(
      PDFName.Contents,
      doc.context.obj(
        ['BT /F 12 Tf 20 390 Td <4361', '66E9> Tj ET'].map((part) =>
          doc.context.register(doc.context.flateStream(part)),
        ),
      ),
    );
  expect(await text(await compose(await doc.save()))).toBe('Café');
});

it('refuses nested forms instead of mistaking them for image scans', async () => {
  const doc = await fixture('/Nested Do'),
    c = doc.context;
  const ref = c.register(
    c.flateStream('BT /F 12 Tf (HIDDEN) Tj ET', { Subtype: 'Form', Type: 'XObject', BBox: [0, 0, 300, 600] }),
  );
  doc
    .getPage(0)
    .node.Resources()!
    .set(PDFName.XObject, c.obj({ Nested: ref }));
  await expect(compose(await doc.save())).rejects.toThrow(/Nested forms/);
});

it.each([false, true])('keeps scan pixels and filters an optional searchable OCR layer (%s)', async (ocr) => {
  const doc = await PDFDocument.create(),
    page = doc.addPage([300, 600]);
  const canvas = createCanvas(600, 1200),
    ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, 600, 1200);
  ctx.fillStyle = 'black';
  ctx.font = '28px sans-serif';
  ctx.fillText('VISIBLE', 40, 200);
  ctx.fillText('HIDDEN', 40, 880);
  const image = await doc.embedJpg(canvas.toBuffer('image/jpeg', 88));
  page.drawImage(image, { x: 0, y: 0, width: 300, height: 600 });
  if (ocr) {
    const f = await doc.embedFont(StandardFonts.Helvetica);
    page.node.Resources()!.lookup(PDFName.Font, PDFDict).set(n('F'), f.ref);
    page.node.addContentStream(
      doc.context.register(
        doc.context.flateStream('BT /F 14 Tf 3 Tr 20 500 Td (VISIBLE) Tj 0 -340 Td (HIDDEN) Tj ET'),
      ),
    );
  }
  const input = await doc.save();
  const output = await compose(input);
  expect(await text(output)).toBe(ocr ? 'VISIBLE' : '');
  expect(execFileSync('pdftotext', ['-', '-'], { input: output, encoding: 'utf8' }).trim()).toBe(
    ocr ? 'VISIBLE' : '',
  );
  const expected = render(input);
  // Keep the top half of the original scan pixel-for-pixel and require
  // white paper throughout the excluded half, including the second label.
  expect(expected.subarray(-90000).some((p) => p < 100)).toBe(true);
  expected.fill(255, expected.length - 90000);
  expect(render(output).equals(expected)).toBe(true);
});

it('preserves positioned TJ spacing, high bytes and odd hex padding across an excluded line', async () => {
  const kept = 'BT /F 16 Tf 20 470 Td [(Café) -180 <4e6F74652>] TJ ET';
  const input = await (await fixture(kept + ' BT /F 16 Tf 20 100 Td [(ANS) 30 (WER)] TJ ET')).save();
  const output = await compose(input);
  expect(await text(output)).toBe('CaféNote');
  expect(render(output).equals(render(await (await fixture(kept)).save()))).toBe(true);
});
