# PDF Editor SEO & Future Indexing Strategy (2026-12-24)

> [!IMPORTANT]
> **Production Feature Gate Preserved:** In `src/App.tsx`, `EditorPage` is gated behind `import.meta.env.DEV` (`const EditorPage = import.meta.env.DEV ? lazy(() => import('./editor/EditorPage')) : null`). `/editor` is **not** shipped, **not** in `publicPages()`, **not** in `sitemap.xml`, and returns HTTP 404 on production web builds. **Do NOT expose, promote, or index `/editor` until the owner explicitly approves its production release.**

## 1. Source-Grounded Editor Capability Audit **[Verified in Code]**

Inspected `src/editor/EditorPage.tsx`, `src/editor/EditorInspector.tsx`, `src/core/editor/limits.ts`, and `src/core/editor/symbols.ts`.

### Actually Supported Capabilities
- **Local-only, zero-upload editing** — Runs completely on-device; works offline in desktop/Android apps; zero accounts, zero watermarks.
- **Document limits** (`src/core/editor/limits.ts`):
  - Source PDF size limit: **`16 MiB`** (`inputLimit`)
  - Page limit: **`50 pages`** (`pageLimit`)
  - Editable scene budget: **`512 KiB`** (`MAX_SCENE_BYTES`)
  - Reserves serialization overhead (`outputLimit = inputLimit + 2 * MAX_SCENE_BYTES`)
- **Overlay objects & annotation tools:**
  - **Text boxes:** 4 font families (`Liberation Sans` [Latin, Greek, Cyrillic — precomposed accents], `Helvetica`, `Times`, `Courier`), font size, bold, italic, underline, strikethrough, left/center/right alignment, character spacing, line height, color & opacity, unsupported-character warning/cleanup, fit-height helper.
  - **Vector shapes:** Rectangle, Ellipse, Line, Arrow (optional start/end arrowheads), fill/outline color & opacity, stroke width.
  - **9 built-in vector symbols** (`src/core/editor/symbols.ts`): Check mark, Cross, Double check, Plus, Minus, Warning, Information, Star, Question mark.
  - **Freehand drawing:** Configurable stroke color, width, and opacity.
  - **Images & Signatures:** Import, replace, aspect-ratio lock, and **reversible image cropping** (preserving cropped plain export).
- **Canvas & workflow:** Select, multi-select, move, resize, rotate, group/ungroup, align, distribute, layer reordering, copy/paste/duplicate/delete, snapping, undo/redo, keyboard shortcuts, Viewer → Editor handoff, direct printing (respects print permissions), and editable re-open save (restores editable objects when reopened in InTabPDF) alongside plain export.

### NOT Supported — Never Claim in SEO Copy
- **Editing or deleting existing baked-in PDF text paragraphs** (it adds overlay objects on top of pages — be explicitly transparent so visitors looking for Acrobat-style text reflow are not misled!).
- **Permanent redaction** (drawing a black rectangle over text is **NOT** redaction — underlying text remains extractable!).
- **Interactive PDF forms (AcroForms / XFA creation or filling).**
- **OCR / searchable text generation.**
- **Cryptographic digital signatures (DSC / Aadhaar eSign).**
- **Editing PDFs larger than `16 MiB` or longer than `50 pages`.**

## 2. PDF Editor Competitor Matrix **[Verified 2026-12-24]**

| Competitor | Processing Model | Free Limit / Watermark | Existing-Text Editing? | InTabPDF Editor Differentiation |
| --- | --- | --- | --- | --- |
| **Adobe Acrobat Online / Pro** | Cloud / Paid Desktop | Free Reader cannot edit; Pro subscription required | Yes (paid) | Free, zero account, zero upload, MIT open-source |
| **Sejda** (`sejda.com`) | Cloud web / Paid desktop | ~3 tasks/hr; watermark/paywall on pro limits | Yes | No hourly cap, zero upload, free |
| **PDFescape** (`pdfescape.com`) | Cloud web | ~10 MB / 100 pages free; no watermark on basic | Limited (overlay/form-focused) | Zero upload, modern mobile/desktop UI, no ads |
| **DocHub** (`dochub.com`) | Cloud web | Daily document caps; upsells | Overlay/form-focused | Zero upload, no account, no tracking |
| **PDF24 Edit PDF** (`pdf24.org`) | Cloud web / Windows Creator | Free, ad-supported | Overlay-oriented on web | Zero upload on web, zero ads, cross-platform Linux/Android |
| **PDFgear** (`pdfgear.com`) | Local desktop/mobile / hybrid web | Free, no watermarks | Yes | Open-source MIT, browser-instant without install |
| **SimplePDF** (`simplepdf.com`) | Browser-local | Free, no watermark | Form/overlay focused | Rich object manipulation (layers, align, distribute, crop, symbols) + native apps |
| **CrabPDF** (`crabpdf.com`) | Browser-local | Free, no watermark | Text editing focus | Open-source MIT + native Windows/Linux/Android apps + integrated 13-tool suite |
| **PDF Notepad** (`pdfnotepad.com`) | Browser-local | Free, no watermark | Annotation/overlay | Full desktop/Android packaging + Viewer integration |

## 3. Editor Keyword & Intent Cluster *(Future — Gated Behind Release)*

*(All search volumes explicitly marked **`Unavailable`**.)*

| Keyword / Query Pattern | Intent | Truthful Fit | Target URL (Post-Release) |
| --- | --- | --- | --- |
| `free pdf editor no upload` / `edit pdf offline free` | Transactional / Privacy | **Strong match** (core differentiator) | `/editor` |
| `add text to pdf online free no watermark` | Transactional | **Strong match** | `/editor` |
| `draw on pdf free browser` / `annotate pdf without account` | Transactional | **Strong match** | `/editor` |
| `insert image into pdf free` / `add signature image to pdf` | Transactional | **Strong match** (reversible crop is a bonus!) | `/editor` |
| `edit pdf on android offline free no ads` | Transactional / App | **Strong match** (once Android release includes Editor) | `/editor` + `/download` |
| `edit pdf open source linux` | Commercial / Platform | **Strong match** | `/editor` + `/download` |
| `edit existing text in pdf free` | Transactional | **Mismatch — clarify honestly** (overlay only; do not promise paragraph reflow) | Honest FAQ note on `/editor` |
| `redact pdf permanently free` | Transactional | **Unsupported — DO NOT target** | Never target until real redaction ships |

## 4. Pre-Launch Indexing Checklist (Execute ONLY After Explicit Approval)

When the owner decides to ship the PDF Editor in production web builds:

1. **Remove/adjust feature gate deliberately** in `src/App.tsx` (separate approved release task, not part of SEO copy edits). Verify Editor JS chunk is present in production `dist/assets/`.
2. **Add `/editor` to `publicPages()`** in `src/web/pages.ts`:
   - Unique title example: `Free PDF Editor Without Uploading – Add Text, Shapes & Images | InTabPDF`
   - Honest description disclosing overlay editing, zero uploads, no watermark, `16 MiB` / `50 page` limits.
   - Single `<h1>`, `BreadcrumbList`, `WebPage`, and update `WebApplication.featureList` on `/`.
3. **Prerender rich empty-state entry (not an empty workspace canvas):** Keep the DropZone above the fold and render a concise, JS-disabled-readable guide below it (3 steps, honest overlay vs. existing-text clarification, `16 MiB` / `50 page` limits, warning that black shapes are not redaction, and links to `Sign`, `Compress`, `Merge`, `Rotate`).
4. **Update `scripts/test-csp-runtime.mjs` & `e2e/`:** Verify `/editor` returns HTTP 200, passes strict CSP, hydrates cleanly, has zero console errors, passes Core Web Vitals checks (keep heavy Editor code lazy-loaded so `/` stays fast!), and verify `sitemap.xml` includes `/editor`.
5. **Update internal links & `/about` / `/download`:** Add contextual links from `HomePage`, `Sign`, and `Images to PDF` only after production `/editor` is live and verified.
6. **Avoid `404`/soft-404 flips:** Keep `/editor` returning real 404 until the exact release deploy that enables it; never list `/editor` in `sitemap.xml` before it returns 200.

## 5. Post-Release Metadata, Structured Data & Internal-Link Spec *(Template — Do NOT Apply Yet)*

- **Canonical URL:** `<origin>/editor` (extensionless, HTTPS, matching `publicPages()` pattern).
- **`<title>`:** `Free PDF Editor Without Uploading – Add Text, Shapes & Images | InTabPDF`
- **`<meta name="description">`:** `Add text boxes, shapes, arrows, drawings, signatures, and cropped images to a PDF locally in your browser. Zero uploads, no watermark, up to 16 MiB and 50 pages. Overlay editing only.`
- **JSON-LD additions on `/editor`:** `WebPage` (`publisher` → `@id` Organization) + `BreadcrumbList` (`All tools` → `PDF Editor`).
- **JSON-LD update on `/`:** Append `"PDF Editor"` to `WebApplication.featureList` **and** update `src/core/seo-audit.test.ts` (lines 61 and 72 intentionally block `/editor` and `editor` today until release).
- **Crawlable internal links (post-release only):** `HomePage` card, `WebShell` nav/footer (optional), `/tool/sign` ("Need text, shapes, or cropped images too?"), `/tool/images-to-pdf`, `/download`, and `/about`.
- **Sitemap entry:** Automatic once `/editor` enters `publicPages()` in `src/web/pages.ts`.
