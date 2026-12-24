# Domain Migration & Cloudflare Testing Editor Guide (2026-12-24)

## 1. Intended Domain Map

| Hostname | Role | Indexing Policy | Redirect Target |
| --- | --- | --- | --- |
| `https://intabtools.in/` | Parent organization (`InTab Tools`) umbrella site | Indexable (once live & verified) | None (canonical org host) |
| `https://pdf.intabtools.in/` | Target canonical product host (`InTabPDF`) | Indexable (production `main` only) | None (canonical product host) |
| `https://intabpdf.pages.dev/` | Legacy production Cloudflare Pages host | Redirect 301 → `pdf.intabtools.in` | `https://pdf.intabtools.in` (single-hop Bulk Redirect, ≥ 12 months) |
| `https://intabtools.pages.dev/` | Legacy organization Pages host | Redirect 301 → `intabtools.in` OR `noindex` | `https://intabtools.in` (confirm ownership first) |
| `https://testing.intabpdf.pages.dev/` | Testing / preview deployment (`testing` branch) | **ALWAYS `noindex` (`meta` + `X-Robots-Tag: noindex`)** | **NEVER redirect to production** |
| `https://intabtools.com/` | **Unverified third-party domain** | N/A | **NEVER link, redirect, or reference in `sameAs`** |

## 2. Exact Cloudflare Pages Testing Editor Activation Instructions

Why the Editor was missing from `https://testing.intabpdf.pages.dev`:
- `vite.config.ts` compiles `'import.meta.env.DEV': 'false'` during every `vite build`.
- Cloudflare Pages' `testing` branch build runs `npm run build` (production-mode Vite build), so all old `import.meta.env.DEV` Editor gates tree-shook the Editor out.

**2.5.0 release update (`src/config/features.ts`):**
- `EDITOR_ENABLED = import.meta.env.VITE_ENABLE_EDITOR !== 'false'` (enabled by default across production web, Windows, Linux, and Android unless explicitly opted out).
- `PUBLIC_EDITOR_ENABLED = EDITOR_ENABLED && import.meta.env.VITE_INDEX_EDITOR !== 'false'` (production `main` indexes `/editor`; `scripts/prerender.tsx` still forces `noindex` and excludes `/editor` from `sitemap.xml` on every preview branch where `CF_PAGES_BRANCH !== 'main'`).
- Unrelated dev tools (`WebShell` App/Desktop view switcher, `AppHeader`/`StatusBar` dev switchers, `isScreenEnabled('viewer', 'web')`) remain strictly on `import.meta.env.DEV`.

**Cloudflare Pages Dashboard steps (DO NOT run automatically; manual owner action):**
1. Open **Cloudflare Dashboard → Workers & Pages → `intabpdf` → Settings → Variables and Secrets**.
2. Under **Preview** (NOT Production!):
   - Add variable: **`VITE_ENABLE_EDITOR`** = **`true`**
   - **DO NOT** set `VITE_INDEX_EDITOR` in Preview or Production.
   - **DO NOT** set `NODE_ENV=development` (keeps React/Vite in full optimized production mode).
3. **Important Cloudflare scoping caveat:** Cloudflare Pages Preview environment variables apply to **all** preview branches, not just `testing`. To keep non-`testing` PR previews without the Editor, use a tiny branch-conditional build command in Pages Preview settings instead:
   ```sh
   if [ "$CF_PAGES_BRANCH" = "testing" ]; then VITE_ENABLE_EDITOR=true npm run build; else npm run build; fi
   ```
   *(If you prefer the simple `VITE_ENABLE_EDITOR=true` Preview variable, all preview branches get the Editor, and **all** preview branches remain protected by `meta name="robots" content="noindex"` + `X-Robots-Tag: noindex` because `CF_PAGES_BRANCH !== 'main'`.)*
4. Trigger a **Retry deployment / new push** on the `testing` branch (environment variables take effect only on a new build).
5. Verify on `https://testing.intabpdf.pages.dev/editor`:
   - HTTP 200, loads PDF Editor cleanly.
   - Response header includes `X-Robots-Tag: noindex` AND HTML includes `<meta name="robots" content="noindex">`.
   - `sitemap.xml` does **NOT** contain `/editor`.
   - Verify production (`main`) has **no** `VITE_ENABLE_EDITOR` variable and `/editor` returns HTTP 404.

## 3. Loop-Free & Testing-Safe Production Domain Migration Sequence

*(Do NOT execute without explicit owner approval.)*

1. **Verify ownership:** Confirm control of `intabtools.in`, `pdf.intabtools.in`, `intabpdf.pages.dev`, and `intabtools.pages.dev` in Google Search Console and Bing Webmaster Tools. Preserve `public/google26ce2f5d2d180e2e.html`.
2. **Bind custom domain on Cloudflare Pages:** Add `pdf.intabtools.in` under **Custom domains**; confirm active DNS (CNAME) and TLS certificate; verify HTTP 200 on every clean URL, `robots.txt`, `sitemap.xml`, `social-card.png`, `favicon-48x48.png`, `404.html`, and strict CSP headers **before** switching canonicals.
3. **Atomic source switch (`feature/seo` → `testing` → `main`):**
   - Update `origin` in `src/web/pages.ts` from `'https://intabpdf.pages.dev'` to `'https://pdf.intabtools.in'`.
   - Update `organization['@id']` to `'https://intabtools.in/#organization'` and add `url: 'https://intabtools.in/'` (confirm `intabtools.in` links reciprocally to `pdf.intabtools.in`).
   - Update `src/core/seo-audit.test.ts` (currently enforces `origin === 'https://intabpdf.pages.dev'` and blocks `intabtools.in`).
   - Run `npm run build` and `node scripts/test-csp-runtime.mjs`.
4. **Configure Cloudflare Bulk Redirects (loop-free & testing-safe):**
   - **Account Home → Bulk Redirects → Create Bulk Redirect List**:
     - Source URL: **`intabpdf.pages.dev`** *(exact hostname match — **does NOT match `testing.intabpdf.pages.dev`**!)*
     - Target URL: **`https://pdf.intabtools.in`**
     - Status Code: **`301`**
     - Check: **Preserve query string**, **Subpath matching**, **Preserve path suffix**.
     - **Leave "Include subdomains" UNCHECKED** — checking it would accidentally redirect `testing.intabpdf.pages.dev` to production!
   - Create and deploy the matching **Bulk Redirect Rule**.
   - Keep `intabpdf.pages.dev` active for redirects for **at least 12 months** (Google Site Move guidance).
5. **PWA, service worker & installed app implications:**
   - Because InTabPDF currently ships **no forced precaching service worker** on ordinary web visits, changing hostnames causes zero stale-SW traps for web visitors.
   - Installed **Windows / Linux / Android** apps load bundled local assets and do **not** depend on `intabpdf.pages.dev` for offline operation.
   - Users who added `intabpdf.pages.dev` as a browser home-screen shortcut will follow the 301 to `pdf.intabtools.in` and can re-pin the new host if desired.
6. **Submit & monitor:** Add `https://pdf.intabtools.in/sitemap.xml` in Search Console & Bing, run Change of Address from `intabpdf.pages.dev` → `pdf.intabtools.in` (valid for domain/subdomain moves), and monitor declared vs. Google-selected canonicals, crawl errors, and `testing.intabpdf.pages.dev` exclusion.
