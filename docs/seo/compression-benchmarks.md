# Reproducible PDF Compression Benchmarks (2026-12-24)

All measurements below were captured inside **real Chromium (Playwright)** executing InTabPDF's actual production `dist/` `/tool/compress` worker on **deterministic, non-sensitive synthetic PDFs** (`Preserve text` mode). **Zero outbound or non-GET requests occurred during staging, compression, or download.**

> [!NOTE]
> These fixtures are clean synthetic text and canvas-rendered certificate pages with light grain. Real phone-camera scans containing dense tables, complex backgrounds, handwritten stamps, or high-resolution color photos often produce **larger** outputs and lose legibility faster at strict targets (`50 KB` / `100 KB`). **Never promise that every real PDF will reach a given target size.**

## Fixture Results

| Fixture | Input Size | Mode / Target | Output Size | Change | Target Status |
| --- | ---: | --- | ---: | ---: | --- |
| 1-page text PDF (vector text) | 1,708 B | Recommended | 1,708 B | 0.0% (original kept) | — |
| 1-page text PDF (vector text) | 1,708 B | Smaller file | 1,708 B | 0.0% (original kept) | — |
| 1-page text PDF (vector text) | 1,708 B | Target 200 KB / 100 KB / 50 KB | 1,708 B | 0.0% (original kept) | Met |
| 10-page text PDF (vector text) | 10,885 B | Recommended | 10,885 B | 0.0% (original kept) | — |
| 10-page text PDF (vector text) | 10,885 B | Smaller file | 10,885 B | 0.0% (original kept) | — |
| 10-page text PDF (vector text) | 10,885 B | Target 200 KB / 100 KB / 50 KB | 10,885 B | 0.0% (original kept) | Met |
| 1-page scan-style PDF (1240×1754 JPG q=0.92) | 276,134 B | Recommended | 140,936 B | −49.0% | — |
| 1-page scan-style PDF (1240×1754 JPG q=0.92) | 276,134 B | Smaller file | 56,398 B | −79.6% | — |
| 1-page scan-style PDF (1240×1754 JPG q=0.92) | 276,134 B | Target 200 KB | 193,428 B | −30.0% | Met |
| 1-page scan-style PDF (1240×1754 JPG q=0.92) | 276,134 B | Target 100 KB | 86,016 B | −68.9% | Met |
| 1-page scan-style PDF (1240×1754 JPG q=0.92) | 276,134 B | Target 50 KB | 30,374 B | −89.0% | Met |
| 3-page scan-style PDF (3 distinct 1240×1754 JPG) | 832,492 B | Recommended | 422,780 B | −49.2% | — |
| 3-page scan-style PDF (3 distinct 1240×1754 JPG) | 832,492 B | Smaller file | 169,197 B | −79.7% | — |
| 3-page scan-style PDF (3 distinct 1240×1754 JPG) | 832,492 B | Target 200 KB | 157,590 B | −81.1% | Met |
| 3-page scan-style PDF (3 distinct 1240×1754 JPG) | 832,492 B | Target 100 KB | 92,951 B | −88.8% | Met |
| 3-page scan-style PDF (3 distinct 1240×1754 JPG) | 832,492 B | Target 50 KB | 29,642 B | −96.4% | Met |

## Key Technical Takeaways

- **Already-compact text PDFs are not inflated:** InTabPDF returns original bytes unchanged when re-packing offers no size reduction.
- **Image-heavy PDFs respond strongly to downsampling & quality tuning:** Both `1-page` and `3-page` scan-style PDFs met `200 KB`, `100 KB`, and `50 KB` targets while staying inside `Preserve text` mode.
- **Readability caveat:** Reaching `50 KB` on a 3-page scan (`29,642 B`, `−96.4%`) requires heavy JPEG compression/downsampling — always inspect small text, stamps, and signatures at 100% zoom before submitting to any portal.
- **Image-only (advanced) mode:** Available when *Preserve text* cannot shrink a dense document enough; converts each page to a raster image and **removes selectable/searchable text**.
