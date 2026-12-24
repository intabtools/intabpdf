// Lazy-loaded local static TrueType font assets stored once under public/fonts/editor/.
// Both main thread and ES module Web Worker fetch the exact same SHA-256 pinned .ttf files
// with zero base64 overhead and zero duplicate bundle emission across platforms.
import { FACE_FAMILY, hasLoadedMetrics, verifyFace, type LiberationFace } from './liberation'
import { FONT_FACE_META, type EmbeddedFontFamily } from './textLayout'

const FACE_FILES: Record<LiberationFace, string> = {
  L: 'LiberationSans-Regular.ttf',
  LB: 'LiberationSans-Bold.ttf',
  LI: 'LiberationSans-Italic.ttf',
  LBI: 'LiberationSans-BoldItalic.ttf',
  LS: 'LiberationSerif-Regular.ttf',
  LSB: 'LiberationSerif-Bold.ttf',
  LSI: 'LiberationSerif-Italic.ttf',
  LSBI: 'LiberationSerif-BoldItalic.ttf',
  LM: 'LiberationMono-Regular.ttf',
  LMB: 'LiberationMono-Bold.ttf',
  LMI: 'LiberationMono-Italic.ttf',
  LMBI: 'LiberationMono-BoldItalic.ttf',
  CA: 'Caladea-Regular.ttf',
  CAB: 'Caladea-Bold.ttf',
  CAI: 'Caladea-Italic.ttf',
  CABI: 'Caladea-BoldItalic.ttf',
  CL: 'Carlito-Regular.ttf',
  CLB: 'Carlito-Bold.ttf',
  CLI: 'Carlito-Italic.ttf',
  CLBI: 'Carlito-BoldItalic.ttf',
  NS: 'NotoSans-Regular.ttf',
  NSB: 'NotoSans-Bold.ttf',
  NSI: 'NotoSans-Italic.ttf',
  NSBI: 'NotoSans-BoldItalic.ttf',
  NR: 'NotoSerif-Regular.ttf',
  NRB: 'NotoSerif-Bold.ttf',
  NRI: 'NotoSerif-Italic.ttf',
  NRBI: 'NotoSerif-BoldItalic.ttf',
  DV: 'DejaVuSans.ttf',
  DVB: 'DejaVuSans-Bold.ttf',
  DVI: 'DejaVuSans-Oblique.ttf',
  DVBI: 'DejaVuSans-BoldOblique.ttf',
}

const familyFaces: Record<EmbeddedFontFamily, readonly LiberationFace[]> = {
  liberation: ['L', 'LB', 'LI', 'LBI'],
  'liberation-serif': ['LS', 'LSB', 'LSI', 'LSBI'],
  'liberation-mono': ['LM', 'LMB', 'LMI', 'LMBI'],
  caladea: ['CA', 'CAB', 'CAI', 'CABI'],
  carlito: ['CL', 'CLB', 'CLI', 'CLBI'],
  'noto-sans': ['NS', 'NSB', 'NSI', 'NSBI'],
  'noto-serif': ['NR', 'NRB', 'NRI', 'NRBI'],
  'dejavu-sans': ['DV', 'DVB', 'DVI', 'DVBI'],
}

export const bundledFaces = familyFaces.liberation
const loaded = new Map<LiberationFace, Promise<Uint8Array<ArrayBuffer>>>()
const registeredFamilies = new Map<EmbeddedFontFamily, Promise<void>>()

function fontUrl(file: string): string {
  // In Vite dev server and web builds (BASE_URL === '/'), absolute root path works on all nested routes.
  if (import.meta.env?.DEV || import.meta.env?.BASE_URL === '/') {
    return `/fonts/editor/${file}`
  }
  // Resolve via non-literal URL arguments so Vite/Rolldown does not rewrite public/ assets
  // into an empty asset-glob lookup. Compiled chunks sit in dist/assets/, so ../fonts/editor/
  // works identically on Electron (file://) and Capacitor Android (https://localhost/).
  const rel = '../fonts/editor/' + file
  const base = import.meta.url
  return new URL(rel, base).href
}

export function getFontAssetFile(face: LiberationFace): string {
  return FACE_FILES[face]
}

export function getAllFontAssetFiles(): string[] {
  return Object.values(FACE_FILES)
}

export function loadFace(face: LiberationFace): Promise<Uint8Array<ArrayBuffer>> {
  let pending = loaded.get(face)
  if (!pending) {
    const file = FACE_FILES[face]
    pending = fetch(fontUrl(file))
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Could not load local font ${FACE_FAMILY[face]} (${response.status}).`)
        }
        const raw = await response.arrayBuffer()
        const bytes = new Uint8Array(raw)
        await verifyFace(face, bytes)
        return bytes
      })
      .catch((error) => {
        loaded.delete(face)
        throw error
      })
    loaded.set(face, pending)
  }
  return pending
}

export function isFamilyMetricsReady(family: EmbeddedFontFamily): boolean {
  return familyFaces[family].every(hasLoadedMetrics)
}

/** Lazy-load, SHA-256 verify, and register all 4 faces for a family in document.fonts (when on main thread). */
export function ensureFamilyLoaded(family: EmbeddedFontFamily): Promise<void> {
  let pending = registeredFamilies.get(family)
  if (!pending) {
    pending = Promise.all(
      familyFaces[family].map(async (face) => {
        const bytes = await loadFace(face)
        if (typeof document !== 'undefined' && typeof FontFace !== 'undefined') {
          const { cssFamily, bold, italic } = FONT_FACE_META[face]
          const font = await new FontFace(cssFamily, bytes.buffer, {
            weight: bold ? '700' : '400',
            style: italic ? 'italic' : 'normal',
          }).load()
          document.fonts.add(font)
        }
      }),
    )
      .then(() => undefined)
      .catch((error) => {
        registeredFamilies.delete(family)
        throw error
      })
    registeredFamilies.set(family, pending)
  }
  return pending
}
