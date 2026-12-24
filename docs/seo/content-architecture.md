# Complete Proposed Public Information Architecture (2026-12-24)

Every proposed URL must satisfy **one distinct user intent**, provide **substantive unique value** readable with JavaScript disabled, avoid keyword cannibalization, and keep long-term maintenance realistic for a solo human maintainer.

## 1. Existing Live Routes (Keep Stable — 15 Pages)

| Canonical URL | Purpose & Intent | Cluster | Unique Value | Internal Links (Out) | Status / Maintenance |
| --- | --- | --- | --- | --- | --- |
| `/` | Brand home & tool catalog discovery | Suite / Brand | Fast eager-loaded catalog of all 13 local tools, zero uploads | All 13 tools, `/about`, future `/download`, `/guides/*` | Live (Low) |
| `/about` | Publisher, privacy guarantees, FAQ, platform overview | Brand / Privacy / Trust | Zero-upload explanation, licenses, DevTools check (proposed) | `/`, key tools, GitHub, future `/download` | Live (Low) |
| `/tool/compress` | General PDF compression & custom KB/MB target | Compression | Preserve text vs. image-only, manual DPI/JPEG, multi-file | Split, Merge, Images to PDF, future size guides | Live (Medium) |
| `/tool/merge` | Combine PDFs locally | Organize | Order files, optional bookmarks & page numbers | Reorder, Split, Compress | Live (Low) |
| `/tool/split` | Extract page ranges / 1 file per page | Organize | ZIP export of separate PDFs | Merge, Remove pages, Reorder | Live (Low) |
| `/tool/reorder` | Rearrange or reverse page order | Organize | Thumbnails + button reordering | Rotate, Merge, Split | Live (Low) |
| `/tool/rotate` | Fix sideways/upside-down pages | Organize | Multi-file quarter turns + page selection | Reorder, Remove pages | Live (Low) |
| `/tool/remove-pages` | Manually delete unwanted pages | Organize | Visual selection, non-destructive copy (no auto-blank claim) | Split, Reorder | Live (Low) |
| `/tool/images-to-pdf` | Convert JPG/PNG/WebP to PDF | Create / Convert | Mix formats, rotate/crop edges, A4 or original | Compress, Merge, PDF to images | Live (Low) |
| `/tool/text-to-pdf` | Plain text / TXT to PDF | Create / Convert | Monospace option, margins, font warnings | Merge, Compress | Live (Low) |
| `/tool/pdf-to-images` | Render PDF pages as PNG/JPG | Convert | Page range + resolution, single image or ZIP | Images to PDF, Extract text | Live (Low) |
| `/tool/protect` | Encrypt PDF with password locally | Security | Local AES/RC4 encryption + honest permission caveat | Unlock, Sign, `/about` | Live (Low) |
| `/tool/unlock` | Remove known password locally | Security | Zero-upload bank/e-Aadhaar unlock (known password only) | Protect, Compress | Live (Low) |
| `/tool/sign` | Add visible drawn/typed/image signature | Sign | Draw/type/import + date (not DSC/eSign) | Protect, future `/editor` | Live (Low) |
| `/tool/extract-text` | Export existing text layer as TXT | Convert | Local extraction (no OCR claim) | PDF to images, Text to PDF | Live (Low) |

## 2. Gated Future Route (Do NOT Ship or Index Until Approved)

| Canonical URL | Purpose & Intent | Cluster | Unique Value | Gate / Maintenance |
| --- | --- | --- | --- | --- |
| `/editor` | Free local overlay PDF Editor | Editor | Add text, shapes, 9 symbols, freehand, images (reversible crop), signatures, print, editable re-open save (`16 MiB` / `50` pages) | **Gated (`import.meta.env.DEV`)** — see [editor-seo-strategy.md](editor-seo-strategy.md) (Medium) |

## 3. Compression Target-Size Evaluation (All Sizes Evaluated — No Premature Restriction)

Instead of blindly creating thin clones for every number, each size is evaluated individually for **distinct user need vs. doorway-page risk**:

| Candidate Size | Decision | Reasoning |
| --- | --- | --- |
| **20 KB** | **Cover inside Indian Forms Guide + `/tool/compress` FAQ — NO standalone page** | Rarely realistic for a readable PDF; overwhelmingly confused with JPEG photo/signature limits. A standalone `/compress-pdf-to-20kb` page risks misleading users and hurting trust. |
| **50 KB** | **Evaluate as dedicated guide-backed page (`/compress-pdf-to-50kb`)** | Real strict single-page certificate limit (UPSC/NTA); requires honest grayscale/image-only expectations + reproducible example. Worth a standalone page *only* with distinct real benchmark data. |
| **100 KB** | **Recommended standalone page (`/compress-pdf-to-100kb`)** | Core India form/certificate threshold; distinct guidance (single-page scan vs. multi-page failure modes) + direct `100 KB` target link. |
| **150 KB** | **Consolidate into `/tool/compress` & `/compress-pdf-to-200kb` — NO standalone page** | Overlaps heavily with 100 KB / 200 KB intent; separate page risks cannibalization/doorway pattern. |
| **200 KB** | **Recommended standalone page (`/compress-pdf-to-200kb`)** | Sweet spot for *Preserve text* compression on Indian certificates/admissions; distinct guidance vs. 100 KB. |
| **300 KB** | **Evaluate after CP/P2 data (`/compress-pdf-to-300kb` OR section inside Indian Forms Guide)** | Common UPSC/NTA/PAN ceiling; include as a clear section in the Indian Forms Guide first; promote to standalone page only if Search Console shows strong distinct query demand. |
| **500 KB** | **Evaluate after CP/P2 data (section inside Indian Forms Guide + `/tool/compress` preset)** | Common IBPS/RRB limit; already a built-in `TARGET_PRESETS` button. Avoid premature duplication with `/tool/compress`. |
| **1 MB / 2 MB** | **Keep on `/tool/compress` — NO standalone pages** | Already built-in presets; standard email/multi-page compression covered cleanly by the main tool page. |
| **Scanned PDF compression** | **Section on `/tool/compress` (or future `/guides/reduce-scanned-pdf-size`)** | Distinct technical intent (image-only vs. OCR/text layer, DPI/JPEG/monochrome). Evaluate as a guide once P2 benchmarks exist. |

## 4. Proposed Supporting Content & Hub Pages

| Canonical URL | Purpose & Intent | Cluster | Unique Value | Implementation Req. | Maintenance Burden |
| --- | --- | --- | --- | --- | --- |
| `/guides/compress-pdf-for-indian-forms` | Informational hub for UPSC/SSC/NTA/IBPS/GATE/RRB/PAN/DigiLocker | India Exams / Compression | Official cycle-dated PDF vs. JPG table, non-affiliation disclaimer, privacy checklist, links to tools | Prerendered static guide + link back from `/tool/compress` | **Medium** (re-verify notices annually) |
| `/guides/privacy-local-pdf-processing` *(or expand `/about`)* | Explain local-only processing & DevTools verification | Privacy / Trust | Step-by-step Network-tab zero-upload proof, worker architecture overview, limitations | Low (prefer expanding `/about` first to avoid thin extra URL) | Low |
| `/download` | Platform & offline app landing page | Platform / Offline / FOSS | Windows (NSIS/ZIP), Linux (AppImage/DEB/RPM), Android APK (+ scanner note), MIT license, checksum verification | Prerendered page reading release links (`github.com/intabtools/intabpdf/releases`) | Low–Medium (update per major release) |
| `/alternatives` *(and optional `/compare/ilovepdf-alternative`)* | Honest competitor comparison | Commercial / Switchers | Dated, verified comparison table (upload model, retention, free limits, offline/FOSS) for iLovePDF, Smallpdf, Adobe, PDF24, Sejda | Single high-depth page first to prevent thin duplicate `/compare/*` pages | Medium (re-verify competitor caps annually) |
| `/guides/troubleshooting-pdf-tools` *(or per-tool `toolGuides.ts`)* | Troubleshooting & FAQ hub | Troubleshooting | Why compression increases size, lost text selection after rasterization, known-password unlock, blank OCR text | Start inside each tool's existing `toolGuides.ts`; promote to hub only if content warrants | Low |
| `/hi/compress-pdf` *(P6 pilot only)* | Hinglish/Hindi compression guide | Multilingual India | Authored by human, matches real Hinglish/Devanagari phrasing, `hreflang` (`hi-IN` ↔ `en-IN` ↔ `x-default`) | **Deferred until GSC proves demand** | Medium |

## 5. Anti-Cannibalization & Quality Rules

- **One canonical page per intent cluster.** Do not create `/tool/jpg-to-pdf`, `/tool/pdf-to-jpg`, `/compress-pdf-to-15kb`, or `/compare/smallpdf-vs-ilovepdf` fluff.
- **No orphan pages:** Every new page must link from at least one hub (`/`, `/about`, `/tool/compress`, or footer) and link back to 2–4 relevant tools.
- **Pre-hydration readability:** Every guide must exist in static prerendered HTML (readable with JS disabled) without breaking CSP or `scripts/test-csp-runtime.mjs`.
