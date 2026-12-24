# Privacy-Preserving Measurement & Maintenance Framework (Track E — 2026-12-24)

**Zero client-side tracking policy:** No analytics SDKs, tracking pixels, cookies, telemetry, third-party fonts, or ads are added to InTabPDF.

## 1. Measurement Sources (All Aggregate / Platform-Side)

| Source | Metrics Tracked | Cadence |
| --- | --- | --- |
| **Google Search Console** | Clicks, impressions, CTR, average position, query discovery (incl. Hindi/Hinglish/regional!), page indexing status, declared vs. Google-selected canonicals, device/country splits (India vs. global), search appearance, field Core Web Vitals (CrUX when available) | Monthly |
| **Bing Webmaster Tools** | Sitemap ingestion, crawl stats, clicks/impressions, index coverage | Quarterly |
| **Cloudflare aggregate HTTP logs** *(optional, no JS beacon)* | Status codes (`200`, `301`, `404`), top landing paths, crawler vs. human patterns | Optional / post-migration |
| **GitHub Releases** | Installer/APK download counts, repository stars, community issues | Per release |

## 2. How to Interpret Results Without Guessing

- **Do NOT invent** search volume, difficulty, or ranking forecasts.
- **Promote content only from real impressions:**
  - If Search Console shows real Hindi/Hinglish impressions on `/hi/compress-pdf` or `/tool/compress` → consider expanding Hinglish guidance carefully.
  - If `300 KB` or `500 KB` queries show strong distinct impressions & low CTR → test clearer copy or evaluate a dedicated guide.
  - If `declared canonical !== Google-selected canonical` → fix duplicate/redirect/internal-link inconsistency before publishing new pages.
- **Monitor `testing.intabpdf.pages.dev`:** Verify it remains **absent** from indexed URLs in Google Search Console (protected by `meta name="robots" content="noindex"` + `X-Robots-Tag: noindex`).

## 3. Practical Solo-Maintainer Schedule

- **Per release:** Run `npm run build` + `node scripts/test-csp-runtime.mjs` + `vitest run src/core/seo-audit.test.ts`; verify `sitemap.xml`, `robots.txt`, `social-card.png`, `404.html`, and Editor gating (`dist/editor.html` absent on production!).
- **Monthly (15 min):** Check Search Console Performance (India + Global), Coverage/Indexing errors, and top queries.
- **Semi-annually / before major Indian exam cycles:** Re-verify UPSC, SSC, NTA (NEET/JEE/CUET), IBPS, GATE, RRB, PAN, and DigiLocker official notices; update review dates only after checking primary sources.
- **Annually:** Re-verify competitor free-tier caps & retention policies listed on `/alternatives`, and audit `intabpdf.pages.dev` redirect health.
