import { PDFArray, PDFDict, PDFName, PDFNumber, StandardFontEmbedder, StandardFonts } from 'pdf-lib';

const key = PDFName.of;
export function requireContent(value: unknown, reason: string): asserts value {
  if (!value) throw new Error(reason);
}
function number(array: PDFArray, i: number) {
  const n = array.lookup(i, PDFNumber).asNumber();
  requireContent(Number.isFinite(n), 'Invalid font metrics.');
  return n;
}

// Only horizontal Identity-H fonts have the fixed two-byte code boundaries
// assumed here. Keep ranges compressed, including very large default runs.
function cidWidths(font: PDFDict) {
  const fallback = font.lookupMaybe(key('DW'), PDFNumber)?.asNumber() ?? 1000;
  const w = font.lookupMaybe(key('W'), PDFArray);
  const ranges: { start: number; end: number; width: number | PDFArray }[] = [];
  for (let i = 0; w && i < w.size();) {
    const start = number(w, i++);
    const next = w.lookup(i++);
    const end = next instanceof PDFArray ? start + next.size() - 1 : number(w, i - 1);
    requireContent(
      Number.isInteger(start) &&
        Number.isInteger(end) &&
        start > (ranges.at(-1)?.end ?? -1) &&
        end >= start &&
        end <= 65535,
      'Unsupported CID widths.',
    );
    ranges.push({ start, end, width: next instanceof PDFArray ? next : number(w, i++) });
  }
  return (code: number) => {
    let lo = 0,
      hi = ranges.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const r = ranges[mid];
      if (code < r.start) hi = mid;
      else if (code > r.end) lo = mid + 1;
      else return typeof r.width === 'number' ? r.width : number(r.width, code - r.start);
    }
    return fallback;
  };
}

// Cache only static PDF base-font data. Never retain document objects.
const standardTables = new Map<StandardFonts, { bounds: number[]; widths: number[] }>();
function baseMetrics(standard: StandardFonts) {
  let table = standardTables.get(standard);
  if (!table) {
    const afm = StandardFontEmbedder.for(
      standard as unknown as Parameters<typeof StandardFontEmbedder.for>[0],
    );
    const widths: number[] = [];
    for (const cp of afm.encoding.supportedCodePoints) {
      const { code, name } = afm.encoding.encodeUnicodeCodePoint(cp);
      widths[code] = afm.font.getWidthOfGlyph(name) ?? NaN;
    }
    table = { bounds: afm.font.FontBBox, widths };
    standardTables.set(standard, table);
  }
  return table;
}

export function textMetrics(font: PDFDict) {
  const subtype = font.lookup(key('Subtype'));
  const cid = subtype === key('Type0');
  const body = cid ? font.lookup(key('DescendantFonts'), PDFArray).lookup(0, PDFDict) : font;
  const descriptor = body.lookupMaybe(key('FontDescriptor'), PDFDict);
  const box = descriptor?.lookupMaybe(key('FontBBox'), PDFArray);
  let bounds: number[];
  let width: (code: number) => number;
  if (cid) {
    requireContent(
      font.lookup(key('Encoding')) === key('Identity-H') &&
        body.lookup(key('Subtype')) === key('CIDFontType2'),
      'Unsupported composite font or writing direction.',
    );
    width = cidWidths(body);
  } else {
    requireContent(subtype === key('TrueType') || subtype === key('Type1'), 'Unsupported text font type.');
    const widths = body.lookupMaybe(key('Widths'), PDFArray);
    if (widths) {
      const first = body.lookup(key('FirstChar'), PDFNumber).asNumber();
      width = (code) => number(widths, code - first);
    } else {
      const base = body.lookup(key('BaseFont'), PDFName).decodeText();
      const standard = Object.values(StandardFonts).find((s) => s === base);
      const encoding = font.lookup(key('Encoding'));
      requireContent(
        !descriptor &&
          standard &&
          /^(Helvetica|Times-|Courier)/.test(base) &&
          (!encoding || encoding === key('WinAnsiEncoding')),
        'Unsupported font widths or encoding.',
      );
      const table = baseMetrics(standard);
      bounds = table.bounds;
      width = (code) => {
        requireContent(
          encoding || (code >= 32 && code <= 126 && code !== 39 && code !== 96),
          'Unsupported standard-font character.',
        );
        return table.widths[code];
      };
      return { bounds, width, cid };
    }
  }
  requireContent(box && box.size() === 4, 'Missing font bounds.');
  bounds = [0, 1, 2, 3].map((i) => number(box, i));
  requireContent(bounds[0] < bounds[2] && bounds[1] < bounds[3], 'Invalid font bounds.');
  return { bounds, width, cid };
}
