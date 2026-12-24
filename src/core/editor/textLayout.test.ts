import { describe, expect, it } from 'vitest'
import { StandardFontEmbedder, StandardFonts } from 'pdf-lib'
import {
  findUnsupportedTextChars,
  fontFaceCode,
  fontResourceName,
  fontResourcePrefix,
  getFontEmbedder,
  layoutTextBox,
  matchesFontPrefix,
  minTextBoxHeight,
  normalizeTextContent,
} from './textLayout'

describe('textLayout (Adobe AFM standard fonts & WinAnsi)', () => {
  it('maps font families and bold/italic flags to distinct PDF standard faces and owned prefixes', () => {
    expect(fontFaceCode('helvetica', false, false)).toBe('H')
    expect(fontFaceCode('helvetica', true, false)).toBe('HB')
    expect(fontFaceCode('helvetica', false, true)).toBe('HO')
    expect(fontFaceCode('helvetica', true, true)).toBe('HBO')

    expect(fontFaceCode('times', false, false)).toBe('T')
    expect(fontFaceCode('times', true, false)).toBe('TB')
    expect(fontFaceCode('times', false, true)).toBe('TI')
    expect(fontFaceCode('times', true, true)).toBe('TBI')

    expect(fontFaceCode('courier', false, false)).toBe('C')
    expect(fontFaceCode('courier', true, true)).toBe('CBO')

    const sid = '0123456789abcdef0123456789abcdef'
    const pfx = fontResourcePrefix(sid)
    const rName = fontResourceName('HBO', sid)
    expect(rName).toBe(`${pfx}HBO`)
    expect(matchesFontPrefix(rName, pfx)).toBe(true)
    expect(matchesFontPrefix(`${pfx}FAKE`, pfx)).toBe(false)
    expect(matchesFontPrefix('F1', pfx)).toBe(false)
  })

  it('matches StandardFontEmbedder exact width measurements and wraps multiline text deterministically', () => {
    const directEmbedder = StandardFontEmbedder.for(
      StandardFonts.HelveticaBold as unknown as Parameters<typeof StandardFontEmbedder.for>[0],
    )
    const cachedEmbedder = getFontEmbedder('HB')
    const sample = 'Hello InTabPDF'
    expect(cachedEmbedder.widthOfTextAtSize(sample, 14)).toBeCloseTo(
      directEmbedder.widthOfTextAtSize(sample, 14),
      4,
    )

    const layout = layoutTextBox({
      text: 'Quick brown fox jumps over the lazy dog',
      fontFamily: 'helvetica',
      fontSize: 12,
      bold: false,
      italic: false,
      align: 'center',
      lineHeight: 1.25,
      width: 110,
      height: 80,
    })

    expect(layout.lines.length).toBeGreaterThanOrEqual(2)
    expect(layout.lineStep).toBeCloseTo(15, 5)
    expect(layout.overflows).toBe(false)
    for (const line of layout.lines) {
      expect(line.x).toBeGreaterThanOrEqual(-55 + 3.9)
      expect(line.x + line.width).toBeLessThanOrEqual(55 - 3.9)
    }

    // Narrow box wraps/breaks oversized unspaced word cleanly and flags vertical overflow
    const cramped = layoutTextBox({
      text: 'Supercalifragilisticexpialidocious\nSecond line\nThird line\nFourth line',
      fontFamily: 'courier',
      fontSize: 14,
      bold: false,
      italic: false,
      align: 'right',
      lineHeight: 1.3,
      width: 80,
      height: minTextBoxHeight(14, 1.3),
    })
    expect(cramped.overflows).toBe(true)
    expect(cramped.requiredHeight).toBeGreaterThan(cramped.lines.length * 14)
  })

  it('detects unsupported non-WinAnsi Unicode characters explicitly and normalizes line endings', () => {
    expect(normalizeTextContent('Line 1\r\nLine\t2\rLine 3')).toBe('Line 1\nLine  2\nLine 3')

    // Common WinAnsi characters succeed
    expect(findUnsupportedTextChars('Café €12.50 — "Quote"')).toEqual([])
    const abLayout = layoutTextBox({
      text: 'AB',
      fontFamily: 'helvetica',
      fontSize: 12,
      bold: false,
      italic: false,
      align: 'left',
      lineHeight: 1.25,
      width: 100,
      height: 40,
    })
    expect(abLayout.lines[0].hexEncoded).toBe('<4142>')

    // Emoji, Cyrillic, and CJK are detected explicitly rather than silently dropped
    const bad = findUnsupportedTextChars('Hello 😀\nПривет\n你好', 'helvetica', false, false)
    expect(bad).toEqual([
      { char: '😀', line: 1, codePoint: 0x1f600 },
      { char: 'П', line: 2, codePoint: 0x041f },
      { char: 'р', line: 2, codePoint: 0x0440 },
      { char: 'и', line: 2, codePoint: 0x0438 },
      { char: 'в', line: 2, codePoint: 0x0432 },
      { char: 'е', line: 2, codePoint: 0x0435 },
      { char: 'т', line: 2, codePoint: 0x0442 },
      { char: '你', line: 3, codePoint: 0x4f60 },
      { char: '好', line: 3, codePoint: 0x597d },
    ])
  })
})

it('uses internal character gaps in tracking, wrapping and alignment', () => {
  const text = { text:'AB', fontFamily:'courier' as const, fontSize:10, lineHeight:1.2,
    width:40,height:48,bold:false,italic:false,align:'right' as const,letterSpacing:3 }
  const layout = layoutTextBox(text)
  expect(layout.lines[0].width).toBeCloseTo(15)
  expect(layout.lines[0].x).toBeCloseTo(1)
  expect(layoutTextBox({...text,width:21}).lines.map(l=>l.text)).toEqual(['A','B'])
  expect(layoutTextBox({...text,width:21,letterSpacing:0}).lines).toHaveLength(1)
})
