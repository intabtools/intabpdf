# India-Specific Opportunities & Compression Strategy (2026-12-24)

## 1. Official Exam & Recruitment Document Requirements (Verified Overview)

> [!WARNING]
> **Critical accuracy rule:** Do **not** confuse JPEG photograph/signature limits with PDF document limits. Every exam notification changes by cycle and post. Any future public guide must include a clear disclaimer: *"Always verify exact dimensions, format, and size limits in the latest official notification PDF for your exam cycle. InTabPDF is an independent open-source tool and is not affiliated with UPSC, SSC, NTA, IBPS, or any government authority."*

| Authority | Photograph (Typically JPG/JPEG) | Signature (Typically JPG/JPEG) | Thumb / Declaration (JPG/JPEG) | PDF Document Limits (Supporting Certificates / DAF) |
| --- | --- | --- | --- | --- |
| **UPSC** (`upsconline.nic.in`, `upsc.gov.in`) | 20 KB – 200 KB (+ live capture step where applicable) | 20 KB – 100 KB | N/A | **50 KB – 300 KB** per PDF certificate (up to **2 MB** for consolidated DAF/qualification PDFs depending on notification) |
| **SSC** (CGL/CHSL/MTS/GD) | **Live capture only** (webcam/app during OTR) | 10 KB – 200 KB | Thumb for specific PwD categories | Specified per portal prompt (typically **500 KB – 1 MB** where PDF upload is requested) |
| **NTA** (`nta.ac.in` — NEET UG / JEE Main) | Passport & postcard: 10 KB – 200 KB (80% face coverage, white background) | 10 KB – 100 KB | Left/right finger/thumb: 10 KB – 200 KB | Category / PwD / citizenship certificates generally **50 KB – 300 KB** (varies by information bulletin) |
| **IBPS** (`ibps.in` — PO/Clerk/SO/RRB) | 20 KB – 50 KB (+ live photo capture option) | 10 KB – 200 KB (black ink on white paper) | Thumb: 20 KB – 50 KB; Handwritten declaration: 50 KB – 100 KB | Supporting documents (resume, experience, certificates) commonly capped at **500 KB** |
| **GATE** (`iitm.ac.in` — IIT Organized) | 5 KB – 600 KB (200×260 to 530×690 px, 60–70% face, white bg) | 3 KB – 300 KB (250×80 to 580×180 px) | N/A | Category/PwD certificates via DigiLocker Drive: **10 KB – 600 KB** PDF (verify folder/year rules per brochure) |
| **CUET** (`s3waas.gov.in` / NTA) | 10 KB – 200 KB (80% face, white bg) + live capture | 10 KB – 50 KB | Non-Aadhaar ID proof: 10 KB – 200 KB (JPG/JPEG) | Supporting documents / marksheets / category certificates: **50 KB – 300 KB** PDF |
| **RRB / Indian Railways** (NTPC/ALP/Group D) | **Live capture** via webcam/phone on portal | 30 KB – 49 KB (up to 70 KB on some CENs; min 140×60 px; cursive only) | N/A | SC/ST travel pass / certificates: under **400 KB – 500 KB** PDF |
| **PAN Card** (Protean/NSDL & UTIITSL) | 3.5×2.5 cm, 200 DPI, **< 50 KB** (JPEG) | **< 50 KB** (JPEG) | N/A | Identity / address proof documents: **≤ 300 KB per page** PDF |
| **DigiLocker** (`digilocker.gov.in` Drive) | N/A | N/A | N/A | Personal Drive uploads (PDF/JPEG/PNG): max **10 MB per document** |

### Other High-Value Indian Document Workflows (Hypotheses to Validate)
- **State PSC & scholarships** (NSP, state schemes): scanned income/domicile/bonafide certificates uploaded from Android phones.
- **Identity & address documents** (Aadhaar, PAN, passport, voter ID, bank statements): **privacy is a massive differentiator** — users frequently hesitate to upload Aadhaar/PAN/bank statements to unknown ad-heavy cloud sites.
- **Mobile-first reality:** Many Indian students prepare documents on mid-range Android phones over variable mobile data, making lightweight local web tools + the offline Android app (with camera scanner) especially relevant.

## 2. Compression Search Strategy & Truthful Capabilities

InTabPDF's `Compress` tool (`src/tools/modules/CompressTool.tsx` + `src/tools/modules/compress/compressConfig.ts`) **actually supports**:
- **Preserve text (default):**
  - *High quality* (85% photo quality, 100% photo dimensions, lossless stream packing)
  - *Recommended* (70% photo quality, downsample > 1600px, text & vectors crisp)
  - *Smaller file* (50% photo quality, downsample > 1024px, maximum size savings)
  - *Target size* custom KB/MB input with quick presets: **`100 KB`, `200 KB`, `500 KB`, `1 MB`, `2 MB`**
- **Image-only (advanced):**
  - *Target size* search (with optional extreme compression consent)
  - *Manual* mode: Resolution (`72, 100, 150, 200, 300 DPI`, default `150`), JPEG quality (`40%–95%`, default `80%`), Color / Grayscale / Black & white (1-bit)
  - Explicitly warns users that rasterization **removes selectable/searchable text** and can soften fine print.

### Target-Size Mapping & Honest Messaging

| Search Target | Typical Real-World Use | Honest Guidance |
| --- | --- | --- |
| **20 KB** | Rarely realistic for a readable PDF — usually confused with **JPEG photo/signature limits** | Clarify that 20 KB is typically a photo/signature JPG requirement, not a multi-page PDF certificate. |
| **50 KB** | Very strict single-page certificate / portal slots | Usually requires grayscale or *Image-only* compression on a single scanned page; warn about readability loss and always keep the original. |
| **100 KB** | Common strict single-page certificate / ID upload limit | Achievable for many 1-page scans/forms; multi-page PDFs may lose legibility or exceed 100 KB. |
| **150 KB / 200 KB** | Very common UPSC / NTA / university certificate range | Sweet spot for *Preserve text → Target size* (or *Recommended* on light scans). |
| **300 KB / 500 KB** | UPSC / IBPS / admission supporting documents & marksheets | Strong balance between text sharpness and file size. |
| **1 MB** | Multi-page marksheets, resumes, consolidated applications | Usually preserves high quality and crisp text easily. |

### Recommended Verification Before Publishing Compression Pages
Before shipping any `/compress-pdf-to-100kb` / `200kb` / `50kb` landing page (P2), generate **reproducible non-sensitive synthetic examples** (e.g., 1-page text PDF, 1-page scanned certificate PDF, 5-page text+image PDF) showing actual *before* bytes, *after* bytes, mode used, and whether text remained selectable. Never invent compression ratios.
