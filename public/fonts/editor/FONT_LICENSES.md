# Bundled Editor Font Licenses & Inventory

All fonts bundled under `public/fonts/editor/` are static TrueType (`.ttf`) faces with `OS/2 fsType = 0` (installable/unrestricted embedding), verified by SHA-256 pins in `src/core/editor/liberation.ts`, and stored once as shared local `.ttf` files fetched lazily by both the main thread and the PDF Web Worker via `src/core/editor/bundledFonts.ts`. No remote fonts or Google Fonts CDN requests are used.

| Family | Faces | License | Source | Raw Size | Flate Size |
| --- | --- | --- | --- | ---: | ---: |
| Liberation Sans | Regular, Bold, Italic, BoldItalic | SIL OFL 1.1 (`OFL.txt`) | Liberation Fonts 2.1.5 | 1,650,416 B | 854,614 B |
| Liberation Serif | Regular, Bold, Italic, BoldItalic | SIL OFL 1.1 (`OFL.txt`) | Liberation Fonts | 1,516,540 B | 834,921 B |
| Liberation Mono | Regular, Bold, Italic, BoldItalic | SIL OFL 1.1 (`OFL.txt`) | Liberation Fonts | 1,193,484 B | 684,609 B |
| Caladea | Regular, Bold, Italic, BoldItalic | SIL OFL 1.1 (`OFL.txt`) | Huerta Tipográfica / Crosextra | 333,228 B | 167,006 B |
| Carlito | Regular, Bold, Italic, BoldItalic | SIL OFL 1.1 (`OFL.txt`) | tyPoland Łukasz Dziedzic / Crosextra | 2,734,244 B | 1,152,151 B |
| Noto Sans | Regular, Bold, Italic, BoldItalic | SIL OFL 1.1 (`OFL.txt`) | Google Noto | 2,092,724 B | 1,048,246 B |
| Noto Serif | Regular, Bold, Italic, BoldItalic | SIL OFL 1.1 (`OFL.txt`) | Google Noto | 2,494,968 B | 1,196,138 B |
| DejaVu Sans | Regular, Bold, Oblique, BoldOblique | Bitstream Vera / Arev (`DEJAVU_LICENSE.txt`) | DejaVu Fonts | 2,751,888 B | 1,393,557 B |

## Deferred Families (Not Yet Bundled)

- **Inter** and **JetBrains Mono**: Not installed locally on the build host. Deferred until owner approves adding verified upstream SIL OFL 1.1 static TTF assets (no remote fetching during builds).
- **Indic / complex-script fonts** (Devanagari, Odia, Bengali, Tamil, Telugu, Arabic): Deferred until a HarfBuzz/WASM shaping engine is approved; `pdf-lib` alone cannot shape conjuncts or matras.
