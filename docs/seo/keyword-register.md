# Keyword & Search-Intent Register (2026-12-24)

> [!IMPORTANT]
> **Search volume honesty rule:** Authoritative monthly search volume, difficulty scores, and ranking predictions are **not available** in this environment. Every numeric estimate field in [`keywords.csv`](keywords.csv) is explicitly set to **`unavailable`** rather than fabricated. Opportunities are qualitatively ranked (**High / Medium / Low**) from SERP presence, competitor focus, and alignment with actual InTabPDF capabilities.

## 0. Machine-Readable Register ([`keywords.csv`](keywords.csv))

- **Total deduplicated keywords:** **`1,088`**
- **Schema:** `id,keyword,intent,cluster,tool_id,gate_status,canonical_target,audience,geo,language,evidence_status,evidence_source,search_volume,difficulty,ranking_prediction,notes`
- **Breakdown by `evidence_status`:** `observed_serp`: **82** · `verified_repo`: **3** · `hypothesis_pending_gsc`: **9** · `generated_candidate`: **994**
- **Breakdown by `gate_status`:** `available`: **953** · `gated_dev_only`: **135** *(134 rows with `tool_id=editor` + 1 branded Editor query `KW-0012` `"intabpdf pdf editor"` with `tool_id=brand`)*
- **Breakdown by `intent`:** `transactional`: **923** · `commercial`: **85** · `informational`: **60** · `navigational`: **20**
- **Breakdown by `language`:** `en`: **960** · `en-IN`: **100** · `hinglish`: **16** · `bn-Latn`: **3** · `mr-Latn`: **3** · `hi`: **2** · `ta-Latn`: **2** · `te-Latn`: **2**
- **Breakdown by `tool_id`:** `compress`: **224** · `home`: **141** · `editor`: **134** · `alternatives`: **85** · `images-to-pdf`: **61** · `merge`: **57** · `split`: **37** · `unlock`: **37** · `rotate`: **36** · `pdf-to-images`: **36** · `protect`: **36** · `reorder`: **35** · `sign`: **35** · `remove-pages`: **34** · `text-to-pdf`: **34** · `extract-text`: **34** · `brand`: **20** · `download`: **10** · `about`: **2**
- **Anti-cannibalization rule:** Clusters map to canonical pages; **do not** create separate landing pages for every keyword variation.

## 1. Existing Supported Tools (13 Public Tool Routes)

| Keyword / Query Pattern | Intent | Audience | Geo | Evidence Source | Existing Tool | Target URL | Competitor Observations | Relative Opportunity | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| compress pdf to 100kb / 200kb / 50kb | Transactional | Students, exam applicants, professionals | India + Global | Live SERP (`toolvala.in`, `toollab.in`, `pdfcourt.com`, `11zon.com`, `adobe.com/in`) | Compress (`compress`) | `/tool/compress` (plus dedicated P2 guides if approved) | Exact-KB sites dominate; Adobe/iLovePDF lack exact KB target input on free tier | **High** | **P1/P2** |
| compress pdf to 20kb / 150kb / 300kb / 500kb / 1mb | Transactional | Portal/form applicants | India + Global | Live SERP + `TARGET_PRESETS` (`100KB, 200KB, 500KB, 1MB, 2MB`) | Compress (`compress`) | `/tool/compress` | Note: 20 KB is often unrealistic for multi-page PDFs (commonly confused with JPEG photo/signature limits) | **Medium** (honest education needed) | **P2** |
| compress pdf without losing quality / reduce scanned pdf size | Transactional / Problem | Students, office users | Global + India | Live SERP | Compress (`compress`) | `/tool/compress` | Competitors blur lossy vs. lossless claims; InTabPDF clearly distinguishes text-preserving vs. image-only | **High** | **P1** |
| compress pdf without uploading / offline / on android | Transactional / Privacy | Privacy-conscious, low-bandwidth mobile users | Global + India | Live SERP (BentoPDF, OfflinePDFy, Filegap) | Compress (`compress`) | `/tool/compress` & `/about` | Strong rising niche; few clean ad-free Android options | **High** | **P1** |
| merge pdf files without uploading / combine pdf free | Transactional | Students, office, general | Global + India | Live SERP | Merge (`merge`) | `/tool/merge` | Dominated by iLovePDF/Smallpdf; privacy angle differentiates | **High** | **P1** |
| split pdf / extract pages from pdf / separate pdf pages | Transactional | Students, legal, office | Global + India | Live SERP | Split (`split`) | `/tool/split` | Standard utility query | **Medium** | **P1** |
| reorder pdf pages / rearrange pdf / reverse pdf pages | Transactional | Students scanning notes | Global + India | Live SERP | Reorder (`reorder`) | `/tool/reorder` | Lower competition than merge/compress | **Medium** | **P1** |
| rotate pdf pages / fix upside down pdf | Transactional | Mobile/scan users | Global + India | Live SERP | Rotate (`rotate`) | `/tool/rotate` | Clear quick-fix intent | **Medium** | **P1** |
| delete pages from pdf / remove blank pages pdf | Transactional | Office, students | Global + India | Live SERP | Remove pages (`remove-pages`) | `/tool/remove-pages` | Note: tool is manual selection, **do not claim auto blank-page detection** | **Medium** | **P1** |
| jpg to pdf / png to pdf / webp to pdf / photo to pdf converter | Transactional | Mobile users, Indian students | India + Global | Live SERP | Images to PDF (`images-to-pdf`) | `/tool/images-to-pdf` | Huge mobile intent; pairs naturally with Android scanner | **High** | **P1** |
| txt to pdf / convert plain text to pdf | Transactional | Developers, students, note-takers | Global | Tool capability | Text to PDF (`text-to-pdf`) | `/tool/text-to-pdf` | Niche but low competition; keep honest about limited built-in font charsets | **Low–Medium** | **P1** |
| pdf to jpg / pdf to png / convert pdf pages to images | Transactional | Social/WhatsApp/form users | India + Global | Live SERP | PDF to images (`pdf-to-images`) | `/tool/pdf-to-images` | High demand; clarify it renders full pages (does not extract embedded raw photos) | **Medium** | **P1** |
| password protect pdf / encrypt pdf without uploading | Transactional / Privacy | Tax, banking, ID document users | India + Global | Live SERP | Protect (`protect`) | `/tool/protect` | High privacy sensitivity (Aadhaar/PAN/bank statements) — strong zero-upload angle | **High** | **P1** |
| unlock pdf with password / remove pdf password | Transactional | Users with bank statements/e-Aadhaar PDFs | India + Global | Live SERP | Unlock (`unlock`) | `/tool/unlock` | **Must clarify** known password required (no cracking) | **Medium–High** | **P1** |
| sign pdf free / draw signature on pdf | Transactional | Students, freelancers, remote workers | Global + India | Live SERP | Sign (`sign`) | `/tool/sign` | Must clarify visible signature only (not DSC / cryptographic eSign) | **Medium** | **P1** |
| extract text from pdf / pdf to txt | Transactional | Students, researchers, devs | Global | Tool capability | Extract text (`extract-text`) | `/tool/extract-text` | Must clarify existing text layer only (scans require separate OCR) | **Low–Medium** | **P1** |

*Volume for all rows above:* **`Unavailable`** (no verified Keyword Planner / GSC data yet).

## 2. Competitor-Alternative & Platform Searches

| Keyword / Query Pattern | Intent | Evidence Source | Recommended URL | Priority |
| --- | --- | --- | --- | --- |
| ilovepdf alternative no upload / free offline | Commercial / Comparison | Live SERP + AlternativeTo | `/compare/ilovepdf-alternative` (P3, requires approval) | **P3** |
| smallpdf alternative free no daily limit | Commercial / Comparison | Live SERP (Smallpdf 2-task cap complaints) | `/compare/smallpdf-alternative` or unified comparison hub (P3) | **P3** |
| pdf24 alternative for linux / open source | Commercial / Platform | Live SERP (AlternativeTo, Flathub demand) | `/about` or `/download` (P3) | **P3** |
| adobe acrobat free alternative privacy first | Commercial / Comparison | Live SERP | Unified comparison hub (P3) | **P3** |
| offline pdf editor android no ads / open source pdf app | Transactional / App | Live SERP (F-Droid/Play demand) | `/about` or `/download` (P3; note current Editor dev-gate!) | **P3** |
| pdf tools without uploading to server / client side pdf | Informational / Privacy | Live SERP (BentoPDF, Filegap) | `/` + `/about` + privacy guide | **P1/P2** |

## 3. Hindi, Hinglish & Regional-Language Queries (Evidence Check)

| Query Pattern | Language | Evidence Source | Notes & Strategy |
| --- | --- | --- | --- |
| `pdf size kam kaise kare` | Hinglish (Latin script) | Live SERP (iLovePDF `/hi/`, Adobe IN, Pi7, ToolLab, Play Store apps) | Real Indian search behavior confirmed. Do **not** translate literally into formal Sanskritized Hindi only; Hinglish matches everyday typing. |
| `pdf ko 100kb me kaise banaye` / `pdf ko 200kb kaise kare` | Hinglish | Live SERP | High-intent form/exam phrasing. Pilot **one** dedicated Hindi/Hinglish guide after Search Console confirms demand (P5). |
| `pdf merge kaise kare` / `photo se pdf kaise banaye` | Hinglish | **[Hypothesis]** (consistent with Hinglish pattern) | Validate with Search Console before creating dedicated pages. |
| `pdf size komanor upay` / `pdf compress online bangla` | Bengali transliteration / script | Live SERP check | Active transliterated phrasing; **do not** build `/bn/` subfolders prematurely. |
| `pdf size kurikka online` / `pdf compress tamil` | Tamil transliteration / script | Live SERP check | Active transliterated phrasing; defer `/ta/` until Search Console proves demand. |
| `pdf size thagginchatam ela` / `pdf compress telugu` | Telugu transliteration / script | Live SERP check | Active transliterated phrasing; defer `/te/` until Search Console proves demand. |
| `pdf file size kami karne` / `pdf compress marathi online` | Marathi transliteration / script | Live SERP check (`digitoolsmarathi.in`) | Real regional site exists; defer `/mr/` until maintenance capacity justifies it. |
| Regional subfolders (`/bn/`, `/ta/`, `/te/`, `/mr/`) | Bengali / Tamil / Telugu / Marathi | Live SERP check of iLovePDF | Even iLovePDF does **not** maintain `/bn/`, `/ta/`, `/te/`, `/mr/` tool subfolders. Defer until proven demand. |

*Volume for all rows above:* **`Unavailable`**.

## 3B. PDF Editor Queries *(Future Workstream — Gated Behind Release)*

See full capability audit and pre-launch checklist in [editor-seo-strategy.md](editor-seo-strategy.md). Do **not** index `/editor` while gated behind `import.meta.env.DEV`.

- `free pdf editor no upload` / `edit pdf offline free` (Strong match — P5)
- `add text to pdf online free no watermark` / `draw on pdf free browser` (Strong match — P5)
- `insert image into pdf free` / `add signature image to pdf` (Strong match — P5)
- `edit existing text in pdf free` (Mismatch — clarify overlay-only honestly)

## 4. Unsupported Features — Do NOT Target

Per project constraints, **do not** create pages or metadata claiming support for:
- OCR / making scanned PDFs searchable
- PDF to Word / Excel / PowerPoint conversion
- Digital Signature Certificates (DSC) / Aadhaar eSign / cryptographic signatures
- Cracking/bypassing unknown PDF passwords
- Automatic blank-page detection
- Cloud sync, accounts, or AI PDF summarization/chat
