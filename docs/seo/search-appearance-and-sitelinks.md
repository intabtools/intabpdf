# Google Sitelinks & Search Appearance Strategy (2026-12-24)

> [!IMPORTANT]
> **Control & deprecation reality:**
> - **Google alone controls organic sitelinks generation and selection** — no markup, tag, or Search Console toggle can force them.
> - **Do not confuse** organic sitelinks with Google Ads sitelink extensions (paid) or the **deprecated Sitelinks Search Box** (`SearchAction` markup retired globally by Google on **November 21, 2024**).
> - **Deprecated rich results:** `HowTo` rich results were retired in 2023; **`FAQPage` rich results were fully deprecated for all sites on May 7, 2026**. Leaving them out avoids wasted markup (neither causes penalties).

## 1. Search Appearance Elements & Current Status

| Appearance Element | Official Signal / Requirement | InTabPDF Status **[Verified]** | Future Action (Implementation Phase) |
| --- | --- | --- | --- |
| **Organic Sitelinks** | Clear site hierarchy, concise descriptive anchor text, clean canonicals, unique titles/H1s, high-authority branded clicks | Clean nav (`Tools`, `About`, `Source code`) + 13 tool cards on `/` | Strengthen descriptive internal links & add `/download`, `/alternatives`, `/guides/...` hubs so top pages earn clear sitelink hierarchy. |
| **Site Name** | `WebSite` structured data (`name` + `alternateName` + root `url`), `og:site_name`, `<title>` consistency | Present (`InTabPDF` / `InTab PDF`) | Expand `WebSite.alternateName` to `["InTab PDF", "In Tab PDF", "In-Tab PDF"]`; align visible brand copy where appropriate. |
| **Favicon** | Square 1:1, ≥ 8×8 px required, **> 48×48 px recommended** (multiple of 48 px, PNG/ICO/SVG), crawlable by Googlebot-Image on homepage | `public/favicon.svg` only (no PNG fallback in `public/`) | Copy existing `electron/icons/48x48.png` & `256x256.png` (or `192x192`) to `public/` and declare `<link rel="icon" type="image/png" sizes="48x48">` alongside SVG. |
| **Page Titles** | Unique, concise, front-loaded intent, consistent brand suffix (`\| InTabPDF`), avoid keyword stuffing | Unique across all 15 public routes | Refine wording for high-intent privacy + exact-KB queries during P1. |
| **Search Snippets** | Clear `<meta name="description">`, readable opening copy, accurate limits/trade-offs | Unique across all 15 public routes | Highlight zero-upload, free, no-account, and realistic compression expectations. |
| **Breadcrumbs** | `BreadcrumbList` JSON-LD matching visible `.bc` nav | Present on `/about` and all 13 `/tool/*` pages | Extend consistently to any new `/guides/*`, `/compare/*`, `/compress-pdf-to-*`, and future `/editor` routes. |
| **Featured Snippets & AI Overviews** | Scannable `<h2>`/`<h3>` hierarchy, bulleted steps, HTML tables, direct answers, verifiable E-E-A-T, zero hidden markup | Clean 3-step + 2-question guides in `toolGuides.ts` | Add concise comparison tables (e.g., *Preserve text* vs. *Image-only*; PDF vs. JPG exam limits) with review dates. |
| **Social Previews (WhatsApp, X, Reddit, LinkedIn)** | `og:image` with `og:image:width`/`height`, `twitter:card` | `512×512` logo (`summary` card) | Consider adding a `1200×630` PNG card (`summary_large_image`) for stronger link shares in student groups/WhatsApp. |

## 2. Ideal Proposed Organic Sitelinks Hierarchy *(Aspirational — Google Selects)*

```text
InTabPDF — Free PDF tools without uploads
https://pdf.intabtools.in/

├── Compress PDF          (/tool/compress)        — Target size in KB/MB, zero upload
├── Merge PDF             (/tool/merge)           — Combine PDFs locally in order
├── Images to PDF         (/tool/images-to-pdf)   — JPG, PNG & WebP to PDF
├── Split PDF             (/tool/split)           — Extract ranges or single pages
├── PDF Editor*           (/editor)               — *Only after public release approval
└── Download / About      (/download or /about)   — Offline Windows, Linux & Android apps
```

*(Note: Organic sitelinks typically surface 2–6 concise top links with short descriptions beneath the branded result once a site establishes clear brand search demand and clean internal linking.)*

## 3. Structural Practices That Support Sitelinks

1. **Concise, non-repetitive nav anchor text:** Keep primary links short (`Compress PDF`, `Merge PDF`, `Split PDF`, `Images to PDF`, `About`, `Download`) — avoid `"Click here"` or bloated keyword strings.
2. **One canonical URL per intent:** Never split `JPG to PDF` and `PNG to PDF` into competing pages (protected today by `src/core/seo-audit.test.ts`).
3. **Zero redirect chains & zero duplicate preview hosts:** Strict `noindex` on preview builds + Bulk Redirects from `intabpdf.pages.dev` → `pdf.intabtools.in`.
4. **Visible crawlable HTML links:** Ensure `<a href="...">` links exist in the prerendered HTML (not JS-only `onClick` routers).
5. **Fast, stable pages:** Meet Core Web Vitals (`LCP ≤ 2.5 s`, `INP ≤ 200 ms`, `CLS ≤ 0.1`).
