import { StandardFontEmbedder, StandardFonts } from 'pdf-lib'

export type StandardFontFamily = 'helvetica' | 'times' | 'courier'
export type TextAlign = 'left' | 'center' | 'right'
export type FontFaceCode =
  | 'H'
  | 'HB'
  | 'HO'
  | 'HBO'
  | 'T'
  | 'TB'
  | 'TI'
  | 'TBI'
  | 'C'
  | 'CB'
  | 'CO'
  | 'CBO'

export const STANDARD_FONT_FAMILIES: readonly StandardFontFamily[] = ['helvetica', 'times', 'courier']
export const TEXT_ALIGNS: readonly TextAlign[] = ['left', 'center', 'right']
export const TEXT_BOX_PAD = 4
export const MIN_FONT_SIZE = 8
export const MAX_FONT_SIZE = 96
export const MIN_LINE_HEIGHT = 1
export const MAX_LINE_HEIGHT = 2.5
export const MAX_TEXT_LENGTH = 4096

export const FONT_FACE_META: Record<
  FontFaceCode,
  {
    standardFont: StandardFonts
    baseFont: string
    family: StandardFontFamily
    cssFamily: string
    bold: boolean
    italic: boolean
  }
> = {
  H: {
    standardFont: StandardFonts.Helvetica,
    baseFont: 'Helvetica',
    family: 'helvetica',
    cssFamily: '"Helvetica Neue", Helvetica, Arial, sans-serif',
    bold: false,
    italic: false,
  },
  HB: {
    standardFont: StandardFonts.HelveticaBold,
    baseFont: 'Helvetica-Bold',
    family: 'helvetica',
    cssFamily: '"Helvetica Neue", Helvetica, Arial, sans-serif',
    bold: true,
    italic: false,
  },
  HO: {
    standardFont: StandardFonts.HelveticaOblique,
    baseFont: 'Helvetica-Oblique',
    family: 'helvetica',
    cssFamily: '"Helvetica Neue", Helvetica, Arial, sans-serif',
    bold: false,
    italic: true,
  },
  HBO: {
    standardFont: StandardFonts.HelveticaBoldOblique,
    baseFont: 'Helvetica-BoldOblique',
    family: 'helvetica',
    cssFamily: '"Helvetica Neue", Helvetica, Arial, sans-serif',
    bold: true,
    italic: true,
  },
  T: {
    standardFont: StandardFonts.TimesRoman,
    baseFont: 'Times-Roman',
    family: 'times',
    cssFamily: '"Times New Roman", Times, Georgia, serif',
    bold: false,
    italic: false,
  },
  TB: {
    standardFont: StandardFonts.TimesRomanBold,
    baseFont: 'Times-Bold',
    family: 'times',
    cssFamily: '"Times New Roman", Times, Georgia, serif',
    bold: true,
    italic: false,
  },
  TI: {
    standardFont: StandardFonts.TimesRomanItalic,
    baseFont: 'Times-Italic',
    family: 'times',
    cssFamily: '"Times New Roman", Times, Georgia, serif',
    bold: false,
    italic: true,
  },
  TBI: {
    standardFont: StandardFonts.TimesRomanBoldItalic,
    baseFont: 'Times-BoldItalic',
    family: 'times',
    cssFamily: '"Times New Roman", Times, Georgia, serif',
    bold: true,
    italic: true,
  },
  C: {
    standardFont: StandardFonts.Courier,
    baseFont: 'Courier',
    family: 'courier',
    cssFamily: '"Courier New", Courier, monospace',
    bold: false,
    italic: false,
  },
  CB: {
    standardFont: StandardFonts.CourierBold,
    baseFont: 'Courier-Bold',
    family: 'courier',
    cssFamily: '"Courier New", Courier, monospace',
    bold: true,
    italic: false,
  },
  CO: {
    standardFont: StandardFonts.CourierOblique,
    baseFont: 'Courier-Oblique',
    family: 'courier',
    cssFamily: '"Courier New", Courier, monospace',
    bold: false,
    italic: true,
  },
  CBO: {
    standardFont: StandardFonts.CourierBoldOblique,
    baseFont: 'Courier-BoldOblique',
    family: 'courier',
    cssFamily: '"Courier New", Courier, monospace',
    bold: true,
    italic: true,
  },
}

const VALID_FONT_CODES = new Set<string>(Object.keys(FONT_FACE_META))
const embedderCache = new Map<FontFaceCode, StandardFontEmbedder>()

/** Map family + style booleans deterministically to one of the 12 StandardFonts codes. */
export function fontFaceCode(
  family: StandardFontFamily,
  bold: boolean,
  italic: boolean,
): FontFaceCode {
  if (family === 'times') {
    if (bold && italic) return 'TBI'
    if (bold) return 'TB'
    if (italic) return 'TI'
    return 'T'
  }
  const suffix = `${bold ? 'B' : ''}${italic ? 'O' : ''}`
  const prefix = family === 'courier' ? 'C' : 'H'
  return `${prefix}${suffix}` as FontFaceCode
}

/** Lazily load and cache the synchronous pdf-lib StandardFontEmbedder for metrics & encoding. */
export function getFontEmbedder(face: FontFaceCode): StandardFontEmbedder {
  let cached = embedderCache.get(face)
  if (!cached) {
    cached = StandardFontEmbedder.for(
      FONT_FACE_META[face].standardFont as unknown as Parameters<typeof StandardFontEmbedder.for>[0],
    )
    embedderCache.set(face, cached)
  }
  return cached
}

export function fontResourcePrefix(sceneId: string): string {
  return `xxIT_F_${sceneId.slice(0, 6)}_`
}

export function fontResourceName(face: FontFaceCode, sceneId?: string): string {
  const prefix = sceneId ? fontResourcePrefix(sceneId) : 'xxIT_F_GEN_'
  return `${prefix}${face}`
}

export function matchesFontPrefix(keyText: string, fontPrefix?: string): boolean {
  if (!fontPrefix || !keyText.startsWith(fontPrefix)) return false
  return VALID_FONT_CODES.has(keyText.slice(fontPrefix.length))
}

/** Normalize line endings and tabs into WinAnsi-compatible editor text. */
export function normalizeTextContent(raw: string): string {
  return raw.replace(/\r\n|\r/g, '\n').replaceAll('\t', '  ')
}

export type UnsupportedTextChar = {
  char: string
  line: number
  codePoint: number
}

/** Identify characters unsupported by Adobe WinAnsi encoding without silently dropping glyphs. */
export function findUnsupportedTextChars(
  text: string,
  family: StandardFontFamily = 'helvetica',
  bold = false,
  italic = false,
): UnsupportedTextChar[] {
  const embedder = getFontEmbedder(fontFaceCode(family, bold, italic))
  const unsupported: UnsupportedTextChar[] = []
  const lines = text.split(/\r\n|\r|\n/)
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    for (const char of lines[lineIdx]) {
      const cp = char.codePointAt(0)
      if (cp === undefined) continue
      if (cp < 0x20 || !embedder.encoding.canEncodeUnicodeCodePoint(cp)) {
        unsupported.push({ char, line: lineIdx + 1, codePoint: cp })
      }
    }
  }
  return unsupported
}

export type LaidOutTextLine = {
  text: string
  /** Local x coordinate relative to box center (-width/2..+width/2), aligned for left/center/right. */
  x: number
  /** Local y baseline coordinate relative to box center (-height/2..+height/2), +y down. */
  yBaseline: number
  width: number
  hexEncoded: string
}

export type TextLayoutResult = {
  face: FontFaceCode
  lines: LaidOutTextLine[]
  ascent: number
  descent: number
  lineStep: number
  underlineOffset: number
  underlineThickness: number
  strikeOffset: number
  strikeThickness: number
  requiredHeight: number
  overflows: boolean
  firstErrorLine: number | null
}

function wrapSingleParagraph(
  paragraph: string,
  maxWidth: number,
  embedder: StandardFontEmbedder,
  fontSize: number,
): string[] {
  if (paragraph.length === 0) return ['']
  const tokens = paragraph.match(/\S+|\s+/g) ?? [paragraph]
  const lines: string[] = []
  let current = ''

  const pushChunkedWord = (word: string) => {
    let chunk = ''
    for (const ch of word) {
      const candidate = chunk + ch
      if (chunk.length > 0 && embedder.widthOfTextAtSize(candidate, fontSize) > maxWidth) {
        lines.push(chunk)
        chunk = ch
      } else {
        chunk = candidate
      }
    }
    current = chunk
  }

  for (const token of tokens) {
    if (current.length === 0 && /^\s+$/.test(token)) {
      // Preserve explicit leading spaces on non-wrapped paragraph starts up to maxWidth; drop overflow spaces.
      if (embedder.widthOfTextAtSize(token, fontSize) <= maxWidth) current = token
      continue
    }
    const candidate = current + token
    if (embedder.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate
      continue
    }
    if (/^\s+$/.test(token)) {
      // Break cleanly at whitespace rather than carrying trailing spaces onto next line.
      lines.push(current)
      current = ''
      continue
    }
    if (current.length > 0) {
      lines.push(current.replace(/\s+$/, ''))
      current = ''
    }
    if (embedder.widthOfTextAtSize(token, fontSize) <= maxWidth) {
      current = token
    } else {
      pushChunkedWord(token)
    }
  }
  lines.push(current.replace(/\s+$/, ''))
  return lines
}

/**
 * Compute deterministic word-wrapped line positions and decoration geometry using Adobe AFM metrics
 * so browser SVG preview and native PDF BT/ET export agree cleanly.
 */
export function layoutTextBox(input: {
  text: string
  fontFamily: StandardFontFamily
  fontSize: number
  bold: boolean
  italic: boolean
  align: TextAlign
  lineHeight: number
  width: number
  height: number
}): TextLayoutResult {
  const face = fontFaceCode(input.fontFamily, input.bold, input.italic)
  const embedder = getFontEmbedder(face)
  const innerW = Math.max(1, input.width - TEXT_BOX_PAD * 2)
  const ascenderUnits = typeof embedder.font.Ascender === 'number' ? embedder.font.Ascender : 718
  const descenderUnits = typeof embedder.font.Descender === 'number' ? embedder.font.Descender : -207
  const xHeightUnits =
    typeof embedder.font.XHeight === 'number' ? embedder.font.XHeight : ascenderUnits * 0.65
  const underlinePosUnits = embedder.font.UnderlinePosition ?? -100
  const underlineThickUnits = embedder.font.UnderlineThickness ?? 50

  const ascent = (ascenderUnits / 1000) * input.fontSize
  const descent = (Math.abs(descenderUnits) / 1000) * input.fontSize
  const lineStep = input.fontSize * input.lineHeight
  const underlineOffset = (-underlinePosUnits / 1000) * input.fontSize
  const underlineThickness = Math.max(0.5, (underlineThickUnits / 1000) * input.fontSize)
  const strikeOffset = -((xHeightUnits * 0.55) / 1000) * input.fontSize
  const strikeThickness = underlineThickness

  const paragraphs = normalizeTextContent(input.text).split('\n')
  const wrappedLines: string[] = []
  for (const para of paragraphs) {
    wrappedLines.push(...wrapSingleParagraph(para, innerW, embedder, input.fontSize))
  }
  if (wrappedLines.length === 0) wrappedLines.push('')

  const leftEdge = -input.width / 2 + TEXT_BOX_PAD
  const topEdge = -input.height / 2 + TEXT_BOX_PAD
  const lines: LaidOutTextLine[] = []
  let firstErrorLine: number | null = null

  for (let idx = 0; idx < wrappedLines.length; idx++) {
    const lineText = wrappedLines[idx]
    let lineW = 0
    let hexEncoded = '<>'
    try {
      lineW = lineText.length ? embedder.widthOfTextAtSize(lineText, input.fontSize) : 0
      hexEncoded = lineText.length ? embedder.encodeText(lineText).toString() : '<>'
    } catch {
      if (firstErrorLine === null) firstErrorLine = idx + 1
    }
    let x = leftEdge
    if (input.align === 'center') x = leftEdge + (innerW - lineW) / 2
    else if (input.align === 'right') x = leftEdge + (innerW - lineW)
    const yBaseline = topEdge + ascent + idx * lineStep
    lines.push({ text: lineText, x, yBaseline, width: lineW, hexEncoded })
  }

  const contentHeight =
    ascent + descent + Math.max(0, lines.length - 1) * lineStep
  const requiredHeight = Math.ceil((TEXT_BOX_PAD * 2 + contentHeight) * 100) / 100
  // PDF Tj advances glyphs without AFM pair kerning. Also check the actual
  // advance, since a single glyph may be wider than even a wrapped line.
  const tooWide = lines.some(line => {
    let advance = 0
    for (const ch of line.text) advance += embedder.widthOfTextAtSize(ch, input.fontSize)
    return line.width > innerW + 1e-3 || line.x + advance > input.width / 2 + 1e-3
  })
  const overflows = tooWide || requiredHeight > input.height + 1e-3

  return {
    face,
    lines,
    ascent,
    descent,
    lineStep,
    underlineOffset,
    underlineThickness,
    strikeOffset,
    strikeThickness,
    requiredHeight,
    overflows,
    firstErrorLine,
  }
}

/** Return minimum sensible text box height for at least 1 wrapped line + padding. */
export function minTextBoxHeight(fontSize: number, lineHeight: number): number {
  return Math.max(18, Math.ceil((TEXT_BOX_PAD * 2 + fontSize * lineHeight) * 100) / 100)
}
