# Domain Migration & Cloudflare Testing Editor Guide (2026-12-24)

## 1. Intended Domain Map

| Hostname | Role | Indexing Policy | Redirect Target |
| --- | --- | --- | --- |
| `https://intabtools.in/` | Parent organization (`InTab Tools`) umbrella site | Indexable (once live & verified) | None (canonical org host) |
| `https://pdf.intabtools.in/` | Canonical product host (`InTabPDF`) | Indexable (production `main` only) | None (canonical product host) |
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
   - Verify production (`main`): `/editor` returns HTTP `200`, is indexable (`index,follow`, no `X-Robots-Tag: noindex`), and is listed in `sitemap.xml` (23 URLs).
   - Verify preview (`testing`): `/editor` returns HTTP `200` with both `X-Robots-Tag: noindex` and `<meta name="robots" content="noindex">`, and is excluded from `sitemap.xml` (22 URLs).

## 3. Production migration completed in December 2026

The owner set `VITE_SITE_ORIGIN=https://pdf.intabtools.in` under Workers & Pages → intabpdf → Settings → Variables and Secrets → Production and redeployed `main`. Use the exact HTTPS origin without a trailing slash. Unset or unrecognized values fall back to the legacy host. Preview builds retain their branch-based indexing protections.

The active Cloudflare Bulk Redirect sends `intabpdf.pages.dev` to `https://pdf.intabtools.in` with HTTP 301. **Subpath matching**, **Preserve path suffix** and **Preserve query string** are enabled. **Include subdomains** is disabled so branch and hash preview hosts remain separate. Keep this redirect in place for at least a year.

The owner verified the homepage and Merge PDF canonicals, all 23 sitemap entries, the robots.txt sitemap declaration, path and query preservation, and the testing noindex header. Search Console live inspection confirmed crawling and indexing are allowed and the declared canonical is correct. Indexing was requested. Google's selected canonical is pending.

Run the metadata checks in both configurations after changing the build settings.

```sh
env -u VITE_SITE_ORIGIN node_modules/.bin/vitest run src/core/seo*.test.ts
VITE_SITE_ORIGIN=https://pdf.intabtools.in node_modules/.bin/vitest run src/core/seo*.test.ts
```
