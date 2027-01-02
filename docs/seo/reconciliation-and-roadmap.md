# Master Directive Reconciliation, Evidence Audit & Consolidated Roadmap

> [!IMPORTANT]
> **Active baseline** — InTabPDF 2.5.1 shipped at `2903b93`. Section 6 tracks 2.6.0 development on `testing`. Sections 1–4 record the original SEO plan and decisions. Use Section 6 for current approvals and release status.

## 1. Master Directive Coverage Matrix

| Requirement Area | Status | Notes / Location |
| --- | --- | --- |
| Existing technical SEO audit (routes, HTML, titles, canon, OG, JSON-LD, sitemap, robots, headers, 404, preview noindex, Editor gate) | **Completed and verified** | [technical-audit-and-migration.md](technical-audit-and-migration.md); verified against `src/web/pages.ts`, `scripts/prerender.tsx`, `public/_headers`, `src/App.tsx`, `src/core/seo-audit.test.ts` |
| Competitor matrix (13 named + discovered India/local/FOSS/Editor peers) | **Completed and verified** | [competitor-research.md](competitor-research.md) & [editor-seo-strategy.md](editor-seo-strategy.md) |
| Machine-readable keyword register (all 13 tools + gated Editor + variations + clustering) | **Completed and verified** | [keywords.csv](keywords.csv) (**1,088 deduplicated entries**) + [keyword-register.md](keyword-register.md) |
| Brand & entity SEO (`InTabPDF`/`InTab PDF`/`InTab Tools` variants, `intabtools.com` excluded) | **Completed and verified** | [brand-and-entity-seo.md](brand-and-entity-seo.md) |
| Google sitelinks, site name, favicon, featured snippets, AI Overviews & rich-result deprecations | **Completed and verified** | [search-appearance-and-sitelinks.md](search-appearance-and-sitelinks.md) |
| Complete public content & URL architecture (all compression sizes evaluated individually) | **Completed and verified** | [content-architecture.md](content-architecture.md) |
| PDF Editor SEO audit & pre-launch indexing readiness (gate preserved) | **Completed and verified** | [editor-seo-strategy.md](editor-seo-strategy.md) |
| Government portal PDF requirements exact cycle/date primary-PDF check | **Partially researched** | Overview verified via search results (Section 2 below); **re-verify exact live notification PDFs right before publishing any public guide** |
| Real search volume, difficulty & impression data | **Requires external access** | Needs Google Search Console / Keyword Planner access — strictly marked `unavailable` in `keywords.csv` |
| `intabtools.in` & `intabtools.pages.dev` ownership/live-content confirmation | **Requires owner input** | `intabtools.com` already confirmed as unverified third-party |
| Social share card (`1200×630`), PNG favicon fallback, title/description/guide refinements, reproducible compression examples | **Deferred until implementation** | Local implementation phase after approval |
| Cloudflare Bulk Redirects, DNS binding (`pdf.intabtools.in`), GSC/Bing property mutations | **Deferred until public release / approval** | Manual owner-approved operations |
| PDF Editor production enablement & `/editor` indexing | **Deferred until public release** | Strictly gated behind `import.meta.env.DEV` |
| External directory submissions (`AlternativeTo`, `awesome-privacy`, `IzzyOnDroid`, `Flathub`, `F-Droid`) | **Deferred until public release** | Post-implementation / post-2.5.0 |
| Hindi / Hinglish & regional page pilot | **Deferred until external GSC data** | Launch only if Search Console proves real demand |
| GitHub Actions CI failures (previously reported) | **Deferred — Unresolved release blocker** | Explicitly out of scope during CP3; **do NOT claim full regression pass** |

## 2. Evidence Quality Audit

### A. Government & Exam Portal Requirements (Cycle-Sensitive — Never Generalize!)

> [!WARNING]
> **Do not treat any limit below as permanent.** Notification PDFs change per recruitment/exam cycle. Before publishing any public guide, open the exact active official notification PDF and record its notification number and publication date.

| Authority | Source Domain Seen in Search (2026-12-24) | Cycle / Date Status | Separation of PDF vs. JPG | Verification Level |
| --- | --- | --- | --- | --- |
| **UPSC** | `upsconline.nic.in`, `upsc.gov.in` (plus secondary summaries `sahiphoto.in`, `imageeditpro.in`, `spmiasacademy.com`) | Active 2025/2026 OTR & DAF guidance — **confirm exact exam notice before publishing** | Photo/Sig = **JPG** (20–200 KB / 20–100 KB); DAF/certificates = **PDF** (50–300 KB, up to 2 MB consolidated) | Partially verified (re-check primary PDF) |
| **SSC** | Secondary summaries (`pw.live`, `easypdf.fr`) | OTR live photo regime — **check `ssc.gov.in` notice directly** | Photo = **Live capture**; Sig = **JPG** (10–200 KB); PDFs vary per portal | Partially verified (check primary PDF) |
| **NTA (NEET / JEE)** | `nta.ac.in` (plus `pw.live`, `motion.ac.in`, `sarkaridoc.com`) | 2025/2026 bulletin patterns — **check current year bulletin** | Photos/Sig/Thumb = **JPG**; Category/PwD = **PDF** (50–300 KB) | Partially verified (re-check primary PDF) |
| **IBPS** | `ibps.in` (plus `formfixer.co.in`) | Current PO/Clerk/SO patterns — **check exact CRP notice** | Photo/Sig/Thumb/Decl = **JPG**; Supporting docs = **PDF** (~500 KB) | Partially verified (re-check primary PDF) |
| **GATE** | `iitm.ac.in` (plus `collegedunia.com`) | References `GATE2027` DigiLocker Drive folder structure | Photo/Sig = **JPEG**; Category/PwD via DigiLocker Drive = **PDF** (10–600 KB) | Partially verified (re-check organizing IIT brochure) |
| **CUET** | `s3waas.gov.in` (plus `quickfiletools.in`, `correctform.in`, `sahiphoto.in`) | Current NTA bulletin — **check exact year** | Photo/Sig/ID = **JPG**; Supporting certificates = **PDF** (50–300 KB) | Partially verified (re-check primary PDF) |
| **RRB / Indian Railways** | Secondary summaries (`pw.live`, `sarkaridoc.com`, `appr-recruit.co.in`, `photosepdf.in`) | Varies per CEN — **check official RRB CEN PDF directly** | Photo = **Live capture**; Sig = **JPG** (30–49/70 KB); SC/ST pass = **PDF** (<400–500 KB) | Partially verified (check primary PDF) |
| **PAN Card** | Secondary summary (`one23pdf.com`) | Protean/UTIITSL portal rules — **verify on official Protean/UTIITSL portal directly** | Photo/Sig = **JPEG** (<50 KB); ID/address proof = **PDF** (≤300 KB/page) | Needs primary portal confirmation |
| **DigiLocker** | `digilocker.gov.in` | Official Drive limit | Personal Drive uploads (PDF/JPEG/PNG) = **≤ 10 MB/doc** | Verified official domain |

### B. Competitor Claims vs. Verified Facts
- **Verified architecture/policies:** Server retention windows and free caps cited from public help/comparison pages (e.g., iLovePDF ~2h, Smallpdf ~1h, PDF24 ≤1h web / local Windows Creator, Sejda ~3 tasks/hr, PDFgear local core web tools, BentoPDF AGPL client-side, Stirling-PDF Docker server).
- **Marketing claims / variable terms (verify before citing publicly):** Exact daily/MB caps on Smallpdf, Soda PDF, PDF2Go, PDF Candy, and FreeConvert change periodically — **always re-verify on the competitor's live pricing/privacy page and print a review date** before publishing `/alternatives`.

### C. Privacy Claims: Repository Evidence vs. Runtime Verification
- **Repository evidence [Verified]:** `src/core` runs PDF ops in dedicated local Web Workers / main-thread fallback with transferable buffers; zero telemetry/analytics SDKs in `package.json`; strict CSP in `public/_headers` (`connect-src 'self' blob:`).
- **Runtime verification needed before public proof claims:** Confirm on the live production deploy (via browser DevTools Network tab / `scripts/test-csp-runtime.mjs`) that processing a real PDF sends **zero outbound requests** and that no third-party assets load.

## 3. Consolidated Implementation Roadmap (Separated by Track)

### Track A — Local Repository Implementation *(Requires Approval)*
1. **A1 (Highest ROI, Low risk):** Refine titles/descriptions/H1 alignment across existing 15 routes (`src/web/pages.ts`, `src/web/toolGuides.ts`); expand `WebSite.alternateName` & `Organization.alternateName`; add `48×48`/`256×256` PNG favicon fallback to `public/` and `index.html`; create `1200×630` social share image (`og:image:width`/`height`). Update `src/core/seo-audit.test.ts` accordingly.
2. **A2 (High India value, Medium risk):** Build reproducible synthetic compression benchmarks (real bytes, text-selectability check, zero fabricated ratios), then add `/compress-pdf-to-100kb`, `/compress-pdf-to-200kb`, `/compress-pdf-to-50kb` (only if benchmark supports honest guidance), and `/guides/compress-pdf-for-indian-forms`.
3. **A3 (High differentiation, Medium risk):** Add `/download` (offline Windows/Linux/Android + Android scanner info) and `/alternatives` (dated, verified comparison table). Add DevTools zero-upload proof note to `/about`.
4. **A4 (Gated — Separate Release Approval):** Execute [editor-seo-strategy.md](editor-seo-strategy.md) launch checklist **only** when Editor leaves `import.meta.env.DEV`.
5. **A5 (Conditional — Post-GSC Data):** Pilot `/hi/compress-pdf` with reciprocal `hreflang`.

### Track B — Public Deployment *(Separate Release Gate)*
- Resolve deferred **GitHub Actions CI failures** (unresolved release blocker — **full regression pass NOT claimed**).
- Build, run `npm run build` + `node scripts/test-csp-runtime.mjs` + full release verification before merging to `main` and deploying via Cloudflare Pages.

### Track C — Domain Migration *(Manual, Owner-Approved)*
- Confirm ownership of `intabtools.in` and `intabtools.pages.dev` (`intabtools.com` strictly excluded).
- Bind `pdf.intabtools.in` on Cloudflare Pages, verify TLS & HTTP 200 on all clean URLs, atomically update `origin` + `Organization.url` + `src/core/seo-audit.test.ts`, deploy, then apply loop-free **Cloudflare Bulk Redirects** (`intabpdf.pages.dev` → `https://pdf.intabtools.in`, 301, subpath + path suffix + query string). Keep legacy redirect host alive ≥ 12 months.

### Track D — External Submissions *(Manual, Human-Authored)*
- GitHub repo topics/README polish → AlternativeTo → `awesome-privacy` (human-written PR) → IzzyOnDroid (GitHub Release APKs + existing `fastlane/metadata/android/en-US/`) → evaluate Flathub & F-Droid post-2.5.0.

### Track E — Ongoing Measurement *(Zero Client Tracking)*
- Google Search Console (clicks, impressions, CTR, indexing, declared vs. selected canonicals, CrUX CWV).
- Bing Webmaster Tools (sitemap & crawl stats).
- Optional Cloudflare aggregate HTTP counts (no JS beacons).
- Re-verify Indian exam portal limits & competitor pricing annually before each exam season.

## 4. Historical owner decisions requested for the SEO rollout

1. **Primary brand spelling:** Standardize visible UI & `<title>`/`og:site_name` on **`InTabPDF`** vs. **`InTab PDF`** (with the other + spaced/hyphenated forms in `alternateName`).
2. **Track A1 start approval:** Approve local edits to `src/web/pages.ts`, `src/web/toolGuides.ts`, `public/` PNG favicons + `1200×630` social image, `index.html`, and `src/core/seo-audit.test.ts`.
3. **Track A2 & A3 scope:** Approve creating `/compress-pdf-to-50kb`, `/compress-pdf-to-100kb`, `/compress-pdf-to-200kb`, `/guides/compress-pdf-for-indian-forms`, `/download`, and `/alternatives`.
4. **Domain ownership & timing:** Confirm `intabtools.in` / `intabtools.pages.dev` ownership and when you want to execute Track C (`pdf.intabtools.in` migration + Bulk Redirects).
5. **Social & privacy header choice:** Keep `Referrer-Policy: no-referrer` (recommended for privacy) and confirm whether to keep `summary` or upgrade to `summary_large_image` (`1200×630`).
6. **PDF Editor release timing:** Keep `/editor` gated until you explicitly approve its production release (Track A4).

## 6. Consolidated post-release register for 2.6.0

### A. Completed, Defect & Roadmap Status

| ID | Requirement / Item | Status | Notes / Acceptance Gate |
| --- | --- | --- | --- |
| `SEO-01` | Local SEO implementation (23 prerendered pages incl. `/editor`, metadata, favicons, `1200×630` social card, `summary_large_image`, brand/entity JSON-LD, benchmarks, Hindi/Hinglish pilot) | **Completed & verified (v2.5.0)** | Live on `intabpdf.pages.dev` (`23/23` sitemap URLs HTTP `200`, unique titles, self-canonicals, strict CSP, zero `noindex`). |
| `SEO-02` | Official central & state Indian application portal links (UPSC, SSC, NTA, IBPS, DigiLocker, NSP, MPSC, BPSC, UPPSC, TNPSC, KPSC, WBPSC, RPSC, **OPSC & OSSSC Odisha**) | **Shipped (re-verify cycle PDFs)** | Shipped in `v2.5.0` on `/guides/compress-pdf-for-indian-forms`. Re-verify primary cycle notification PDFs before publishing requirement updates. |
| `SEO-03` | Live `testing.intabpdf.pages.dev` Editor & indexing protection | **Completed & verified (v2.5.0)** | Live `/editor` returns `200` with both `X-Robots-Tag: noindex` and `<meta name="robots" content="noindex">`; testing `sitemap.xml` excludes `/editor` (22 URLs). |
| `SEO-04` | Parent organization website (`intabtools.in`) & `intabtools.pages.dev` live check | **Verified live** | Both `https://intabtools.in/` and `https://intabtools.pages.dev/` return `HTTP 200`. `AboutPage` links to `https://intabtools.in/`; `intabtools.com` remains strictly excluded. |
| `SEO-05` | Product domain migration | **Cutover observed** | Production home and Editor canonicals, robots and sampled sitemap entries use `pdf.intabtools.in`. Legacy home redirects with 301. Testing home and Editor retain header and meta noindex but legacy canonicals. Verify remaining redirects and preview configuration. |
| `SEO-06` | Google Search Console & Bing Webmaster Tools property verification, sitemap submission & canonical monitoring | **Awaiting owner action** | No sitemap submission or verification claimed without external account evidence. Keep `public/google26ce2f5d2d180e2e.html`. |
| `SEO-07` | External distribution & legitimate backlinks (GitHub topics, AlternativeTo, `awesome-privacy`, IzzyOnDroid using `fastlane/`, Flathub post-2.5.0) | **Awaiting owner action** | Materials ready in `distribution-readiness.md`; no automated/paid submissions. |
| `SEO-08` | Indexing, impressions, CTR, canonical selection & field Core Web Vitals (CrUX) monitoring | **Ongoing post-release maintenance** | Zero client-side tracking; aggregate GSC/Bing/optional Cloudflare counts only. |
| `REL-01` | Production PDF Editor activation across **web, Windows, Linux, and Android** | **Completed & verified (v2.5.0)** | Enabled by default (`VITE_ENABLE_EDITOR !== 'false'`), Viewer handoff un-gated, `pdfWorker` `588 KB`, single-copy static `.ttf` fonts, live `/editor` returns `200` with `0` external requests and `0` console errors. |
| `REL-02` | Live production SEO verification on `intabpdf.pages.dev` | **Completed & verified (v2.5.0)** | All `23/23` sitemap URLs returned `200`, `404` on unknown/`sw.js`/`offline.json`, `301` on `/viewer` & `/about/`, manifest valid with `0` errors and `0` SW/cache entries. |
| `REL-03` | GitHub Actions CI (`ci.yml`) | **Completed & verified (v2.5.0)** | `5/5` jobs passed on both `main` (`51626409134`) and `testing` (`51628477517`) at `556e3ec`. |
| `REL-04` | Release packaging (`release.yml`) & artifact verification | **Completed & verified (v2.5.0)** | `4/4` jobs passed (`51627499622`); `11/11` assets uploaded; all 9 digests match `SHA256SUMS.txt`; GPG signature verified (`2C62FA1D98AD0618CA6FF425A669D2436512FFB7`); all 3 Android APKs v2-signed with pinned cert (`c83dafca...64b7`) and no `INTERNET` permission. |
| `REL-05` | Native Windows `v2.5.0` installer & portable ZIP runtime acceptance | **Awaiting acceptance** | Built & checksummed by CI; wizard, shortcuts, Open With, Default Apps button, and uninstall preservation still require execution on a Windows host. |
| `REL-06` | Manual Android TalkBack walkthrough & `repeatedScanLaunchesWorkCleanlyAfterCancellation` harness stall | **Awaiting acceptance** | Camera closes cleanly in normal usage; Android 16 Viewer emulator timeout remains deferred per resource policy. |
| `DEF-01` | **Android startup splash transition overlap & icon contrast** (`MainActivity.java`, `styles.xml`, `colors.xml`) | **Fixes shipped in 2.5.1 (a9c24dc, 8c9fe9c)** | Historical Android 15 checks covered splash overlap, icon contrast across themes and premature Viewer chrome on external PDF launch. |
| `ENG-01` | Lightweight installable web app (`manifest.webmanifest`, no SW/cache) | **Completed & verified (v2.5.0)** | Live CDP verified: `manifestErrors: []`, `installabilityErrors: []`, `swLen: 0`, `cacheLen: 0`, all 6 icons `200`. |
| `FEAT-260-1` | **Keep Pages** mode inside existing Remove Pages tool (preserve Remove default, deduplicate, preserve order, prevent empty output) | **Approved for 2.6.0 (planned)** | Reuses `remove-pages.ts`, `SegmentedControl`, and existing `remove-pages` worker op. Not yet implemented. |
| `FEAT-260-2` | **Crop PDF** standalone visual cropping tool | **Engineering and web UI accepted** | Native Fit to crop and Keep size exports, interactive preview, numeric controls and independent page edits. See Section 6F. Auto-detection, freeform editing and secure redaction remain deferred. |
| `UX-260-1` | Minor usability batch: footer link/guide grouping, Editor protected-region warning specificity, mobile touch-target audit | **Approved for 2.6.0 (planned)** | Preserves existing visual depth, approved layouts, and 1-click SSR crawlability. Not yet implemented. |
| `SCAN-01` | Scanner algorithm development (`feature/scanner-improvements`, `3bc4cd6`) | **Deferred** | Unmerged branch preserved untouched; suspended until approved post-release. |
| `FEAT-260-3` | Combine Pages and shared crop geometry | **Integrated into testing** | Foundation at `972b936`, workspace at `75457cf`, compatibility and platform refinements through `71b1ef8`. Single-source export supports original pages, tight crops, blanks and placed regions. See Sections 6D–G. |
| `FEAT-260-4` | Structured composition | **Implemented in Combine Pages** | Edit existing sheets or start empty. Independent crops, repeated and non-adjacent regions, ordering, Grid, Compact, scale, overflow, preview, counts, undo and reset are available. Accessibility and platform checks remain in Sections 6G–H. |
| `FID-260` | Operation-specific preservation | **Hidden text corrected for supported placements** | Section 6E records the accepted Phase 1D limits and reader checks. Keep unsupported operations blocked. No automatic flattening or raster fallback. |
| `AUD-260` | PDF compatibility, fidelity and printing | **Required before 2.6.0** | Complete the cross-tool audit in Section 6H. The focused Combine Pages checks in Section 6G cover one composition path. |
| `ED-260` | Editor | **Partly implemented** | Shared initial loading is committed at `6b1f416` (Section 6I). Reversible image crop and direct permission-aware print have Chromium coverage. #50 and IME fixes shipped in 2.5.1 with Android 15 acceptance on the hotfix source. Blank insertion, page crops and #47 remain pending. Evaluate handoff separately. Reproduce dismissal and overlay reports before edits. |
| `VIEW-260` | Viewer | **Partly verified** | Compact indicators and fullscreen controls have tests. Auto-hide menu fix shipped with Android 15 acceptance. Check mobile menus, terminology, system bars, focus and labels. Evaluate double-tap and Fit Page separately. |
| `DEF-260-2` | Temporary PDF preview on tool result screens | **Planned 2.6.0 enhancement** | Installed Windows, Linux and Android applications only. Existing web and PWA behavior must remain unchanged. Open in Viewer remains an intentional document handoff. Separate from the Combine Pages acceptance and integration checkpoint. |
| `IMG-260` | Image to PDF and optional image-only compression | **Implemented with existing tests** | Single and multi-image layouts, 2/4/6 grids, ordering, preview, count overrides and overflow exist. Image-only conversion includes 50/100/200 KB targets, manual DPI/quality and loss disclosure. Further compression changes require separate approval. |
| `REL-260` | Release automation | **Partial** | Packaging, checksums and token uploads exist. Require owner-signed tags, custom notes, supported attestations and approved publication after all builds. Verify versions, packaged variants, assets and deployment. |

Keep manual free-form placement, secure redaction, Windows installer expansion, AppImage startup optimization, advanced fonts, full offline PWA support, other audits and unrelated native acceptance outside the feature phases. The document audit in Section 6H remains mandatory. Preserve the deferrals in Section 5.

**DEF-260-2 owner decision.** On Android 15 QA, we opened a Crop PDF result in Viewer and confirmed Leave tool. Android Back returned to an empty Crop PDF picker. The owner chose a temporary **Preview** action and retired the proposal to persist tool results across full Viewer navigation.

**Acceptance criteria for the planned preview**

- Offer Preview only in the installed Windows, Linux and Android applications. Preserve existing behavior on the web and in PWAs, including installed PWAs.
- On applicable PDF result screens, open a shared, read-only modal without navigating away. Keep the generated PDF, result details and tool settings intact while the modal is open and after dismissal.
- Provide a visible Close action. Android Back and desktop Escape dismiss only the preview. Support basic page navigation in multi-page PDFs, responsive mobile and desktop sizing, and light and dark themes.
- Reuse existing PDF rendering infrastructure and respect PDF permissions and security restrictions. Render pages on demand, avoid unnecessary copies of the generated bytes and release preview rendering resources on dismissal. Keep the full Viewer and document management outside the modal.
- Preserve Save, Open in Viewer and platform-appropriate Share. Keep specialized tool previews where they already meet these requirements.

### B. Phase 1B native composition evidence

**Recoverable content — expected limitation.** Disclose that visual cropping hides content and cannot securely redact it. In the standalone fixture, Poppler and PDF.js omitted the excluded marker from ordinary extraction, but inspection of the decoded stream recovered it.

**Hidden text in ordinary use at Phase 1B.** On composed sheets Poppler extracted excluded text, PDF.js indexed it for search, and Chromium selected the invisible marker between visible labels. Copied text can therefore contain excluded material. Phase 1D converts the characterization in `e2e/composition-selection.spec.ts` into a regression for supported placements.

The proof in `src/core/composition/` keeps original page references and uses the source document catalog. A tight crop changes MediaBox and CropBox. Placement uses a clipped Form XObject per region and reuses it on repeated draws. Physical paper dimensions and explicit placements are inputs. Phase 3 added Grid and Compact. The table records Phase 1B limits. Sections 6E and 6G supersede the earlier restrictions on links, replaced targets, transparency groups, labels and document structure for supported cases.

| Operation | Tested scope and limits |
| --- | --- |
| Retain a page | Tests cover bookmarks, named destinations, internal links, form values and appearances, document metadata and reopening untouched Editor data. A reference to a replaced page blocks export. |
| Crop in place | Fully contained annotation rectangles and compatible print boxes can stay. Refuse a crop that hides a field, annotation or tested positional destination. Preserve page transparency groups. |
| Embed artwork | Tests cover native text, embedded fonts, vector opacity, shared image streams, rotation and UserUnit. Refuse annotations, page transparency groups and editable page data on embedded pages. Refuse unhandled page information on replaced leaves. |
| Document changes | Require explicit authorized unlocking. Refuse restricted input, signature mutations, XFA and unsupported structural changes such as remapping tagged page trees or page labels. |

A stamp rendered with annotations enabled and disappeared when Poppler hid annotations. Its appearance is separate from page artwork. A future opt-in printable copy would need to select valid print appearances, transform and clip them, and disclose the loss of interaction. Missing or dynamic appearances need independent review. No flattening path is approved.

Permanent synthetic checks live in `src/core/composition/*.test.ts` and `e2e/composition-selection.spec.ts`. These prove the listed fixtures only. Large-document limits beyond the measured workloads, physical printing and platform acceptance remain pending.

### C. Original fidelity criteria for Combine Pages

1. **Excluded text.** Evaluate existing library capabilities and bounded content-aware approaches against the native export baseline. Compare search, selection, copying and extraction across PDF.js, Chromium and Poppler. Include nested Form XObjects, text matrices, glyph positioning, font encodings, partially intersecting text, clipping paths and graphics-state dependencies. Verify retained selectable text, vectors, embedded fonts, original image resources, rendering and document structure. Measure peak memory on comparable inputs. Report tradeoffs and remaining failures before choosing an approach. Preserve the native implementation and Chromium characterization. Automatic rasterization and speculative rewriting are out of scope. A general content-stream rewriting engine requires separate approval.
2. **Hyperlinks and visible annotations.** Separately assess remapping ordinary links, destinations and annotation appearances under cropping, scaling, rotation and repeated placement. Verify interaction, printing and permissions. Retain controlled refusal wherever preservation is uncertain. Do not silently drop or flatten content.

### D. Phase 1C worker and resource checkpoint

The serialized PDF service runs `compose` in a dedicated worker, transfers a copy of the input and returns the result buffer. The main-thread fallback yields cooperatively. Both paths enforce the same export policy. The existing two-minute merge/split timeout class applies. This watchdog guards against stalled jobs. The worker, retry and fallback produced identical bytes for the mixed-sheet Chromium fixture. This checkpoint predates the Phase 1D text changes.

Previously, manual `terminateWorker()` could leave the active request unsettled and block the queue. The service now rejects that request with `AbortError` and immediately dispatches the queued retry. Focused regressions cover termination, queued and active cancellation, timeouts and reuse of the original input. In the fallback test, cancellation stopped embedding after the first region and retry completed all four.

The benchmark at `49670b0` produced these provisional baselines using the isolated Vite engine build on Linux with Node 22.23.5 and headless Chromium 159. Run `node scripts/benchmark-composition.mjs worker` and repeat with `fallback` or `direct`. The benchmark excludes UI, file input and saving. Values are warm medians of three runs, or twenty for mixed pages. RSS is the sampled peak for the entire renderer process, including worker threads. The 2 ms sampling interval can miss short peaks.

| Synthetic workload | Worker ms | Fallback ms | Worker RSS MiB | Fallback RSS MiB |
| --- | ---: | ---: | ---: | ---: |
| Six pages to four | 44.1 | 5.1 | 120.42 | 112.89 |
| 50 mixed pages | 58.45 | 23.4 | 128.13 | 117.58 |
| 250 text-heavy pages | 219.9 | 151.6 | 147.61 | 136.35 |
| 12 scanned pages, 1200 × 1600 | 60.5 | 23.9 | 174.18 | 156.61 |
| 12 independent regions | 46.4 | 7.0 | 123.02 | 112.67 |
| 300 placements of one region | 50.1 | 17.6 | 128.07 | 118.82 |

Investigate repeatable increases above 10% in duration or peak RSS for the same workload, path and environment. These provisional thresholds impose no document limits. Use `--cleanup` after the mode for a 50-cycle mixed replay. Require zero remaining workers and object URLs, unchanged retry input and successful recovery. Inspect sustained post-warm-up growth separately. Worker rejection can precede physical thread disposal. Fallback cancellation waits for the next checkpoint and cannot interrupt a PDF library call. Android memory use and packaged application performance remain unverified.

### E. Phase 1D native placement and accepted performance baselines

Accepted on `feature/page-composition-core` from baseline `76c50ea`, with native placement in `069d384` and additional regression coverage in `106f267`. This supersedes the blanket annotation refusal and ordinary hidden-text limitation above for the supported cases.

- Analyze uncompressed or Flate page instructions and share the most recent analysis within one export. Inspect at most 16 MiB of decoded instructions and 65,536 measured runs per page. Keep native vectors, image XObjects, fonts and retained encoded strings. Independent horizontal Tj and positioned TJ shows can be excluded as units. Text mode 3 supports searchable scan layers. Supported fonts include common standard Latin fonts, simple fonts with explicit metrics and horizontal Identity-H CIDFontType2.
- Use font bounds for exclusion and advance cells for edge checks. Retain intersecting glyphs when the run passes. Decline ambiguous baseline cuts, mixed runs requiring reconstruction, dependent advances, text clipping, skewed or rotated text matrices, inline images, nested forms and unsupported marked content. This is geometric classification, with no pixel-level visibility guarantee for arbitrary source clipping or inaccurate font metrics. Standalone crops remain visual only. **Never use composition for secure redaction.**
- Copy contained simple HTTP(S) links without credentials and explicit internal links. Preserve retained targets. A replaced target needs a unique XYZ point with unchanged zoom or one intact page for Fit to FitR. Shared actions are cloned when changed. Refuse partial or lost annotations, unsupported actions, appearance-bearing annotations, ambiguous destinations and unresolved references. Existing signature, encryption, permission and structure checks apply.
- On the first-page upper half of Writer notes, a question paper, a memo, Impress slides, the project sample and a technical manual, qpdf passed and Poppler matched retained pixels at 144 DPI outside a one-pixel edge band. Chromium PDF.js at 2× matched five exactly. Impress differed by at most one channel level. Both readers showed blank excluded areas. Browser search found the marker in each of the four office originals and in none of their outputs. Calc and a structured reference PDF were safely refused. Synthetic tests additionally exercise shared resources, OCR, links, selection and clipboard.
- Same Section 6D benchmark, warm worker median ms / sampled peak MiB below. The accepted cost of content analysis includes an additional 84.9 ms over Phase 1C for the 250-page worker workload. Repeated placements reuse a form. Smaller jobs still pay isolated worker startup and first font initialization. Use the optimized Phase 1D worker and fallback columns as the provisional baselines for future investigations. Apply the 10% threshold and cleanup criteria in Section 6D to comparable runs. Further optimization requires evidence of a meaningful problem.

| Workload | Recovered 1D | Optimized worker | Optimized fallback |
| --- | ---: | ---: | ---: |
| Six pages | 50.7 / 125.23 | 51.5 / 124.07 | 5.1 / 114.11 |
| Mixed | 68.5 / 129.96 | 70.8 / 129.78 | 25.75 / 120.71 |
| Text | 349.5 / 148.95 | 304.8 / 154.85 | 228.3 / 143.40 |
| Scans | 64.3 / 176.71 | 60.6 / 175.23 | 23.9 / 155.96 |
| Regions | 47.9 / 128.36 | 50.6 / 124.44 | 6.8 / 114.23 |
| Repeated | 60.5 / 130.63 | 66.3 / 130.01 | 18.8 / 120.73 |

Both paths passed 50-cycle cleanup and retry checks. Worker cancellation rejected within 0.4 ms of dispatch, with up to 137 ms additional close time. Fallback periodically yields to timers to reduce starvation. Its 100 ms abort dispatched around 138 ms. Neither timing is guaranteed. Native link activation, physical printing, storage and packaged/device acceptance remain open.

### F. Phase 2 standalone Crop PDF

The Organize catalog opens `/tool/crop` for one PDF. Navigate by page number or arrows. Move the selection, resize with eight handles, use arrow keys (Shift for larger steps), enter margins in mm, inches or points, or keep one half. Current, Selected and All edits use fractions of the displayed page so a half stays a half across rotations and paper sizes. Reset one page or all pages, undo or redo edits, zoom, pan and preview the result. Change settings restores the crops, page, paper choice and units for the same input and starts a fresh undo history.

- **Fit to crop** changes page boxes on the original leaf. **Keep size** places the selection at its original position and scale on a sheet matching the visible page. Unedited pages retain their order and original leaves. Both modes use the composition service with its permission, signature, structure and cancellation checks. Keep size inherits the stricter Section 6E limits. Try Fit to crop when placement is unsafe, or reset the affected page. No automatic fallback. **Hidden content can remain recoverable. Never use Crop PDF for secure redaction.**
- Permanent checks in `src/tools/modules/crop/model.test.ts` and `e2e/crop.spec.ts` cover geometry, interactions, page ranges, touch, history, output, cancellation, retry and protected inputs. The production web tool exported both modes for Writer notes, a question paper, a memo, Impress slides and a synthetic JPEG scan. qpdf passed, Poppler preserved visible text on text inputs and retained pixels matched at 144 DPI outside a one-pixel edge band. The scan regression also checks the encoded JPEG and a native clipping control.
- A separate 250-page mixed-size replay checked every output dimension and sampled seven pages across four rotations and offset boxes. On this host one export per mode took 229 ms (Fit to crop) and 825 ms (Keep size) from action to save readiness. These UI observations use a different workload from Section 6E and leave its baselines unchanged. Chromium touch coverage and Android debug assembly leave physical interaction, native saves and packaged application acceptance open.

The owner accepted the engineering results and web interface. The verified implementation at `93ff056` and browser coverage at `583dae5` match the tested candidate. All 1,183 Vitest tests, 253 Chromium tests without retries and 122 Android JVM tests passed. TypeScript, lint, web and desktop builds, Android sync and debug assembly, and production CSP checks passed.

### G. Phase 3 Combine Pages integrated into testing

The workspace (`75457cf`) and its layout and workflow tests (`b23dbce`, `3c37f3e`) are integrated. Later changes cover PDF compatibility, consent, touch and keyboard interaction, loading, system bars and desktop titles. See [platform behavior](../platforms.md#combine-pages) for preview, naming and saving.

Open one PDF in Organize → Combine Pages. On the first sheet choose **Crop**, apply the useful area, then **Crop & add another page**. Adding a region keeps the other original by default. Check **Remove original Page … from output** to replace it, review the new count and confirm the insertion. Only the chosen area stays on the sheet. **Sources** keeps the original and independent saved crops available for reuse and restoration.

- The sheet keeps its dimensions. New content fits at original size when space permits. Use **Swap**, drag, resize, re-crop or adjust a placement precisely. Quarter turns preserve proportions. Edges can meet, but regions cannot overlap or leave the sheet. Review fit options when there is no room. A blank sheet is available beside page navigation.
- **Preview** renders the generated PDF. **Save PDF** works from the workspace or preview. Returning to the same input with **Change settings** restores the arrangement, saved crops and undo history. Protected inputs require unlocking again and output is unencrypted.
- **Select pages** opens the batch workflow. Select pages or crops in reading order and use **Create PDF** directly or **Edit result** for further changes. Turn off **Keep other pages** for selection-only export. Multiple whole pages default to two per sheet. Crops use Compact when it is at least as efficient as Grid. **Layout and position** supports replacement at the first affected position by default, a different position, keeping originals or adding to an existing sheet. **Separate** produces standalone pages or tight crops.
- **Compact** stacks regions vertically or horizontally at up to the chosen scale. **Grid** fits them into 2, 4 or 6 equal slots. Both preserve proportions and create additional sheets as needed. The default paper follows the source, scaled proportionally if a new sheet would exceed 14,400 points on either axis. Check size, alignment, margins, spacing and scale in **Page layout**. Choose **Edit pages independently** to separate an overflowing layout before changing just one sheet.
- Expand an item to change its order, crop, duplicate, move or remove it. **Manage pages** reorders, duplicates or removes sheets. Review the result before **Create PDF** and **Save PDF**. Removing the last placement leaves a blank sheet. Undo and redo cover arrangement edits.
- Supported embedded files follow each placed region through its Form XObject’s `/AF` entry, including on blank pages. Retained pages keep their associations. Omitting a page with associated files needs explicit consent for the current plan. Files also attached elsewhere remain there. Reject unsupported associations, unknown page information on replaced pages and removal of artwork that would orphan nested associations. **Cropping is not secure redaction.**
- Simple links accept either rectangle corner order. Explicit bookmarks and local GoTo actions use the same unique XYZ point or intact Fit-to-FitR mapping as links. Preserve retained targets. Block ambiguous or unresolved references, unsafe annotations and unknown catalog structures. Section 6E limits still apply.

#### Preservation and consent

- Preflight and export share the compatibility policy in `src/core/composition/policy.ts`. Export checks the actual PDF and requires a matching plan key for destructive changes (`23b8135`, `43aa91e`). Changing the plan invalidates consent. Omitting associated files and removing document structure require separate decisions.
- Remap supported page labels and unambiguous default print ranges. Preserve valid reading structure when relative reading order survives, including compatible in-place crops. Keep article threads where possible. Retained pages keep their metadata and compatible print boxes. New sheets get their own MediaBox and CropBox without copying source bleed, trim or art coordinates.
- Explain any required loss of accessibility tags, document editing metadata, article threads, default print ranges or page metadata before export. Removing tags also requires clearing the PDF/UA conformance declaration while preserving unrelated XMP. Block export if cleanup cannot be verified. Signature, permission, XFA, layer and unsupported structure restrictions still apply.
- Supported page transparency groups survive placement, including supported inherited color resources. Reject unsafe cuts through replacement text (`ActualText`) and unsupported marked content. The link checks also allow simple `mailto:` addresses without headers or queries. Other text and annotation limits in Section 6E still apply.
- Inspection and unlock failures use user-facing guidance (`9c64dd3`). A failed preview releases its PDF.js document before retry (`add9c7d`). Keep the arrangement available for correction or retry after recoverable failures.

#### Evidence and remaining acceptance

- Run `./node_modules/.bin/vitest run src/core/composition/ src/tools/modules/combine/` for synthetic structure, transparency, links, metadata, attachment handling and layout checks. The regression coverage at `0d17b85` includes structure remapping and transparency.
- Run `npm run test:e2e -- e2e/combine-pages.spec.ts e2e/combine-workspace.spec.ts e2e/combine-header.spec.ts --retries=0` for Chromium workflows, including preview recovery, consent, navigation and downloaded output. The browser PDF tab received the exact saved bytes. Every page of the synthetic scan output matched an independent 144 DPI reference. A separate mixed-width scan check verified attachment associations and identical file and image bytes. A four-rotation vector grid with offset boxes matched the reference through each edge before and after Poppler print-to-PDF replay.
- Historical Android 15 QA on isolated debug builds covered workspace corners, system bars, touch, folder-picker cancellation, saving, reopening and preview navigation across several builds. Fresh physical acceptance on LineageOS 22.2 (Android 15) is pending. Repeat the applicable workflows there, including fresh folder selection and cancellation. Manual gesture comfort, TalkBack, interrupted native saves, alternative readers, packaged variants and physical printing remain open.

### H. Required PDF compatibility and fidelity audit before 2.6.0

For each applicable operation in Merge, Split, Reorder, Rotate, Remove Pages, Crop PDF, Combine Pages, Compress, Protect, Unlock, Sign, Editor, conversions, extraction, Viewer and print, record what must survive, what intentionally changes and what must warn or fail safely. Include the shipping variants and page-selection modes. Check repeated processing of another tool’s output. Review unnecessary refusals separately from confirmed loss.

- Use reproducible synthetic and redistributable inputs alongside local real-world scans with OCR, office exports, slides, technical documents, accessible PDFs and forms. Include page, object and catalog attachments, annotations and appearances, links, outlines, named and shared destinations, AcroForm and XFA, signatures, encryption and permissions, subset fonts and Unicode, layers, transparency, nested forms, tags, page labels, metadata, mixed boxes, rotations and UserUnit. Check attachment discovery in independent readers. Treat untested combinations as open questions.
- Apply [document acceptance criteria](../code-quality.md#document-acceptance-evidence). Hash originals, reopen saved bytes independently, check structure, interaction, rendering, text search and copying, and exercise cancellation, interrupted saves and retry. Record exact builds, commands, fixtures, measured differences, limitations and permanent regressions. Require explicit disclosure for intentional losses. Never silently flatten or rasterize.
- **Printing is mandatory. InTabPDF must introduce no unintended clipping.** Check page ranges, paper dimensions, box origins, orientation, transforms, edge marks and mixed sizes from export through print handoff. Compare independent renders and print-to-PDF output, then verify actual print previews and physical output on intended platforms. Isolate OS and printer-driver limitations separately. Those limitations are outside application responsibility.
- Build on the synthetic composition cases. The proposed reusable corpus also includes worker crashes, cancellation, oversized streams and appropriately licensed redistributable documents. Keep private inputs and document-specific diagnostics local.

### I. Development checkpoint and remaining implementation

- Phases 1–3 are integrated into `testing`. Crop PDF reached `3b356b7` and Combine Pages reached `71b1ef8`. The development dependency security update followed at `781ef00`.
- The Editor change at `6b1f416` uses the shared full-screen loader after a 160 ms delay while the first preview renders. Validation remains cancellable. Later page changes keep inline feedback. The regression in `e2e/editor-integration.spec.ts` verifies that the initial and inline loaders never overlap during opening and navigation to page two. A cancel or Back action during initial rendering remains a separate proposal.
- Phase 4 covers Keep Pages in Remove Pages (#48) and Editor page management, including blank insertion and page crops. Keep Remove as the default and preserve original page order.
- Phase 5 covers the remaining approved Editor, Viewer and application improvements in Section 6A, including protected-region messages, footer grouping and mobile touch targets. Editor #47 remains open.
- Keep the installed-app result preview (`DEF-260-2`) on the 2.6.0 roadmap under its own acceptance criteria. Review technical encryption errors from `editablePdf.ts` and user-facing error handling across tools.
- Phase 6 covers integration, documentation, release automation, packaged and platform acceptance and release verification. Complete Section 6H before release. The historical deferrals in Section 5 remain separate.

## 5. Historical Deferred Release Blockers (Superseded at `v2.5.0` — `556e3ec`)

- ~~GitHub Actions CI failures~~ — **Resolved and verified** (`5/5` CI jobs passed on `main` and `testing` at `556e3ec`).
- ~~Full regression pass pending~~ — **Completed and verified** for `v2.5.0` (`1,108/1,108` Vitest, `227/227` Playwright, `120/120` Android JVM, `5/5` CI jobs, `4/4` Release jobs).
- **Still deferred:** Scanner algorithm development (`feature/scanner-improvements`, `3bc4cd6`), Android 16 Viewer emulator timeout, Indic complex-script shaping, `Inter`/`JetBrains Mono` fonts, and tiled high-zoom rendering.
