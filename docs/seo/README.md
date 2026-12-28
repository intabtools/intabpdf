# InTabPDF SEO Strategy & Research (2026-12-24)

> [!IMPORTANT]
> **Post-release status (v2.5.0 published at `556e3ec`):** Documents in this folder preserve the CP1–CP3 research created against the `2.4.0` baseline (when `/editor` was gated behind `import.meta.env.DEV`). **InTabPDF `v2.5.0` is now published** (`main` / `testing` / tag `v2.5.0` at `556e3ec`): CI passed (`5/5` jobs on `main` and `testing`), Release packaging passed (`4/4` jobs, `11/11` assets with verified SHA-256 checksums, GPG signature, and Android v2 signing certs), `/editor` is live and indexed across all **23** production URLs on `intabpdf.pages.dev`, and `testing.intabpdf.pages.dev` remains protected by both `meta` and `X-Robots-Tag: noindex`. `pdf.intabtools.in` is already bound and serving `200` with legacy `intabpdf.pages.dev` canonicals (awaiting owner-approved canonical cutover + Cloudflare Bulk Redirects + GSC/Bing verification). See [reconciliation-and-roadmap.md](reconciliation-and-roadmap.md) and [../website-seo.md](../website-seo.md) for current authoritative status.

**Status:** Historical research preserved; SEO implementation shipped in `v2.5.0`. Canonical cutover (`pdf.intabtools.in`), Cloudflare Bulk Redirects, and Search Console/Bing submissions remain pending owner approval.
**Historical research baseline (CP1–CP3):** InTabPDF `2.4.0` on `testing` (`79f4940`), `main` at `14a88b5`, `feature/scanner-improvements` (`3bc4cd6`, intentionally suspended).
**Primary market focus:** India-first, global-compatible organic search discovery (including future PDF Editor indexing strategy once released).
**Constraints:** Preserve React/Vite static prerendering, local-only zero-upload processing, offline desktop/Android support, zero accounts/tracking/ads/AI bloat, no new functional features, preserve the PDF Editor `import.meta.env.DEV` production gate until explicit release approval, and keep scanner development deferred.

> [!NOTE]
> **Evidence standard:** Every finding is marked **[Verified]** (directly confirmed in repository source, live search results, or official documentation on 2026-12-24) or **[Hypothesis]** (strategic inference or unmeasured demand awaiting Search Console / analytics evidence). **Search volume figures are intentionally marked `Unavailable`** wherever no authoritative free tool provides verified numbers. No traffic, ranking, or volume numbers are fabricated.

> [!CAUTION]
> **Third-party domain boundary:** **`intabtools.com`** appeared in search results describing "In-Tab Tools" client-side utilities. Per owner guidance, treat **`intabtools.com` as an unverified third-party domain** — never assert ownership, never add `sameAs`, and never cross-link or redirect to it.

## Document Index

1. [Master Reconciliation & Consolidated Roadmap](reconciliation-and-roadmap.md) — Coverage matrix against master directive + Editor amendment, evidence quality audit, separated implementation/deployment/migration/distribution/measurement tracks, owner decisions, and deferred CI release blockers.
2. [Reproducible Compression Benchmarks](compression-benchmarks.md) — Real Chromium synthetic fixture bytes across text and scan-style PDFs (`Recommended`, `Smaller file`, `200 KB`, `100 KB`, `50 KB`).
3. [Domain Migration & Cloudflare Testing Editor Guide](domain-migration-and-testing-flag.md) — Exact Cloudflare Preview `VITE_ENABLE_EDITOR=true` instructions, loop-free & testing-safe **Bulk Redirects**, and PWA/SW implications.
4. [External Distribution Readiness](distribution-readiness.md) — Draft copy & eligibility checklist for GitHub, AlternativeTo, `awesome-privacy`, IzzyOnDroid (reusing `fastlane/`), Obtainium, F-Droid, and Flathub.
5. [Measurement & Maintenance Framework](measurement-and-maintenance.md) — Zero-tracking Search Console, Bing, Cloudflare aggregate logs, and semi-annual maintenance schedule.
6. [Competitor Research Matrix](competitor-research.md) — Global incumbents, PDF Editor competitors, India-focused exact-size & regional sites, privacy-first browser-local tools, open-source/offline peers, and verified URL/H1/UX patterns.
7. [Keyword & Search-Intent Register](keyword-register.md) + **[keywords.csv](keywords.csv)** — **1,088 deduplicated machine-readable entries** covering all 13 available tools, gated PDF Editor (`135` gated = `134` `tool_id=editor` + `1` `KW-0012` branded), brand variations, privacy/offline/FOSS/platform combinations, compression targets, alternatives, troubleshooting, English, Indian English, Hindi, Hinglish, and regional transliterations.
8. [Brand & Entity SEO Strategy](brand-and-entity-seo.md) — Canonical naming (`InTabPDF` / `InTab PDF` / `InTab Tools`), entity graph, `sameAs`, logo/favicon rules, and strict exclusion of unverified third-party `intabtools.com`.
9. [Google Sitelinks & Search Appearance](search-appearance-and-sitelinks.md) — Organic sitelinks, site name, favicon (`48×48+`), titles/snippets, breadcrumbs, featured snippets/AI Overviews, deprecated Sitelinks Search Box (Nov 21, 2024) & `FAQPage` (May 7, 2026), and ideal sitelink hierarchy.
10. [Complete Proposed Content Architecture](content-architecture.md) — Full URL plan evaluating every compression target individually and anti-cannibalization rules.
11. [India-Specific & Compression Strategy](india-and-compression-strategy.md) — Official UPSC, SSC, NTA (NEET/JEE/CUET), IBPS, GATE, RRB/Indian Railways, PAN, and DigiLocker limits (JPEG vs. PDF separated), disclaimers, and honest text-preserving vs. image-only compression positioning.
12. [PDF Editor SEO & Future Indexing Strategy](editor-seo-strategy.md) — Source-grounded audit of shipped Editor capabilities & limits, honest overlay-editor positioning, Editor competitor matrix, feature-gate discipline, and post-release metadata/JSON-LD/sitemap/internal-link spec.
13. [Technical Audit, Content Architecture, Domain Migration & Distribution](technical-audit-and-migration.md) — Initial source audit, CWV/AIO/E-E-A-T/Spam Policy compliance, and baseline migration checklist.

Existing build/deployment reference remains in [../website-seo.md](../website-seo.md).

## Research Checkpoints

| Checkpoint | Status | Summary |
| --- | --- | --- |
| **CP1** (`4342667`) | Committed | Initial 5-document research suite, 13-tool keyword register, UPSC/SSC/NTA/IBPS overview, technical SEO audit. |
| **CP2** | Folded into CP3 | Fixed `README.md` trailing whitespace; treated `intabtools.com` as unverified third-party; added Editor strategy, expanded Indian portals, regional transliterations, Cloudflare Bulk Redirects, CWV/AIO/E-E-A-T/Spam rules, and directory criteria. |
| **CP3** (working tree) | Ready for owner approval | Added **1,088-row `keywords.csv`**, dedicated Brand & Entity SEO, Sitelinks & Search Appearance (incl. Sitelinks Search Box Nov 2024 deprecation & `48×48+` favicon fallback gap), full Content Architecture evaluating every compression size individually, Master Directive Reconciliation & separated Roadmap (Tracks A–E), Editor post-release JSON-LD/sitemap/link spec, and recorded deferred GitHub Actions CI failures as unresolved release blockers. |

## Prioritized Implementation Roadmap *(Provisional Summary — See [reconciliation-and-roadmap.md](reconciliation-and-roadmap.md) for Authoritative Tracks A–E)*

| Priority | Phase | Scope | Expected Benefit | Complexity | Risk / Notes |
| --- | --- | --- | --- | --- | --- |
| **P0** | Domain & indexing foundation | Confirm ownership of `intabtools.in` and `intabtools.pages.dev` (leaving `intabtools.com` strictly separate); bind `pdf.intabtools.in` on Cloudflare Pages; configure loop-free **Bulk Redirects**; verify properties in Google Search Console & Bing Webmaster Tools. | Consolidates authority under one canonical product host with zero redirect loops. | Low–Medium (manual DNS/GSC) | Requires explicit owner approval; do not modify DNS or redirects prematurely. |
| **P1** | High-impact on-page & social metadata | Refine titles/descriptions/H1 alignment in `src/web/pages.ts` and `src/web/toolGuides.ts` for actual search intent (`50/100/200 KB`, zero-upload privacy, honest limitations); add a `1200×630` social share image (`og:image:width`/`height`) alongside the `512×512` logo; add verifiable DevTools zero-upload check to `/about`. | Stronger CTR, snippet clarity, and trust across all 15 existing public pages. | Low | Strictly aligned with shipped features; no deprecated `FAQPage`/`HowTo` rich-result chasing. |
| **P2** | Justified compression & Indian-forms pages | Create distinct prerendered pages: `/compress-pdf-to-50kb`, `/compress-pdf-to-100kb`, `/compress-pdf-to-200kb` (with reproducible synthetic before/after examples and direct target links), plus `/guides/compress-pdf-for-indian-forms`. | Captures high-intent Indian form/exam compression searches with truthful caveats instead of doorway pages. | Medium | Must pass Google Helpful Content / Doorway Pages quality bar; zero mass-produced KB clones. |
| **P3** | Alternative & platform discovery pages | Publish truthful, dated comparison/platform pages (`/alternatives` or `/compare/ilovepdf-alternative`, `/download` covering Windows/Linux/Android offline apps + Android scanner). | Captures "no upload / offline / free alternative" search intent and routes web visitors to native apps. | Medium | Only cite verifiable competitor facts with dates; never disparage or advertise web Editor before release. |
| **P4** | Legitimate off-site distribution | Optimize GitHub topics/README and `fastlane/metadata/android/en-US/`; submit to **AlternativeTo**, **awesome-privacy** (human-written PR), **IzzyOnDroid** (uses GitHub Release APKs + Fastlane metadata), and evaluate **Flathub** / **F-Droid** post-2.5.0. | Earned backlinks, software-directory authority, and branded search demand without spam or paid links. | Low–Medium | Human participation required; respect each directory's anti-AI/FOSS rules. |
| **P5** | PDF Editor SEO launch *(gated)* | **Blocked until explicit owner release approval.** Once Editor leaves `import.meta.env.DEV`, publish prerendered `/editor` (or `/tool/editor`) using [editor-seo-strategy.md](editor-seo-strategy.md) checklist, honest overlay-editor copy, `16 MiB` / `50 page` limit disclosures, and Viewer/tool internal links. | Captures massive high-intent "free PDF editor no upload" demand without breaking production gating. | Medium | **Do not enable, expose, or index `/editor` before release approval.** |
| **P6** | Selective Hindi / Hinglish & regional pilot | After Search Console impression data proves real demand, pilot **one** carefully authored Hinglish/Hindi compression guide (`/hi/compress-pdf`) with reciprocal `hreflang` (`en-IN` / `hi-IN` / `x-default`). | Validates regional search demand with bounded maintenance cost. | Medium | Do not launch bulk machine-translated subfolders (`/bn/`, `/ta/`, `/te/`, `/mr/`). |

## Acceptance Criteria

1. **Zero feature regression:** Existing tool workflows, local-only processing, offline desktop/Android builds, Editor `import.meta.env.DEV` gate, CSP headers, and prerender checks pass (`npm run build`, `node scripts/test-csp-runtime.mjs`, `npm run test:e2e` where affected).
2. **Unique, honest metadata:** Every indexed route has a unique `<title>`, `<meta name="description">`, single `<h1>`, self-referencing HTTPS `<link rel="canonical">`, valid Open Graph/Twitter tags, and accurate JSON-LD with zero fabricated ratings, prices, or deprecated rich-result claims.
3. **No doorway or thin pages:** Every new URL serves a distinct user intent with actionable guidance, verifiable claims, internal links, and readable HTML with JavaScript disabled (compliant with Google's Helpful Content / Scaled Content / Doorway policies).
4. **Core Web Vitals & clean indexing:** Keep LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1 targets in mind for every added page/image; `sitemap.xml` lists only canonical 200-OK indexable routes; preview builds emit both `<meta name="robots" content="noindex">` and `X-Robots-Tag: noindex`; missing routes return real HTTP 404 via `404.html`.
5. **Migration safety:** Before any domain redirect, new host returns 200 on every route, Cloudflare **Bulk Redirects** execute single-hop 301s strictly on `intabpdf.pages.dev`, old verification files remain intact, and the legacy redirect host stays reachable for ≥ 12 months.
6. **Zero tracking bloat:** No analytics SDKs, cookies, third-party trackers, or ads added.

## Privacy-Preserving Measurement Strategy

- **Google Search Console (primary):** Aggregate clicks, impressions, CTR, average position, indexed vs. excluded URLs, declared vs. Google-selected canonicals, and CrUX field Core Web Vitals once traffic meets reporting thresholds.
- **Bing Webmaster Tools (secondary):** Import verified property, verify sitemap ingestion, monitor crawl stats.
- **Cloudflare edge metrics (optional, owner decision):** Aggregate HTTP counts only (status codes, landing paths) — **no client JS beacons** without approval. Preserve `Referrer-Policy: no-referrer` unless owner explicitly chooses otherwise.
- **GitHub & release metrics:** Track organic stars, installer/APK download counts, and directory referrals separately.

## Key Sources & Research Dates (Verified 2026-12-24)

- **Repository source:** `src/web/pages.ts`, `src/web/toolGuides.ts`, `scripts/prerender.tsx`, `public/_headers`, `public/google26ce2f5d2d180e2e.html`, `src/tools/toolDefinitions.ts`, `src/tools/modules/compress/compressConfig.ts`, `src/App.tsx`, `src/editor/EditorPage.tsx`, `src/editor/EditorInspector.tsx`, `src/core/editor/limits.ts`, `src/core/editor/symbols.ts`, `fastlane/metadata/android/en-US/`, `docs/website-seo.md`.
- **Google Search Central:** Site move & Change of Address tool, Core Web Vitals thresholds (`LCP`, `INP`, `CLS`), AI Overviews guidance, `hreflang` rules, Spam Policies (Doorway Pages, Scaled Content Abuse), Helpful Content absorption into core ranking systems, E-E-A-T, `HowTo` deprecation (2023), and **full `FAQPage` rich-result deprecation (May 7, 2026)**.
- **Cloudflare Docs:** Pages custom domains & **Bulk Redirects** for loop-free `*.pages.dev` → custom domain 301 redirects.
- **Indian portals surfaced in search:** `upsconline.nic.in`, `upsc.gov.in`, `nta.ac.in`, `ibps.in`, `iitm.ac.in` (GATE), `s3waas.gov.in` (CUET), `digilocker.gov.in`, plus RRB & PAN documentation (always re-verify latest official notification PDF per cycle before publishing).
- **Competitors & directories surfaced in search:** `ilovepdf.com`, `smallpdf.com`, `adobe.com/in/`, `pdf24.org`, `sejda.com`, `pdf2go.com`, `pdfcandy.com`, `pdfgear.com`, `xodo.com`, `sodapdf.com`, `online2pdf.com`, `freeconvert.com`, `cloudconvert.com`, `pdfescape.com`, `dochub.com`, `simplepdf.com`, `crabpdf.com`, `pdfnotepad.com`, `toolvala.in`, `toollab.in`, `pdfcourt.com`, `11zon.com`, `filetoolz.in`, `pi7.org`, `edesy.in`, `digitoolsmarathi.in`, `desiutils.in`, `offlinepdfy.com`, `filegap.app`, `github.com/Stirling-Tools/Stirling-PDF`, `alternativeto.net`, `awesome-privacy.xyz`, `flathub.org`, `f-droid.org`, `izzyondroid.org`.
