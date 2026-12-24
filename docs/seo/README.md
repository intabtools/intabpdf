# InTabPDF SEO Strategy & Research (2026-12-24)

**Status:** Research complete, awaiting owner approval before code changes.  
**Product baseline:** InTabPDF `2.4.0` on `testing` (`79f4940`), `main` at `14a88b5`.  
**Primary market focus:** India-first, global-compatible organic search discovery.  
**Constraints:** Preserve React/Vite static prerendering, local-only zero-upload processing, offline desktop/Android support, zero accounts/tracking/ads/AI bloat, no new functional features, and deferred scanner development.

> [!NOTE]
> **Evidence standard:** Every finding is marked **[Verified]** (directly confirmed in repository source, live search results, or official documentation on 2026-12-24) or **[Hypothesis]** (strategic inference or unmeasured demand awaiting Search Console / analytics evidence). **Search volume figures are intentionally marked `Unavailable`** wherever no authoritative free tool provides verified numbers. No traffic, ranking, or volume numbers are fabricated.

## Document Index

1. [Competitor Research Matrix](competitor-research.md) — Global incumbents, India-focused exact-size sites, privacy-first browser-local tools, and open-source/offline desktop competitors.
2. [Keyword & Search-Intent Register](keyword-register.md) — Structured register covering all 13 supported tools, compression targets, alternative queries, Indian English, Hindi, Hinglish, and regional language notes.
3. [India-Specific & Compression Strategy](india-and-compression-strategy.md) — Official UPSC/SSC/NTA/IBPS document limits (JPEG vs. PDF separated), disclaimers, and honest text-preserving vs. image-only compression positioning.
4. [Technical Audit, Content Architecture & Domain Migration](technical-audit-and-migration.md) — Audit of the current prerender/metadata/header/sitemap implementation, URL/content architecture, `intabtools.in` / `pdf.intabtools.in` / `intabpdf.pages.dev` / `intabtools.pages.dev` migration plan, and legitimate distribution channels.

Existing build/deployment reference remains in [../website-seo.md](../website-seo.md).

## Prioritized Implementation Roadmap (Awaiting Approval)

| Priority | Phase | Scope | Expected Benefit | Complexity | Risk / Notes |
| --- | --- | --- | --- | --- | --- |
| **P0** | Domain & indexing decision | Confirm ownership of `intabtools.in`, `intabtools.com` (seen in search results), and `intabtools.pages.dev`; decide when to bind `pdf.intabtools.in` and verify properties in Google Search Console & Bing Webmaster Tools. | Consolidates authority under one canonical product host and resolves duplicate/mirror ambiguity. | Low–Medium (manual DNS/GSC) | Requires explicit owner approval; do not modify DNS or redirects prematurely. |
| **P1** | High-impact on-page & social metadata | Refine existing titles/descriptions in `src/web/pages.ts` and `src/web/toolGuides.ts` for actual search intent (e.g., `50 KB`/`100 KB`/`200 KB` compression, zero-upload privacy, honest limitations); add a `1200×630` social share image (`og:image:width`/`height`) alongside the `512×512` logo. | Stronger CTR and snippet clarity on the 15 existing public pages without multiplying URLs. | Low | Must stay strictly aligned with shipped features; no `FAQPage`/`HowTo` rich-result chasing (deprecated by Google). |
| **P2** | Justified compression & hub landing pages | Create a small, genuinely distinct set of prerendered pages: `/compress-pdf-to-100kb`, `/compress-pdf-to-200kb`, `/compress-pdf-to-50kb` (only if backed by real tested guidance and preselected target links), plus `/privacy` (or expanded `/about` linking to verifiable DevTools check) and a concise `/guides/compress-pdf-for-indian-forms` reference page. | Captures high-intent Indian form/exam compression queries with honest expectations rather than doorway pages. | Medium | Each page must offer unique workflows, realistic size caveats, and direct interactive entry—no mass-produced thin clones. |
| **P3** | Alternative & platform discovery pages | Publish 2–3 truthful, verifiable comparison/platform pages (e.g., `/compare/ilovepdf-alternative`, `/download` or `/offline-pdf-app` highlighting Windows/Linux/Android offline apps + Android scanner). | Captures "no upload / offline / free alternative" search intent and routes web visitors to native apps. | Medium | Only cite verifiable competitor facts with review dates; never disparage or fabricate limits. |
| **P4** | Legitimate off-site distribution | Submit InTabPDF to AlternativeTo, open-source/privacy directories, Linux packaging channels (consider Flathub after 2.5.0), and GitHub topic/README optimization; engage authentically in student/privacy communities only when genuinely helpful. | Earned backlinks and branded search demand without spam or paid links. | Low–Medium | Requires human participation; no automated posting or paid links. |
| **P5** | Selective Hindi / Hinglish validation | After Search Console impression data shows real Hindi/Hinglish demand, pilot **one** carefully authored Hindi compression guide/page (`/hi/compress-pdf`) with proper `hreflang` (`en-IN`/`hi-IN`) rather than bulk machine-translating all tools. | Tests regional search traction with low maintenance overhead. | Medium | **Do not launch regional subfolders prematurely** before validating maintenance capacity and native-script rendering. |

## Acceptance Criteria

1. **Zero feature regression:** All existing tool workflows, local-only processing, offline desktop/Android builds, CSP headers, and prerender checks pass (`npm run build`, `node scripts/test-csp-runtime.mjs`, `npm run test:e2e` where affected).
2. **Unique, honest metadata:** Every indexed route has a unique `<title>`, `<meta name="description">`, single `<h1>`, self-referencing HTTPS `<link rel="canonical">`, valid Open Graph/Twitter tags, and accurate JSON-LD with zero fabricated ratings, prices, or deprecated rich-result claims.
3. **No doorway or thin pages:** Every new URL serves a distinct user intent with actionable guidance, verifiable claims, internal links to related tools, and full pre-hydration readable HTML (works with JavaScript disabled).
4. **Clean indexing hygiene:** `sitemap.xml` lists only canonical 200-OK indexable routes; `robots.txt` points to the canonical sitemap; preview builds (`CF_PAGES_BRANCH !== 'main'`) emit both `<meta name="robots" content="noindex">` and `X-Robots-Tag: noindex`; missing routes return real HTTP 404 via `404.html`.
5. **Migration safety:** Before any domain redirect, the new host serves 200 on every route, redirects are single-hop 301s, old verification files stay intact during transition, and legacy redirect host remains reachable for at least 12 months.
6. **Zero tracking bloat:** No analytics SDKs, cookies, third-party trackers, or ads added.

## Privacy-Preserving Measurement Strategy

Because InTabPDF ships **no client-side analytics, cookies, or telemetry**, organic SEO measurement must stay entirely **server/platform-side and aggregate**:

- **Google Search Console (primary):** Track clicks, impressions, CTR, average position, indexed vs. excluded URLs, canonical selection (declared vs. Google-selected), and field Core Web Vitals once traffic crosses reporting thresholds.
- **Bing Webmaster Tools (secondary):** Import verified property, verify sitemap ingestion, monitor IndexNow/crawl stats if desired (optional, manual).
- **Cloudflare Web Analytics / edge logs (optional, owner decision):** Only aggregate HTTP counts (status codes, bot vs. human trends, top landing paths) if explicitly approved — **do not** add client JS beacons to the app without approval. Note that the current `Referrer-Policy: no-referrer` header in `public/_headers` prioritizes user privacy over referrer attribution on outbound links; keep it unless the owner explicitly chooses otherwise.
- **GitHub & release downloads:** Track organic repository stars, release APK/installer download counts, and community referrals separately from search traffic.

## Key Sources & Research Dates (All Verified 2026-12-24)

- Repository source: `src/web/pages.ts`, `src/web/toolGuides.ts`, `scripts/prerender.tsx`, `public/_headers`, `public/google26ce2f5d2d180e2e.html`, `src/tools/toolDefinitions.ts`, `src/tools/modules/compress/compressConfig.ts`, `src/App.tsx`, `docs/website-seo.md`.
- Google Search Central: Site move with URL changes, Change of Address tool, FAQPage/HowTo deprecation (Aug 2023 restriction; May 7, 2026 full FAQ rich-result deprecation).
- Official Indian exam portals surfaced in search results: `upsconline.nic.in`, `upsc.gov.in`, `nta.ac.in`, `ibps.in` (exact notification checks must be re-verified per exam cycle before publishing any page).
- Competitor public pages surfaced in search results: `ilovepdf.com`, `smallpdf.com`, `adobe.com`, `pdf24.org`, `sejda.com`, `pdf2go.com`, `pdfcandy.com`, `pdfgear.com`, `xodo.com`, `sodapdf.com`, `online2pdf.com`, `freeconvert.com`, `cloudconvert.com`, `toolvala.in`, `toollab.in`, `pdfcourt.com`, `11zon.com`, `filetoolz.in`, `pi7.org`, `edesy.in`, `bentopdf` / `itsfoss.com`, `offlinepdfy.com`, `filegap.app`, `github.com/Stirling-Tools/Stirling-PDF`, `alternativeto.net`.
