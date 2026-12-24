# External Distribution Readiness (Track D — 2026-12-24)

**Status:** Materials prepared locally — **no external submissions performed** without owner approval. No automated posts, paid backlinks, or fake reviews.

## 1. Ready-to-Reuse Project Assets

- **Android Fastlane metadata already exists:** `fastlane/metadata/android/en-US/` (`title.txt`, `short_description.txt`, `full_description.txt`, `images/`, `changelogs/`).
- **Icons & social card:** `public/favicon.svg`, `public/favicon-48x48.png`, `public/favicon-256x256.png`, `public/social-card.png` (`1200×630`), `electron/icons/512x512.png`.
- **Canonical license & source:** MIT License, `https://github.com/intabtools/intabpdf`.

## 2. Draft Truthful Descriptions (No Unsupported Claims)

- **One-liner (≤ 80 chars):**
  `Free, MIT open-source PDF tools that run locally with zero uploads or ads.`
- **Short summary (≤ 160 chars):**
  `Merge, split, compress to KB/MB, sign, protect, unlock, and convert PDFs on your device. No uploads, no account, no ads. Offline Windows, Linux & Android apps.`
- **Truthful feature checklist:**
  13 local tools (Compress with target KB/MB & manual DPI/JPEG, Merge, Split, Reorder, Rotate, Remove pages, Images to PDF, Text to PDF, PDF to images, Protect, Unlock with known password, visible Sign, Extract text) + offline PDF Viewer (Windows/Linux/Android) + native Android camera scanner. *(Explicitly omit OCR, Word/Excel conversion, DSC/eSign, and web Editor until publicly released.)*

## 3. Channel-by-Channel Submission Checklist

| Channel | Fit | Eligibility / Key Requirements | Prep Status |
| --- | --- | --- | --- |
| **GitHub repo discovery** | Very high | Curate topics (`pdf`, `privacy`, `offline`, `local-first`, `open-source`, `pdf-compressor`, `electron`, `android`, `mit-license`); link canonical domain in About field; keep Releases/checksums updated | Ready (manual owner edit) |
| **AlternativeTo** | High | Free "Add a Product"; map as MIT, zero-upload alternative to Adobe Acrobat, iLovePDF, Smallpdf, PDF24, Sejda | Draft copy ready |
| **`awesome-privacy` (GitHub PR)** | High | OSI/FSF license, active (<12 mo), local-first privacy, transparent publisher (`InTab Tools`), **strictly human-written PR description** (anti-AI policy) | Ready after 2.5.0 |
| **`awesome-selfhosted`** | Low | Targets self-hosted server/Docker apps; static client-side web toolkits generally belong in `awesome-privacy` instead | Not recommended unless Docker image offered |
| **IzzyOnDroid (Android)** | High | Accepts **pre-compiled APKs from GitHub Releases**; no unauthorized in-app updater; Fastlane metadata structure encouraged (**already in repo!**) | Strong post-2.5.0 target |
| **Obtainium (Android)** | High | Direct GitHub Releases APK tracking; zero extra store approval needed — link GitHub Releases URL cleanly | Ready now on `/download` |
| **F-Droid (Android)** | Medium (long-term) | 100% FLOSS reproducible source build on F-Droid servers; no proprietary binaries or Google Play Services | Requires build-reproducibility audit post-2.5.0 |
| **Flathub (Linux)** | High (post-2.5.0) | Flatpak manifest (`org.intabtools.intabpdf.yml`), AppStream `.metainfo.xml`, icons, screenshots | Planned post-2.5.0 |
| **Student / privacy communities** | Medium | Answer real questions genuinely (e.g., compressing certificates locally without uploading Aadhaar/PAN); zero promotional spam | Ongoing manual |
