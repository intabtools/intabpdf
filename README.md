<p align="center">
  <img src="public/favicon.svg" alt="InTabPDF logo" width="88" height="88">
</p>

<h1 align="center">InTabPDF</h1>

<p align="center">
  Free, open-source PDF tools by <a href="https://intabtools.in/">InTab Tools</a> that process documents locally on your device.<br>
  No account. No tracking. No ads. No automatic uploads.
</p>

<p align="center">
  <a href="https://github.com/intabtools/intabpdf/actions/workflows/ci.yml"><img src="https://github.com/intabtools/intabpdf/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <a href="https://github.com/intabtools/intabpdf/releases/latest"><img src="https://img.shields.io/github/v/release/intabtools/intabpdf" alt="Latest GitHub release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License"></a>
</p>

<p align="center">
  <a href="https://intabpdf.pages.dev"><strong>Try Web App</strong></a>
  &middot;
  <a href="https://github.com/intabtools/intabpdf/releases/latest"><strong>Download</strong></a>
  &middot;
  <a href="docs/contributing.md"><strong>Contributing</strong></a>
  &middot;
  <a href="SECURITY.md"><strong>Security</strong></a>
</p>

Open a tool in your browser, choose your files and save the result. Compatible browsers can also install the site as a standalone web app via its web app manifest (no service worker or custom offline caching). For offline use, download the Windows, Linux or Android app.

## Screenshots

<details>
<summary>View screenshots</summary>

### Desktop

<p align="center">
  <a href="docs/screenshots/desktop-viewer.png"><img src="docs/screenshots/desktop-viewer.png" width="48%" alt="Linux desktop Viewer with page thumbnails and a trail report"></a>
  <a href="docs/screenshots/desktop-compression.png"><img src="docs/screenshots/desktop-compression.png" width="48%" alt="Preserve text compression presets and image settings"></a>
</p>

<p align="center">
  <a href="docs/screenshots/desktop-results.png"><img src="docs/screenshots/desktop-results.png" width="48%" alt="Image-only result within a custom 150 KB target"></a>
  <a href="docs/screenshots/desktop-preview.png"><img src="docs/screenshots/desktop-preview.png" width="48%" alt="Preview of the compressed trail survey before saving"></a>
</p>

### Android

<p align="center">
  <a href="fastlane/metadata/android/en-US/images/phoneScreenshots/1_home_dark.jpg"><img src="fastlane/metadata/android/en-US/images/phoneScreenshots/1_home_dark.jpg" width="31%" alt="Android tool catalog in dark mode"></a>
  <a href="fastlane/metadata/android/en-US/images/phoneScreenshots/3_pdf_viewer.jpg"><img src="fastlane/metadata/android/en-US/images/phoneScreenshots/3_pdf_viewer.jpg" width="31%" alt="PDF Viewer displaying a four-page report"></a>
  <a href="docs/screenshots/android-compression.png"><img src="docs/screenshots/android-compression.png" width="31%" alt="One-bit black and white compression with a 200 KB target"></a>
</p>

<p align="center">
  <a href="fastlane/metadata/android/en-US/images/phoneScreenshots/4_reorder_pages.jpg"><img src="fastlane/metadata/android/en-US/images/phoneScreenshots/4_reorder_pages.jpg" width="31%" alt="Reversed page order with controls to move individual pages"></a>
  <a href="fastlane/metadata/android/en-US/images/phoneScreenshots/5_save_pdf.jpg"><img src="fastlane/metadata/android/en-US/images/phoneScreenshots/5_save_pdf.jpg" width="31%" alt="Android save options when a file already exists"></a>
  <a href="fastlane/metadata/android/en-US/images/phoneScreenshots/6_scanner.jpg"><img src="fastlane/metadata/android/en-US/images/phoneScreenshots/6_scanner.jpg" width="31%" alt="Document scanner reviewing an imported chart"></a>
</p>

### Web

<p align="center">
  <a href="docs/screenshots/website.png"><img src="docs/screenshots/website.png" width="48%" alt="Web tool catalog and search in light mode"></a>
  <a href="docs/screenshots/web-images-to-pdf.png"><img src="docs/screenshots/web-images-to-pdf.png" width="48%" alt="Images to PDF with three charts and page sizing options in dark mode"></a>
</p>

<p align="center">
  <a href="docs/screenshots/web-merge.png"><img src="docs/screenshots/web-merge.png" width="48%" alt="Merge two PDF files and choose bookmark and page numbering options"></a>
  <a href="docs/screenshots/web-pdf-to-images.png"><img src="docs/screenshots/web-pdf-to-images.png" width="48%" alt="Export PDF pages as images and choose a resolution"></a>
</p>

</details>

## What you can do

- **Create:** **Images to PDF** (JPG, PNG or WebP with configurable multiple-image page layouts and previews) and **Text to PDF** (optional page numbers and monospace font).
- **Organize:** **Merge** (optional bookmarks and page numbers), **Split** (ranges or one file per page), **Reorder pages**, **Rotate pages** and **Remove pages**, keeping [supported forms](docs/api-reference.md#interactive-forms-in-page-operations) editable.
- **Shrink and secure:** **Compress** (single or batch; text-preserving by default, or optional **Image-only** color, grayscale or one-bit black-and-white with exact target bytes or manual DPI/quality), **Protect** with a password, and [Unlock supported PDFs](docs/api-reference.md#editing-protected-pdfs).
- **Sign and convert:** **Sign** (draw, type or import a visual stamp; not a cryptographic digital signature), **PDF to images** (PNG or JPEG) and **Extract text** (existing selectable text only; no OCR for scans).
- **PDF Editor** (all platforms, `/editor`, and directly from the desktop/Android Viewer): overlay editing for PDFs up to **16 MiB and 50 pages** — text boxes with optional outlines, **11 offline fonts** (3 Standard 14 + 8 lazy-loaded embedded open-source families; complex-script Indic shaping is not yet supported), shapes, arrows, 9 vector symbols, freehand drawing, signatures, reversible image cropping (visual only, **not** secure redaction), resizing, rotation, undo/redo, direct printing, editable PDF save/reopen and plain PDF export. Existing embedded PDF text is not rewritten.
- **PDF Viewer & Scanner:** Read PDFs in a browser tab on the web, or use the built-in PDF.js Viewer on desktop and Android (compact mobile toolbar, thumbnails, search, fit/zoom bounds, fullscreen controls and distraction-free reading). Android also includes a multi-page camera document scanner with rotation-safe preview, torch toggle and Auto capture safeguards.

For a strict upload limit, choose **Image-only** and enter the exact number of bytes per PDF (or manual DPI and JPEG quality). This removes searchable text and interactive fields. Check the [compression options](docs/api-reference.md#choosing-a-compression-method) and preview the result. Some files will miss the target or grow.

## Platforms and privacy

The web app processes files in your browser and supports lightweight standalone installation via its web app manifest (no service worker, custom offline cache or guaranteed offline website support). Desktop apps support Windows and Linux on x64 with multiple independent windows; the Windows assisted NSIS installer lets you choose your install directory, shortcuts and PDF Open With registration without auto-launching or changing your default viewer (use **About → Open Default Apps settings** on Windows). Android packages support ARM devices with Storage Access Framework saving, recovery backups and incoming share saving. See [installation and download verification](docs/platforms.md#installation) for package choices and the Windows signing warning.

InTabPDF has no document server. If you share a file, save to a synced folder or search the web for selected text, the destination receives what you send. Read [how InTabPDF handles your data](docs/privacy.md).

## Documentation

| Document | Description |
|---|---|
| [Platforms and installation](docs/platforms.md) | Choose a download, verify it and learn how each platform saves files. |
| [Privacy](docs/privacy.md) | What stays on your device and what happens when you share a file. |
| [Contributing](docs/contributing.md) | Set up the project, run checks and open a pull request. |
| [Architecture](docs/architecture.md) | How the interface, PDF workers and native apps fit together. |
| [Folder guide](docs/folder-guide.md) | Where to find code, assets and configuration. |
| [API reference](docs/api-reference.md) | Tool interfaces, compression limits, forms and protected files. |
| [Adding a tool](docs/adding-a-tool.md) | Build, register and test a new PDF tool. |
| [Code quality](docs/code-quality.md) | Testing, accessibility, error handling and resource cleanup. |
| [Commit conventions](docs/commit-conventions.md) | Commit message format and examples. |
| [Dependencies](docs/dependencies.md) | Library selection, licensing and updates. |
| [Decisions log](docs/decisions.md) | Why the project made key design choices. |
| [Maintainer guide](docs/maintainer-guide.md) | Review changes, triage issues and prepare releases. |
| [Website SEO](docs/website-seo.md) | Prerender public pages, check metadata and verify indexing. |
| [2.5.0 release notes](docs/releases/v2.5.0.md) | Full summary of changes, verification status and known limitations for v2.5.0. |

Please [report security issues privately](SECURITY.md).

## License

[MIT](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
