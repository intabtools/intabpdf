import { PDFString, type PDFRef, type PDFContext } from 'pdf-lib'
import type { Metrics } from './liberation'

// Identity-H CIDs equal TrueType glyph indexes. Keep ToUnicode one-to-one.
export function fontTables(metrics: Metrics) {
  const byId = new Map<number, { cp: number; width: number }>()
  for (const [cp, { gid, width }] of metrics.glyphs) {
    if (byId.has(gid)) throw Error('Ambiguous Unicode mapping.')
    byId.set(gid, { cp, width })
  }
  const entries = [...byId].sort(([a], [b]) => a - b)
  const widths: (number | number[])[] = []
  let last = -2
  let run: number[] = []
  for (const [gid, g] of entries) {
    if (gid !== last + 1) {
      run = []
      widths.push(gid, run)
    }
    last = gid
    run.push(g.width)
  }
  const hex = (n: number) => '<' + n.toString(16).padStart(4, '0') + '>'
  const lines = [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <FFFF>',
    'endcodespacerange',
  ]
  for (let i = 0; i < entries.length; i += 100) {
    const slice = entries.slice(i, i + 100)
    lines.push(
      slice.length + ' beginbfchar',
      ...slice.map(([gid, { cp }]) => hex(gid) + ' ' + hex(cp)),
      'endbfchar',
    )
  }
  lines.push('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end')
  return { widths, cmap: lines.join('\n') }
}

export function cidFont(
  c: PDFContext,
  base: string,
  metrics: Metrics,
  file: PDFRef,
  unicode: PDFRef,
  italic: boolean,
  bold: boolean,
) {
  const descriptor = c.obj({
    Type: 'FontDescriptor',
    FontName: base,
    Flags: 32 + (italic ? 64 : 0),
    FontBBox: metrics.bbox,
    ItalicAngle: italic ? -12 : 0,
    Ascent: metrics.font.Ascender,
    Descent: metrics.font.Descender,
    CapHeight: metrics.capHeight,
    StemV: bold ? 120 : 80,
    FontFile2: file,
  })
  const descendant = c.obj({
    Type: 'Font',
    Subtype: 'CIDFontType2',
    BaseFont: base,
    CIDToGIDMap: 'Identity',
    CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 },
    FontDescriptor: descriptor,
    W: fontTables(metrics).widths,
  })
  return c.obj({
    Type: 'Font',
    Subtype: 'Type0',
    BaseFont: base,
    Encoding: 'Identity-H',
    DescendantFonts: [descendant],
    ToUnicode: unicode,
  })
}

export function installFace(
  c: PDFContext,
  base: string,
  metrics: Metrics,
  bytes: Uint8Array,
  italic: boolean,
  bold: boolean,
) {
  const file = c.flateStream(bytes, { Length1: bytes.length })
  const unicode = c.flateStream(fontTables(metrics).cmap)
  file.updateDict()
  unicode.updateDict()
  return cidFont(c, base, metrics, c.register(file), c.register(unicode), italic, bold)
}
