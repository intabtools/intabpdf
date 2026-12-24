# Master Directive Reconciliation, Evidence Audit & Consolidated Roadmap (2026-12-24)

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

## 4. Decisions Requiring Owner Approval

1. **Primary brand spelling:** Standardize visible UI & `<title>`/`og:site_name` on **`InTabPDF`** vs. **`InTab PDF`** (with the other + spaced/hyphenated forms in `alternateName`).
2. **Track A1 start approval:** Approve local edits to `src/web/pages.ts`, `src/web/toolGuides.ts`, `public/` PNG favicons + `1200×630` social image, `index.html`, and `src/core/seo-audit.test.ts`.
3. **Track A2 & A3 scope:** Approve creating `/compress-pdf-to-50kb`, `/compress-pdf-to-100kb`, `/compress-pdf-to-200kb`, `/guides/compress-pdf-for-indian-forms`, `/download`, and `/alternatives`.
4. **Domain ownership & timing:** Confirm `intabtools.in` / `intabtools.pages.dev` ownership and when you want to execute Track C (`pdf.intabtools.in` migration + Bulk Redirects).
5. **Social & privacy header choice:** Keep `Referrer-Policy: no-referrer` (recommended for privacy) and confirm whether to keep `summary` or upgrade to `summary_large_image` (`1200×630`).
6. **PDF Editor release timing:** Keep `/editor` gated until you explicitly approve its production release (Track A4).

## 6. Consolidated Requirements Register (Updated 2026-12-24)

| ID | Requirement | Status | Notes / Acceptance Gate |
| --- | --- | --- | --- |
| `SEO-01` | Local SEO implementation (22 prerendered pages, metadata, favicons, `1200×630` social card, `summary_large_image`, brand/entity JSON-LD, benchmarks, Hindi/Hinglish pilot) | **Completed and verified** | Integrated into `testing` (`1787fd0`); live on `testing.intabpdf.pages.dev` (`200`, `22` sitemap URLs, `noindex`, CSP intact). |
| `SEO-02` | Official central & state Indian application portal links (UPSC, SSC, NTA, IBPS, DigiLocker, NSP, MPSC, BPSC, UPPSC, TNPSC, KPSC, WBPSC, RPSC, **OPSC & OSSSC Odisha**) | **Implemented but not deployed** | Added to `/guides/compress-pdf-for-indian-forms` on `fix/mobile-home-editor-loader` (`2026-12-24`, all verified `HTTP 200`). |
| `SEO-03` | Live `testing.intabpdf.pages.dev` Editor activation (`VITE_ENABLE_EDITOR=true` Preview var / branch-conditional build) | **Awaiting owner action** | Live `/editor` currently returns `404` + `X-Robots-Tag: noindex`. Local preview guard verified (`CF_PAGES_BRANCH=testing` + accidental `VITE_INDEX_EDITOR=true` → `noindex`, excluded from `sitemap.xml`). |
| `SEO-04` | Parent organization website (`intabtools.in`) & `intabtools.pages.dev` live check | **Verified live** | Both `https://intabtools.in/` and `https://intabtools.pages.dev/` returned `HTTP 200` (`InTab Tools: useful tools, less complexity, more control for users`, `2026-12-24`). `AboutPage` links to `https://intabtools.in/`; `intabtools.com` remains strictly excluded. |
| `SEO-05` | Product domain migration (`intabpdf.pages.dev` → `pdf.intabtools.in`) & loop-free Cloudflare **Bulk Redirects** (`Include subdomains` UNCHECKED so `testing` never redirects) | **Ready for owner deployment** | Strict allow-listed `resolveSiteOrigin()` wired via `VITE_SITE_ORIGIN=https://pdf.intabtools.in` (`ZERO_LEAKS_MIGRATED`, `22` pages, `"url":"https://intabtools.in/"`); execute Bulk Redirects only after owner approves. |
| `SEO-06` | Google Search Console & Bing Webmaster Tools property verification, sitemap submission & canonical monitoring | **Awaiting owner action** | No sitemap submission or verification claimed without external account evidence. |
| `SEO-07` | External distribution & legitimate backlinks (GitHub topics, AlternativeTo, `awesome-privacy`, IzzyOnDroid using `fastlane/`, Flathub post-2.5.0) | **Awaiting owner action** | Materials ready in `distribution-readiness.md`; no automated/paid submissions. |
| `SEO-08` | Indexing, impressions, CTR, canonical selection & field Core Web Vitals (CrUX) monitoring | **Ongoing post-release maintenance** | Zero client-side tracking; aggregate GSC/Bing/optional Cloudflare counts only. |
| `REL-01` | Production PDF Editor activation across **web, Windows, Linux, and Android** for 2.5.0 (incl. `/editor` metadata, sitemap, internal links, `seo-audit.test.ts` update) | **Implemented — ready for release** | Enabled by default in `src/config/features.ts` (`VITE_ENABLE_EDITOR !== 'false'`), Viewer handoff un-gated in `src/App.tsx:214`, `worker: { format: 'es' }` keeps `pdfWorker` small (`575 KB` vs `20.3 MB`), preview deployments forced `noindex` via `prerender.tsx`, `scripts/test-csp-runtime.mjs` passed on all 23 public pages. |
| `REL-02` | Live production SEO verification after `testing` → `main` release | **Release-blocking** (for 2.5.0) | Verify HTTP 200, canonicals, `sitemap.xml`, `robots.txt`, `social-card.png`, `404.html`, CSP, and absence of `noindex` on production. |
| `REL-03` | Deferred GitHub Actions CI failures & unhandled errors | **Resolved locally** | Fixed missing `Menu`/`nativeTheme`/`isMinimized`/`restore`/`focus` mocks in `desktop-security.test.ts`, toast tone args in `viewer-links.test.ts`, and excluded `artifacts/**` in `vitest.config.ts` & `eslint.config.js`. |
| `REL-04` | Remaining application release gates (5 GitHub CI jobs, native Windows installer smoke test, CI release-signed APKs & GPG-signed checksums) | **Release-blocking** (for `v2.5.0`) | Version bumped to `2.5.0` on `testing`; local Linux/Android/web gates passed (`1,455/1,455` automated tests). |
| `ENG-01` | Lightweight installable web app (`manifest.webmanifest` with `any` + `maskable` icons, `standalone` mode, no service worker or custom offline caching) | **Implemented** | Scoped to browser installation only; guaranteed offline use stays with native desktop and Android apps. |
| `SCAN-01` | Scanner algorithm development (`feature/scanner-improvements`, `3bc4cd6`) | **Deferred** | Suspended until after 2.5.0. |

## 5. Deferred Release Blockers (Explicitly Unresolved)

- **GitHub Actions CI failures** previously reported remain **unresolved release blockers** and are intentionally deferred during this SEO research phase.
- **No full regression pass is claimed** on the consolidated application during CP3.
- **Scanner algorithm development** remains deferred on `feature/scanner-improvements` (`3bc4cd6`).
