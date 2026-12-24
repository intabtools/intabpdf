# Technical SEO Audit, Content Architecture & Domain Migration (2026-12-24)

## 1. Technical SEO Audit of Current Implementation **[Verified in Source]**

| Area | Current State | Assessment | Action Needed |
| --- | --- | --- | --- |
| **Prerendering** (`scripts/prerender.tsx`) | React `prerender()` with `progressiveChunkSize: Infinity`, fresh `MemoryRouter` per URL, writes flat HTML for 15 public routes (`/`, `/about`, 13 `/tool/<id>`). Fails build if `<h1>` missing or `<script` leaks into body. | **Strong.** Clean static HTML readable with JS disabled. | Keep as-is. Add new routes only through `publicPages()`. |
| **Titles & descriptions** (`src/web/pages.ts`) | Unique title (`<page.title ?? heading> \| InTabPDF`) and description per route; hydrated via `updateHead(path)` ignoring query/fragment/state. | **Good baseline.** Titles can be sharper for high-intent searches (e.g., target-size compression, zero-upload privacy). | Refine copy in P1. |
| **Canonical URLs** | Self-referencing HTTPS extensionless canonicals (`origin = 'https://intabpdf.pages.dev'`); root has trailing slash only. | **Correct** for current Pages host; pending migration to `https://pdf.intabtools.in`. | Migrate atomically with redirects (P0). |
| **Structured data (JSON-LD)** | `@graph` with `WebPage`, `WebSite` + `WebApplication` (MIT license, free, `featureList` from available tools) on `/`, `BreadcrumbList` on subpages, separate `Organization` (`InTab Tools`). Omits ratings/prices/`FAQPage`/`HowTo`. | **Very smart.** Google deprecated `HowTo` (2023) and **fully deprecated `FAQPage` rich results for all sites on May 7, 2026** (no penalty if omitted). | Add verified `url` to `Organization` (`https://intabtools.in`) and align `@id` once ownership is verified. |
| **Open Graph / Social cards** | `og:type`, `og:site_name`, `og:url`, `og:title`, `og:description`, `og:image` (`512×512` `intabpdf.png`), `twitter:card: summary`. | **Good**, minor opportunity to improve link previews on WhatsApp/X/Reddit. | Optionally add `1200×630` card + `og:image:width`/`height` in P1. |
| **Sitemap & `robots.txt`** | Auto-generated from `publicPages()`; allows all; points to `https://intabpdf.pages.dev/sitemap.xml`. | **Clean.** No viewer/query/preview URLs included. | Update origin during domain migration. |
| **HTTP status, redirects & 404** | `dist/_redirects` adds 301 for `/viewer`, `/viewer/`, `/home`, `/home/` → `/` and trailing-slash → clean URL. `dist/404.html` prevents SPA soft-404 fallback. | **Strong.** | Verify edge responses directly on Cloudflare Pages after any deploy. |
| **Preview indexing protection** | `CF_PAGES_BRANCH !== 'main'` emits both `<meta name="robots" content="noindex">` AND `X-Robots-Tag: noindex`. | **Strong.** | Preserve. |
| **Caching & security headers** (`public/_headers`) | Strict CSP, `nosniff`, `DENY`, `Permissions-Policy`, `/assets/*` immutable 1 year, HTML revalidatable. | **Strong.** `Referrer-Policy: no-referrer` is great for privacy (note: omits referrer attribution on outbound links). | Preserve `no-referrer` unless owner chooses otherwise. |
| **Google verification file** | `public/google26ce2f5d2d180e2e.html` already exists. | **Present.** | Retain during migration. |
| **Production Editor indexing** (`src/App.tsx`) | `EditorPage` is gated by `import.meta.env.DEV` — **not shipped or indexed in production web builds**. | **Consistent.** `/editor` is absent from `publicPages()` and `sitemap.xml` and returns 404. | Keep out of SEO until production Editor availability is explicitly approved. |
| **Tool guides** (`src/web/toolGuides.ts`) | Lazy-loaded, 3 steps + 2 native `<details>` questions per tool, rendered below related links on empty tools. | **Good.** Lightweight and accessible with JS disabled. | Expand carefully where genuinely helpful (especially `compress`, `images-to-pdf`, `protect`, `unlock`). |
| **Core Web Vitals / performance** | Lightweight static HTML, eager `HomePage`, lazy tool modules, `theme-init.js` prevents dark-mode flash. Field CrUX data unavailable until traffic grows. | **Good foundation.** | Monitor via Search Console CrUX once live traffic accumulates. |

## 1B. Search Quality, Core Web Vitals, AI Overviews & International Standards **[Verified 2026-12-24]**

- **Core Web Vitals thresholds** (75th percentile field CrUX data): **LCP ≤ 2.5 s** (good; > 4.0 s poor), **INP ≤ 200 ms** (good; > 500 ms poor; replaced FID in 2024), **CLS ≤ 0.1** (good; > 0.25 poor). Keep `HomePage` lightweight, lazy-load heavy tool/Editor bundles, set explicit `width`/`height` on images/icons, and avoid shifting above-the-fold dropzones.
- **Google AI Overviews (AIO):** No special "AI SEO" file or hidden markup is required. Clear `<h2>`/`<h3>` hierarchies, scannable HTML summary tables, bulleted steps, explicit trade-offs, up-to-date review dates, and crawlable indexable HTML maximize citability via Google's core RAG/grounding systems.
- **Helpful Content, Spam Policies & E-E-A-T:** Google folded the standalone Helpful Content System into core ranking systems. Avoid **Doorway Pages** (intermediate thin pages funneling to the same tool) and **Scaled Content Abuse** (mass-generated near-identical KB pages). Demonstrate **Experience, Expertise, Authoritativeness, and Trust** via verifiable first-hand benchmarks (reproducible synthetic PDFs), clear ownership (`InTab Tools`), transparent limitations, and open-source MIT code.
- **`hreflang` rules (for future P6 regional pilots only):** Reciprocal links required (A → B and B → A), self-referencing tag on every variant, valid ISO 639-1 / ISO 3166-1 codes (`en-IN`, `hi-IN`), plus `x-default` fallback.

## 2. Content & URL Architecture (Proposed — No Thin Doorway Pages)

- **Existing 15 routes (keep URLs stable):** `/`, `/about`, and all 13 `/tool/<id>` routes.
- **P2 High-value additions (only with distinct real content & interactive entry):**
  - `/compress-pdf-to-50kb`, `/compress-pdf-to-100kb`, `/compress-pdf-to-200kb` — Each documents *realistic* single-page vs. multi-page expectations, reproducible synthetic before/after examples, readability tips, and launches `CompressTool` with the target pre-set (or links cleanly to `/tool/compress`). **Do not** create 20 near-identical pages for every KB value (`15kb`, `25kb`, `30kb`, `40kb`, etc.).
  - `/guides/compress-pdf-for-indian-forms` — Unified, honest reference covering UPSC/SSC/NTA/IBPS PDF vs. JPG distinctions, mobile scanning workflow, and privacy guidance with internal links to `Compress`, `Images to PDF`, `Merge`, `Split`, `Protect`, and `Unlock`.
- **P3 Comparison & platform pages:**
  - `/compare/ilovepdf-alternative` (or a single `/alternatives` comparison table covering iLovePDF, Smallpdf, PDF24, Adobe Acrobat with dated, verified facts)
  - `/download` — Dedicated desktop (Windows/Linux) + Android offline app page (highlighting the native Viewer & Android camera scanner; **do not** advertise web Editor until enabled in production).
- **Internal linking rule:** Every guide links contextually to 2–4 relevant tools; tool pages link cleanly to related tools and relevant guides without cluttering the working tool UI.

## 3. Domain Relationship & Migration Plan

Observed domains in live search results on **2026-12-24**:
- **`intabtools.in`** — **[Verified live]** Student-run InTab Tools umbrella site (privacy-first browser utilities).
- **`pdf.intabtools.in`** — Target canonical custom subdomain for InTabPDF.
- **`intabpdf.pages.dev`** — Current canonical origin in `src/web/pages.ts`.
- **`intabtools.pages.dev`** — Legacy/preview Pages alias (confirm whether still active and whether it serves duplicate content).
- **`intabtools.com`** — **[UNVERIFIED THIRD-PARTY DOMAIN]** Appeared in web search results describing "In-Tab Tools" client-side utilities. Per owner direction, **treat as an unverified third-party domain**: do **not** claim ownership, do **not** add to `sameAs`, and do **not** link or redirect to it.

### Safe Migration Sequence (Pending Explicit Approval)

1. **Audit & verify properties:** Confirm control of `intabtools.in`, `pdf.intabtools.in`, `intabpdf.pages.dev`, and `intabtools.pages.dev` in Google Search Console (and Bing Webmaster Tools). Keep `public/google26ce2f5d2d180e2e.html` untouched.
2. **Bind `pdf.intabtools.in` on Cloudflare Pages:** Verify DNS + TLS and confirm HTTP 200 on all 15 clean URLs, `robots.txt`, `sitemap.xml`, `404.html`, CSP headers, and preview `noindex` *before* changing canonical signals.
3. **Update `origin` atomically:** Switch `origin` in `src/web/pages.ts` to `https://pdf.intabtools.in`, add `url: 'https://intabtools.in'` to `organization` once verified, link reciprocally between `intabtools.in` and `pdf.intabtools.in`, regenerate HTML/sitemap/robots, and run `npm run build` + `node scripts/test-csp-runtime.mjs`.
4. **Apply loop-free single-hop 301 redirects via Cloudflare Bulk Redirects:**
   - **Important:** Do **not** use a catch-all `_redirects` rule or naive host-blind Redirect Rule (which can loop your custom domain back onto itself).
   - In **Cloudflare Account Home → Bulk Redirects**, create a **Bulk Redirect List**:
     - Source URL: `intabpdf.pages.dev`
     - Target URL: `https://pdf.intabtools.in`
     - Status Code: **`301`**
     - Enable: **Preserve query string**, **Subpath matching**, **Preserve path suffix**.
   - Create and deploy the matching **Bulk Redirect Rule**. Because matching targets the `intabpdf.pages.dev` hostname strictly, requests already arriving on `pdf.intabtools.in` bypass the rule with zero redirect loops.
   - Keep `intabpdf.pages.dev` reachable for redirects for **at least 12 months** per Google's site-move guidance. Ensure `intabtools.pages.dev` either redirects via its own Bulk Redirect to `intabtools.in` or emits `noindex`.
5. **Submit & monitor:** Submit `https://pdf.intabtools.in/sitemap.xml` in Search Console & Bing, run URL Inspection on representative routes, use Change of Address (valid for domain/subdomain moves, *not* HTTP→HTTPS or path moves), and monitor coverage and declared vs. selected canonicals.

## 4. Legitimate Authority & Distribution Opportunities (Verified Submission Criteria)

- **GitHub discoverability:** Curate concise repo topics (`pdf`, `privacy`, `offline`, `local-first`, `open-source`, `pdf-compressor`, `electron`, `android`, `mit-license`), add a clear live link to the canonical domain, and keep README screenshots/release notes current.
- **AlternativeTo:** Free "Add a Product" listing mapping InTabPDF as an MIT, offline/zero-upload alternative to Adobe Acrobat, iLovePDF, Smallpdf, PDF24, and Sejda.
- **`awesome-privacy` (GitHub PR):** Strong fit — requires OSI/FSF license, updates within 12 months, privacy-respecting local processing, transparent ownership/funding, and **strictly human-written PR descriptions** (anti-AI policy).
- **`awesome-selfhosted`:** Note eligibility caveat — strictly targets self-hostable network/server apps (like Docker containers). Static client-side web toolkits usually belong in `awesome-privacy` instead unless a self-hostable image is offered.
- **IzzyOnDroid (Android):** High-value fast path — allows **pre-compiled APKs from GitHub Releases** (no in-app self-updater bypassing store oversight). **Existing asset ready:** `fastlane/metadata/android/en-US/` is already present in this repo (`title.txt`, `short_description.txt`, `full_description.txt`, `images`, `changelogs`).
- **F-Droid (Android):** Stricter long-term option — requires 100% FLOSS reproducible source build on F-Droid servers with zero proprietary binaries/Play Services/non-free toolchains.
- **Flathub (Linux desktop):** Post-2.5.0 option — requires a Flatpak manifest (`org.intabtools.intabpdf.yml`), AppStream `.metainfo.xml`, icons, and screenshots.
- **Privacy & student communities:** Genuine technical write-ups (e.g., browser worker + `pdf-lib`/`PDF.js` zero-upload verification in DevTools) and helpful non-spammy answers to real student form-prep questions.
