import { digest } from './digest'

// Unmodified Liberation Sans 2.1.5. These pins are part of the v4 file format.
const pins = {
  L: 'bade59d822652f76e6941aa87b40a87c13d1cc70db98ededb5011127efafd1d3',
  LB: '1b5f2da6f4cadce4c05b9ecebe3a6fcd374eb95ae443605e799f4c3287978939',
  LI: '93ff5260834141b6f9d8f2b846d427f3a5dc492dbdce8ebdad406e38a38f34bb',
  LBI: '352e9dc2be89f210dbd3c0fd5dfaf97135de70e0beb5f22378601861462493a7',
}

export type LiberationFace = keyof typeof pins
export type Metrics = ReturnType<typeof trueTypeMetrics>
const cache = new Map<LiberationFace, Metrics>()

export function isLiberation(face: string): face is LiberationFace {
  return Object.hasOwn(pins, face)
}

export async function verifyFace(face: LiberationFace, bytes: Uint8Array) {
  // Always authenticate incoming streams, even with a warm metrics cache.
  if ((await digest(bytes)) !== pins[face]) throw Error('Invalid Liberation Sans font data.')
  if (!cache.has(face)) cache.set(face, trueTypeMetrics(bytes))
  return liberationMetrics(face)
}

export function liberationMetrics(face: LiberationFace) {
  const metrics = cache.get(face)
  if (!metrics) throw Error('Liberation Sans is unavailable.')
  return metrics
}

// Only call on a byte-for-byte match to a reviewed, static TrueType face.
// Do not parse arbitrary user-supplied SFNT or CFF data.
function trueTypeMetrics(bytes: Uint8Array) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const u16 = (offset: number) => data.getUint16(offset)
  const i16 = (offset: number) => data.getInt16(offset)
  const u32 = (offset: number) => data.getUint32(offset)
  const tables = new Map<string, number>()
  if (u32(0) !== 65536 || u16(4) > 128) throw Error('Unsupported font container.')
  for (let i = 0; i < u16(4); i++) {
    const at = 12 + i * 16
    tables.set(String.fromCharCode(...bytes.subarray(at, at + 4)), u32(at + 8))
  }
  function table(key: string) {
    const offset = tables.get(key)
    if (!offset) throw Error('Unsupported font tables.')
    return offset
  }
  const head = table('head'),
    os = table('OS/2'),
    hhea = table('hhea'),
    hmtx = table('hmtx'),
    cmap = table('cmap')
  if (u16(os + 8) !== 0) throw Error('Font embedding is restricted.')
  const units = u16(head + 18)
  const scale = (n: number) => Math.round((n * 1000) / units)
  let map = 0
  for (let i = 0; i < u16(cmap + 2); i++) {
    const at = cmap + 4 + 8 * i
    const sub = cmap + u32(at + 4)
    if (u16(at) === 3 && u16(at + 2) === 1 && u16(sub) === 4) map = sub
  }
  if (!map) throw Error('Unsupported character map.')
  const segments = u16(map + 6) / 2
  const end = map + 14,
    start = end + 2 * segments + 2,
    delta = start + 2 * segments,
    range = delta + 2 * segments
  const glyphs = new Map<number, { gid: number; width: number }>()
  for (let i = 0; i < segments * 2; i += 2) {
    for (let cp = u16(start + i); cp <= u16(end + i); cp++) {
      // Single BMP glyphs with no joining, bidi, shaping or combining.
      if (
        !/^[\u0020-\u007e\u00a1-\u00ac\u00ae-\u024f\u0370-\u03ff\u0400-\u0481\u048a-\u052f\u2010-\u2022\u2026\u20ac]$/.test(
          String.fromCharCode(cp),
        )
      )
        continue
      const off = u16(range + i)
      let gid = off ? u16(range + i + off + 2 * (cp - u16(start + i))) : cp
      if (off && !gid) continue
      gid = (gid + i16(delta + i)) & 65535
      if (!gid) continue
      const width = scale(u16(hmtx + 4 * Math.min(gid, u16(hhea + 34) - 1)))
      if (width > 0) glyphs.set(cp, { gid, width })
    }
  }
  function glyph(cp: number) {
    const g = glyphs.get(cp)
    if (!g) throw Error('This font does not support the requested text.')
    return g
  }
  const font = {
    Ascender: scale(i16(hhea + 4)),
    Descender: scale(i16(hhea + 6)),
    XHeight: scale(i16(os + 86)),
    UnderlinePosition: scale(i16(table('post') + 8)),
    UnderlineThickness: scale(i16(table('post') + 10)),
  }
  return {
    font,
    glyphs,
    capHeight: scale(i16(os + 88)),
    bbox: [36, 38, 40, 42].map((i) => scale(i16(head + i))),
    encoding: { canEncodeUnicodeCodePoint: (cp: number) => glyphs.has(cp) },
    widthOfTextAtSize(text: string, size: number) {
      let width = 0
      for (const ch of text) width += glyph(ch.codePointAt(0)!).width
      return (width * size) / 1000
    },
    encodeText(text: string) {
      return (
        '<' +
        Array.from(text, (ch) => glyph(ch.codePointAt(0)!).gid.toString(16).padStart(4, '0')).join('') +
        '>'
      )
    },
  }
}
