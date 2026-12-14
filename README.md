<p align="center">
  <img src="public/favicon.svg" alt="InTabPDF logo" width="88" height="88">
</p>

<h1 align="center">InTabPDF</h1>

<p align="center">
  Free, open-source PDF tools that process documents locally on your device.<br>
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

Open a tool in your browser, choose your files and save the result. For offline use, download the Windows, Linux or Android app.

## Screenshots

<p align="center">
  <a href="docs/screenshots/desktop-viewer.png"><img src="docs/screenshots/desktop-viewer.png" width="96%" alt="Linux desktop PDF Viewer with page thumbnails and a sample trail report"></a>
</p>
<p align="center">
  <a href="docs/screenshots/website.png"><img src="docs/screenshots/website.png" width="71%" alt="Web app with tool search and the Create and Organize categories"></a>
  <a href="docs/screenshots/android-compression.png"><img src="docs/screenshots/android-compression.png" width="24.6%" alt="Android image-only compression settings with one-bit black and white selected"></a>
</p>

## What you can do

- Rotate pages, or merge, split, reorder and remove pages while keeping [supported forms](docs/api-reference.md#interactive-forms-in-page-operations) editable.
- Create PDFs from images or text. Export pages as PNG or JPEG, or extract existing text. There’s no OCR for scans.
- Compress a PDF or a batch. Keep text by default, or turn pages into color, grayscale or one-bit black-and-white images.
- Set a password or [unlock supported PDFs](docs/api-reference.md#editing-protected-pdfs). Draw, type or import a signature. This adds a visual stamp and does not digitally certify the file.
- Read PDFs in a browser tab or use the built-in Viewer on desktop and Android. On Android you can also scan paper documents.

For a strict upload limit, choose **Image-only** and enter the exact number of bytes per PDF. This removes searchable text and interactive fields. Check the [compression options](docs/api-reference.md#choosing-a-compression-method) and preview the result. Some files will miss the target or grow.

## Platforms and privacy

The web app processes files in your browser. The desktop apps support Windows and Linux on x64. Android packages support ARM devices. See [installation and download verification](docs/platforms.md#installation) for package choices and the Windows signing warning.

InTabPDF has no document server. If you share a file, save to a synced folder or search the web for selected text, the destination receives what you send. Read [how InTabPDF handles your data](docs/privacy.md).

## Contributing

The [contributor guide](docs/contributing.md) covers setup, local checks and pull requests. Please [report security issues privately](SECURITY.md).

## License

[MIT](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
