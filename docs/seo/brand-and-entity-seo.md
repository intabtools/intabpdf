# Brand & Entity SEO Strategy (2026-12-24)

## 1. Current Brand Consistency Audit **[Verified in Repo]**

Inspection of `src/web/pages.ts`, `src/components/WebShell.tsx`, `package.json`, and `src/core/seo-audit.test.ts` reveals a minor **spacing inconsistency** between metadata and visible UI:

| Surface | Current String |
| --- | --- |
| `<title>` suffix (`src/web/pages.ts`) | `InTabPDF` |
| `og:site_name` (`src/web/pages.ts`) | `InTabPDF` |
| `WebSite.name` / `WebApplication.name` | `InTabPDF` (with `alternateName: "InTab PDF"`) |
| `WebShell.tsx` header logo / `aria-label` / footer | `InTab PDF` (`<b>InTab</b><em>PDF</em>`) |
| `package.json` `productName` / `name` | `InTab PDF` / `intabpdf` |
| `fastlane/metadata/android/en-US/title.txt` | `InTab PDF` |
| Parent `Organization` (`src/web/pages.ts`) | `InTab Tools` (with `alternateName: "InTabTools"`, no `url` yet) |

## 2. Canonical Naming & Variation Matrix

| Entity | Canonical Primary Name | Supported Variations (`alternateName`) | Notes |
| --- | --- | --- | --- |
| **Product** | **`InTabPDF`** (pick one primary consistently across `<title>`, `og:site_name`, `WebSite.name`, and app metadata) | `["InTab PDF", "In Tab PDF", "In-Tab PDF"]` | Keeps exact-match brand unified while helping Google map spaced/hyphenated queries to the same entity. |
| **Parent Organization** | **`InTab Tools`** | `["InTabTools", "In Tab Tools"]` | Separate `Organization` entity linked via `publisher` (`@id`). Do **not** merge Organization and WebApplication into a single node. |
| **Official Code / Profile** | `https://github.com/intabtools/intabpdf` | Org: `https://github.com/intabtools` | Only verified external profiles may appear in `sameAs`. |

> [!CAUTION]
> **Third-party ambiguity boundary (`intabtools.com`):** Search results on 2026-12-24 surfaced `intabtools.com` describing "In-Tab Tools" browser utilities. Treat **`intabtools.com` as an unverified third-party domain**:
> - **Never** assert ownership or affiliation.
> - **Never** add `intabtools.com` to `sameAs`, `url`, `alternateName`, redirects, or outbound links.
> - Differentiate authentically via verifiable signals: official `intabtools.in` umbrella site, `pdf.intabtools.in` product subdomain (post-migration), `github.com/intabtools/intabpdf` MIT source repository, consistent logo/favicon (`#0A2DAA` document mark), and explicit *"by InTab Tools"* credit.

## 3. Target Structured Data Entity Graph (Post-Migration Ready)

*(Keep current `https://intabpdf.pages.dev` origin in code until domain migration is approved; note `src/core/seo-audit.test.ts:72` currently guards against premature `intabtools.in` references.)*

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://intabtools.in/#organization",
      "name": "InTab Tools",
      "alternateName": ["InTabTools", "In Tab Tools"],
      "url": "https://intabtools.in/",
      "sameAs": ["https://github.com/intabtools"]
    },
    {
      "@type": "WebSite",
      "@id": "https://pdf.intabtools.in/#website",
      "name": "InTabPDF",
      "alternateName": ["InTab PDF", "In Tab PDF", "In-Tab PDF"],
      "url": "https://pdf.intabtools.in/",
      "publisher": { "@id": "https://intabtools.in/#organization" }
    },
    {
      "@type": "WebApplication",
      "@id": "https://pdf.intabtools.in/#application",
      "name": "InTabPDF",
      "alternateName": ["InTab PDF", "In Tab PDF", "In-Tab PDF"],
      "url": "https://pdf.intabtools.in/",
      "applicationCategory": "UtilityApplication",
      "operatingSystem": "Web browser",
      "isAccessibleForFree": true,
      "license": "https://opensource.org/licenses/MIT",
      "publisher": { "@id": "https://intabtools.in/#organization" },
      "sameAs": ["https://github.com/intabtools/intabpdf"]
    }
  ]
}
```

- **Native desktop/Android apps:** Model on `/download` (future P3) as separate `SoftwareApplication` nodes (`operatingSystem`: `Windows, Linux` / `Android`) referencing the same `Organization` publisher. Never mix desktop/Android-only features (camera scanner, embedded Viewer) into `WebApplication.featureList` on `/`.
- **Logo & Favicon consistency:** Current `public/favicon.svg` and `electron/icons/{48,128,256,512,1024}x1024.png` share identical branding. Keep square 1:1 artwork crawlable and add a `48×48`+ PNG `<link rel="icon">` fallback alongside SVG during implementation.
- **Legitimate `sameAs` policy:** Add a profile only after the profile publicly links back to the canonical InTabPDF/InTab Tools domain (e.g., GitHub org/repo, verified AlternativeTo listing, Flathub app page, IzzyOnDroid entry).

## 4. Ambiguous Query Defense (Ethical, Zero Impersonation)

Users searching `"in tab pdf"`, `"intab tools"`, or `"in-tab pdf tools"` may encounter unrelated browser-utility sites. Win disambiguation cleanly through:
1. Consistent `<title>`, `WebSite.name`, `og:site_name`, and visible H1/footer attribution (`InTabPDF by InTab Tools`).
2. Reciprocal link between `intabtools.in` (umbrella site, once verified) and `pdf.intabtools.in` (product).
3. Authoritative GitHub README & release pages linking strictly to the canonical domain.
4. Never copy, spoof, or compare disparagingly against unrelated similarly named sites.
