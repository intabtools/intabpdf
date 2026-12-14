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

---

## What InTabPDF does

InTabPDF gives you 13 PDF tools on Web, Windows, Linux, and Android:

- **Create PDFs:** Turn images (`JPG`, `PNG`, `WebP`) or plain text into PDF files.
- **Organize pages:** Merge PDFs, split pages out, reorder pages, rotate pages, and remove pages.
- **Compress and secure:** Reduce file size (presets or target size), add password protection and permissions, and unlock supported encrypted PDFs (`RC4` and `AES-256`) when you have the password.
- **Add visual signatures:** Draw, type, or upload an image signature (with an optional date). Note: this places a visual stamp, not a cryptographic digital signature.
- **Convert and extract:** Export PDF pages as `PNG` or `JPEG` images (or `.zip`), and extract text into `.txt`.
- **View PDFs:** Read documents in the built-in viewer on Desktop and Android (zoom, text search, thumbnails, and distraction-free reading), or open them in your browser's PDF tab on the Web.
- **Scan documents (Android only):** Capture multi-page scans from your phone camera or gallery, crop and filter pages, and export them as a PDF. You can also save files shared from other apps using **InTabPDF - Save to Device**.

### Choosing a compression method

**Preserve text** is the default. Start here for office documents, searchable PDFs and fine diagrams. Its existing quality presets and target controls keep their original behavior, including 1,024 bytes per KB and 1,048,576 per MB.

**Image-only (advanced)** turns each visible page into a picture in a new PDF. It also works on PDFs exported from office apps. It can help with scans or complex graphics, but a small text PDF may grow considerably. The copy loses searchable and selectable text, interactive fields, live annotations, links, vector sharpness, accessibility structure and digital signatures. The source stays unchanged. Check the copy with **Preview output** before saving, particularly for small print, grayscale and extreme compression.

Under **Color mode**, choose **Color** for photographs or colored markings and **Grayscale** when shades matter but hue does not. **Black & white (1-bit)** can keep printed text and tables sharp at small sizes. It removes every intermediate shade. Faint writing, highlights, stamps, signatures and photographs can lose important detail. Preview the actual output, including small digits and fine lines. Use **Preserve text** for searchable documents, especially compact office exports.

Image-only targets apply to each PDF. Choose a preset or enter a custom value. **50 KB is 50,000 bytes** and **50 KiB is 51,200 bytes**. For a strict upload cap choose **bytes**. If no tested copy fits, the tool reports the smallest complete copy tested. A ZIP may exceed the per-file target. It contains completed copies, including misses, and the results list names any failures. See [compression limits](docs/api-reference.md#image-only-compression).

---

## Download and installation

Download installers and Android APKs from **[GitHub Releases](https://github.com/intabtools/intabpdf/releases/latest)**. Every release includes `SHA256SUMS.txt` and `SHA256SUMS.txt.asc` so you can verify your download.

| Platform | Download file (`<version>` = e.g. `2.2.0`) | Notes |
|---|---|---|
| **Web** | [intabpdf.pages.dev](https://intabpdf.pages.dev) | Open in any modern browser, no install required |
| **Windows (x64)** | `intabpdf-<version>-windows-x64-setup.exe` | Standard Windows installer (**recommended for Windows**) |
| **Windows (x64)** | `intabpdf-<version>-windows-x64-portable.zip` | Extract and run without installing |
| **Linux (x64)** | `intabpdf-<version>-linux-x64.AppImage` | Single portable executable (**recommended if unsure**) |
| **Linux (x64)** | `intabpdf-<version>-linux-x64.deb` | Debian, Ubuntu, Linux Mint, Pop!\_OS |
| **Linux (x64)** | `intabpdf-<version>-linux-x64.rpm` | Fedora, RHEL, openSUSE |
| **Linux (x64)** | `intabpdf-<version>-linux-x64.tar.gz` | Manual archive for 64-bit Linux |
| **Android (ARM only)** | `intabpdf-<version>-android-universal.apk` | Works on ARM64 and ARMv7 (**recommended for most users**) |
| **Android (ARM64)** | `intabpdf-<version>-android-arm64-v8a.apk` | Smaller APK for modern 64-bit ARM devices |
| **Android (ARMv7)** | `intabpdf-<version>-android-armeabi-v7a.apk` | APK for older 32-bit ARM devices |

> **Notes:**
> - Desktop installers support **64-bit Windows (`x64`)** and **64-bit Linux (`x64`)** only. There is no macOS build yet.
> - Windows installers are not Authenticode-signed, so Windows SmartScreen may show a warning before running. Verify the file using `SHA256SUMS.txt`.

---

## Which download file should I choose?

- **No install:** Use the [Web App](https://intabpdf.pages.dev) directly in your browser.
- **Windows:** Pick **`intabpdf-<version>-windows-x64-setup.exe`** for a regular install, or **`windows-x64-portable.zip`** if you prefer a portable folder.
- **Linux:** Pick **`.deb`** on Ubuntu/Debian or **`.rpm`** on Fedora/openSUSE. If you use another distro or are unsure, download **`.AppImage`**, allow running it (`chmod +x`), and open it.
- **Android:** Pick **`intabpdf-<version>-android-universal.apk`** if you do not know your phone's CPU type. Pick **`arm64-v8a`** for a smaller download on modern Android phones, or **`armeabi-v7a`** on older 32-bit ARM phones. Android APKs support **ARM processors only** (`arm64-v8a` and `armeabi-v7a`); `x86` and `x86_64` devices and emulators are not supported.

---

## Platform differences

All 13 PDF tools are available on Web, Windows, Linux, and Android, while viewing, saving, and device features differ by platform:

- **Web:** Runs tools in browser memory (`Web Workers`), opens PDFs in a new browser tab, and saves files as browser downloads (or via Web Share where supported). Does not include the embedded viewer route or camera scanner.
- **Desktop (Windows and Linux):** Adds the built-in PDF viewer, opens PDFs directly from your OS file manager or command line (up to `200 MiB` on launch), asks for confirmation before opening links inside a PDF, and saves files normally to disk.
- **Android (Android 7.0+ / API 24+, ARM only):** Adds the built-in PDF viewer, enforces a `100 MiB` native PDF-opening limit, saves into user-picked folders through Android's Storage Access Framework (keeping crash-recovery backups locally if replacing a file fails), and includes the camera/gallery **Document Scanner** and **Save to Device** share target.

---

## Privacy overview

- **Local file processing:** PDFs, images, and text stay on your device during processing. There are no accounts, no analytics, no ads, and no automatic uploads.
- **User-triggered outbound links:** External requests happen only when you choose an action, such as clicking a GitHub link, choosing **Search the web** in the viewer text menu (opens Google Search with up to 200 characters), or clicking an HTTP/HTTPS link inside a PDF (Desktop confirms first).
- **Local storage and temp files:** Web and Desktop store only UI preferences (such as theme and sidebar state) in browser storage. Android does not request the `INTERNET` permission; temporary cache files for opening, sharing, scanning, or saving stay in app-private storage and are cleaned up automatically.

See [docs/privacy.md](docs/privacy.md) for the full technical privacy rules.

---

## Quick start

1. Open the [Web App](https://intabpdf.pages.dev), or install the Windows, Linux, or Android package.
2. Pick a PDF tool on the home screen (or open a `.pdf` file on Desktop/Android to read it).
3. Choose your file, adjust any options, run the tool, and save the output file.

---

## Developer setup

You need **[Node.js](https://nodejs.org) 22.22.2+ on the Node 22 line (or Node 24.15+ on the Node 24 line)**. Building native Android APKs also needs **Java 21** and **Android SDK 36**.

```bash
git clone https://github.com/intabtools/intabpdf.git
cd intabpdf
npm install
npm run dev
```

Useful commands:

```bash
npm run lint              # Run ESLint
npm test                  # Run Vitest unit tests
npm run test:e2e          # Run Playwright Chromium tests
npm run build             # Build web app into dist/
npm run build:desktop     # Build web assets for Electron
npm run dist              # Package Electron installers into release/installers/
npm run android:build     # Sync web assets and build Android debug APKs
```

### Documentation

| Document | Topic |
|---|---|
| [Developer & Contributing Guide](docs/contributing.md) | Requirements, setup, scripts, PR flow, and checklist |
| [Platforms & Packaging](docs/platforms.md) | Web (Cloudflare Pages), Electron, and Android build details |
| [Architecture Guide](docs/architecture.md) | App layers, Web Workers, bundle splits, and Electron IPC |
| [Privacy Guide](docs/privacy.md) | Privacy rules, CSP headers, Electron and Android checks |
| [Folder Guide](docs/folder-guide.md) | Directory layout and file naming rules |
| [Adding a Tool](docs/adding-a-tool.md) | Step-by-step guide to adding a PDF tool |
| [API Reference](docs/api-reference.md) | Core interfaces, worker messages, and native bridges |
| [Code Quality](docs/code-quality.md) | Code, test, and accessibility habits |
| [Dependencies](docs/dependencies.md) | Dependency policy and tooling notes |
| [Commit Conventions](docs/commit-conventions.md) | Commit message format and prefixes |
| [Maintainer Guide](docs/maintainer-guide.md) | PR review, 5-job CI checks, and release process |
| [Decisions Log](docs/decisions.md) | Architecture Decision Records |

---

## Contributing

1. Create a feature branch from **`testing`** (for example, `fix/rotate-order` or `docs/update-readme`).
2. Make focused changes and run `npm run lint`, `npm test`, and `npm run build`.
3. Open a pull request targeting **`testing`**.
4. Maintainers review PRs on `testing` and promote verified changes from `testing` to **`main`**.

Read [docs/contributing.md](docs/contributing.md) before opening your first PR.

---

## Security and license

- Do not post security or privacy bugs in public issues. Follow [SECURITY.md](SECURITY.md) to report them privately.
- Released under the [MIT License](LICENSE). Third-party software notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
