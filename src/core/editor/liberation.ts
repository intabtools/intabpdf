import { digest } from './digest'

// Unmodified, license-verified static TrueType faces pinned by SHA-256.
// Original Liberation Sans 2.1.5 pins are part of the v4 file format; expanded
// families (v9) are lazy-loaded per family and verified with the same checks.
const pins = {
  // Liberation Sans 2.1.5 (SIL OFL 1.1)
  L: 'bade59d822652f76e6941aa87b40a87c13d1cc70db98ededb5011127efafd1d3',
  LB: '1b5f2da6f4cadce4c05b9ecebe3a6fcd374eb95ae443605e799f4c3287978939',
  LI: '93ff5260834141b6f9d8f2b846d427f3a5dc492dbdce8ebdad406e38a38f34bb',
  LBI: '352e9dc2be89f210dbd3c0fd5dfaf97135de70e0beb5f22378601861462493a7',
  // Liberation Serif (SIL OFL 1.1)
  LS: '9caef765d2e891c10dd73658894f01e660fe0c1c83e0bda7d6edf561d8f623d4',
  LSB: '443a4dbd694b6e4689925947b456e0532e10b19c90fa32eb39ea6c2cd9db9ebd',
  LSI: 'de18fe26337e03241952dca46398d5b66f3c5738d080bfd284f66e67b926f597',
  LSBI: '4b2635d2ec4d992373dcae577c742a98ecfd841ffc1b8a103b5f10db163dbc7a',
  // Liberation Mono (SIL OFL 1.1)
  LM: '5883330d94debd992952cd8f0571b225f478c2d797d3f36c7521b0a5c9bde0f2',
  LMB: 'ddce09ee3483b2d5faf61f0baba8592e76e0ac6dd4ab36683e5334c288bf5eef',
  LMI: '016743fc425a1b61eb349c72c02f3da6a1349d1da7a5d9aded27321397eed955',
  LMBI: '2ec6f3e5bd9b24c7fb04c229a1ee64f600e4072c03a041c96c2d62974c2ede2c',
  // Caladea (SIL OFL 1.1)
  CA: 'f1e899278b7b4491aba5b6a8253c4b04c050cc59b21865be5c37559a775153cd',
  CAB: 'ae3cb2dcbc925809dd29d2a44e9802211cab66be541bacbfc9c08c74b27c3742',
  CAI: '4359a8e24f748b6447b1ff6d7a174febe70961d29f8bb8634b56dacd740a3deb',
  CABI: 'ccabaa7b7e2fdf253d2b1a5fa699dd8a3df8d835a9eb285ad82631a677eb76c0',
  // Carlito (SIL OFL 1.1)
  CL: 'f6418f708baede9789daef5d458c0f53d2a888af9820e8062934e504fedc6595',
  CLB: 'bb5d20f79b82599ec72983597437373a80f2d2085fa91fc144fd74e876a594db',
  CLI: '0b019225e58d702bfedcbd35c21696769f8ee115cb6343f84c2f240312450d1c',
  CLBI: 'b32928186c119599e03ca6a1ffc680fdcb7fac95772f4b95d989cf6cd3861517',
  // Noto Sans (SIL OFL 1.1)
  NS: '89c3c497f618fdaa0b2d1e98fef93582f28c71debd2c4a8cdf41f190ced2909d',
  NSB: 'e83493c945848ecd4a9ad0f6d19164541a0d3e23a9c952304a00a46e00272ac5',
  NSI: '5d7618dda819443fd07301c84adcee9fe8960c873ea5e5e1f0f59db384b78082',
  NSBI: '4315b26e5afb62f70f5ffe0edaa3363e57765ff2af2beda12b6fef197e3e5f5a',
  // Noto Serif (SIL OFL 1.1)
  NR: '9d7583b7dc9e812afd32a14280c5cac3160012efe50c8d08938f4fea266ff67f',
  NRB: '0af0ff2be8f84910fb21ec5fe1b6b7395e3073250502a334baf6ca2f860c88fe',
  NRI: 'bc25600aa27cd409e1e5b3d86340df3a329bb860fcfbe57a03a95070b229e1b0',
  NRBI: '78a6d685e5690b7dcda0f336b689193afc03b6bab5cf18fc1a9ecc3aa0600059',
  // DejaVu Sans (Bitstream Vera / Arev permissive license)
  DV: '57f73e11f51999432bf7ab22ce55b6f945d5eca1bf824404cfa9ec2e3718c84e',
  DVB: 'a4c5bc453ca281d90ea079e596da7ae0dfeb5777497c29ec254e76d97ff6f890',
  DVI: 'e2f09289f4276309a36b9a93e5a0ac64957ef3eb7158151b243d41f667151ee4',
  DVBI: 'c35383d5e56add5cc9cdc9f4e4a899f9e540f7c7e49f1901074c2d03af194eff',
}

export type LiberationFace = keyof typeof pins
export type Metrics = ReturnType<typeof trueTypeMetrics>
const cache = new Map<LiberationFace, Metrics>()

export const FACE_FAMILY: Record<LiberationFace, string> = {
  L: 'liberation', LB: 'liberation', LI: 'liberation', LBI: 'liberation',
  LS: 'liberation-serif', LSB: 'liberation-serif', LSI: 'liberation-serif', LSBI: 'liberation-serif',
  LM: 'liberation-mono', LMB: 'liberation-mono', LMI: 'liberation-mono', LMBI: 'liberation-mono',
  CA: 'caladea', CAB: 'caladea', CAI: 'caladea', CABI: 'caladea',
  CL: 'carlito', CLB: 'carlito', CLI: 'carlito', CLBI: 'carlito',
  NS: 'noto-sans', NSB: 'noto-sans', NSI: 'noto-sans', NSBI: 'noto-sans',
  NR: 'noto-serif', NRB: 'noto-serif', NRI: 'noto-serif', NRBI: 'noto-serif',
  DV: 'dejavu-sans', DVB: 'dejavu-sans', DVI: 'dejavu-sans', DVBI: 'dejavu-sans',
}

export function isLiberation(face: string): face is LiberationFace {
  return Object.hasOwn(pins, face)
}

export function hasLoadedMetrics(face: LiberationFace): boolean {
  return cache.has(face)
}

export async function verifyFace(face: LiberationFace, bytes: Uint8Array) {
  // Always authenticate incoming streams, even with a warm metrics cache.
  if ((await digest(bytes)) !== pins[face]) {
    throw Error(FACE_FAMILY[face] === 'liberation' ? 'Invalid Liberation Sans font data.' : 'Invalid embedded font data.')
  }
  if (!cache.has(face)) cache.set(face, trueTypeMetrics(bytes))
  return liberationMetrics(face)
}

export function liberationMetrics(face: LiberationFace) {
  const metrics = cache.get(face)
  if (!metrics) throw Error('Embedded font is unavailable.')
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
