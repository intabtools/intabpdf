<p align="center">
  <img src="public/favicon.svg" alt="InTabPDF logo" width="80" height="80">
</p>

<h1 align="center">InTabPDF</h1>

<p align="center">
  Free, open-source PDF tools that process documents locally on your device.<br>
  No accounts. No tracking. No ads. No automatic uploads.
</p>

<p align="center">
  <a href="https://intabpdf.pages.dev"><strong>Try Web App</strong></a>
  &middot;
  <a href="https://github.com/intabtools/intabpdf/releases/latest"><strong>Download Latest Release</strong></a>
  &middot;
  <a href="docs/contributing.md"><strong>Developer &amp; Contributing Guide</strong></a>
  &middot;
  <a href="SECURITY.md"><strong>Security</strong></a>
  &middot;
  <a href="LICENSE"><strong>MIT License</strong></a>
</p>

---

## What InTabPDF does

InTabPDF gives you 13 everyday PDF tools across Web, Windows, Linux, and Android:

- **Create:** Convert images (`JPG`, `PNG`, `WebP`) or plain text into PDFs.
- **Organize:** Merge multiple PDFs, split pages out, reorder pages, rotate pages, and remove pages.
- **Shrink & secure:** Compress PDFs (presets or target size), encrypt/protect PDFs with passwords and permissions, and unlock supported encrypted PDFs (`RC4` and `AES-256`) when you know the password.
- **Sign & export:** Stamp visual signatures (drawn, typed, or uploaded image, with an optional date; these are visual stamps, not cryptographic signatures), export pages as `PNG`/`JPEG` images (or `.zip`), and extract text to `.txt`.
- **Read:** View PDFs in a built-in reader on Desktop and Android (zoom, search, page thumbnails, distraction-free reading mode), or open PDFs in your browser's PDF tab on the Web.
- **Android extras:** Scan multi-page paper documents using your phone camera or gallery, and save shared files from other apps with **InTabPDF - Save to Device**.

---

## Download and installation

All desktop installers and Android APKs are published on **[GitHub Releases](https://github.com/intabtools/intabpdf/releases/latest)**. Every release includes `SHA256SUMS.txt` and a GPG signature (`SHA256SUMS.txt.asc`) so you can verify downloads.

| Platform | File format (`<version>` = release version, e.g. `2.2.0`) | Best for |
|---|---|---|
| **Web** | [intabpdf.pages.dev](https://intabpdf.pages.dev) | Use immediately in any modern browser (no install) |
| **Windows (x64)** | `intabpdf-<version>-windows-x64-setup.exe` | Standard Windows installer (**recommended for Windows**) |
| **Windows (x64)** | `intabpdf-<version>-windows-x64-portable.zip` | Extract and run without installing |
| **Linux (x64)** | `intabpdf-<version>-linux-x64.AppImage` | Single portable executable for most Linux distros (**recommended if unsure**) |
| **Linux (x64)** | `intabpdf-<version>-linux-x64.deb` | Debian, Ubuntu, Linux Mint, Pop!\_OS |
| **Linux (x64)** | `intabpdf-<version>-linux-x64.rpm` | Fedora, RHEL, openSUSE |
| **Linux (x64)** | `intabpdf-<version>-linux-x64.tar.gz` | Manual extraction on any x64 Linux distro |
| **Android (ARM only)** | `intabpdf-<version>-android-universal.apk` | Most Android phones and tablets (**recommended for most users**) |
| **Android (ARM64)** | `intabpdf-<version>-android-arm64-v8a.apk` | Smaller download for modern 64-bit ARM devices |
| **Android (ARMv7)** | `intabpdf-<version>-android-armeabi-v7a.apk` | Older 32-bit ARM Android devices |

> **Note:** Desktop packages are built for **64-bit Windows (`x64`)** and **64-bit Linux (`x64`)** (no macOS build yet). Windows installers are not Authenticode-signed, so Windows SmartScreen may show a prompt before running. Verify your download using `SHA256SUMS.txt`.

---

## Which download file should I choose?

- **Just want a quick PDF task?** Open the [Web App](https://intabpdf.pages.dev). Nothing to install.
- **Using Windows?** Download **`intabpdf-<version>-windows-x64-setup.exe`** for a regular installer, or **`windows-x64-portable.zip`** if you prefer not to install.
- **Using Linux?** Choose **`.deb`** on Ubuntu/Debian or **`.rpm`** on Fedora/openSUSE. On other distros (or if unsure), download **`intabpdf-<version>-linux-x64.AppImage`**, mark it executable (`chmod +x`), and run it.
- **Using Android?** Download **`intabpdf-<version>-android-universal.apk`** if you are unsure which CPU architecture your phone has. Choose **`arm64-v8a`** for a smaller download on modern Android phones, or **`armeabi-v7a`** for older 32-bit ARM devices. Android builds support **ARM processors only** (`arm64-v8a` and `armeabi-v7a`); `x86` and `x86_64` devices/emulators are not supported.

---

## Platform support

All 13 PDF tools work identically on **Web**, **Windows**, **Linux**, and **Android**:

- **Web:** Browser-based tools plus native browser PDF viewing in a new tab.
- **Windows & Linux (Electron):** Built-in PDF reader, desktop file associations (open PDFs directly with InTabPDF), and up to `200 MiB` OS-launch PDF limit.
- **Android (Capacitor, Android 7.0+ / API 24+):** Built-in PDF reader, native CameraX + OpenCV document scanner, **Save to Device** share target, folder-based saving via Android's Storage Access Framework, and `100 MiB` native PDF-opening safety ceiling.

---

## Privacy overview

- **Local document processing:** Your PDFs, images, and text are processed locally on your device. There are no accounts, no analytics, no ads, and no automatic document uploads.
- **Outbound network activity:** InTabPDF only opens external URLs when you choose to do so, such as clicking repository links, picking **Search the web** on selected text in the PDF viewer (opens Google Search with up to 200 characters), or clicking an HTTP/HTTPS link inside a PDF (Desktop asks for confirmation first).
- **Local storage & temporary files:**
  - Web and Desktop keep only small UI preferences (`intab.theme`, `intab.shell`, sidebar collapse, distraction-free autohide state) in browser storage.
  - Android does not request the `INTERNET` permission. Temporary cache copies used for opening, sharing, scanning, or saving files stay in app-private storage and are cleaned up automatically; crash-recovery backups remain locally in app storage only if a file replacement fails until you export and confirm deletion.
- Read [Privacy Rules & Architecture](docs/privacy.md) for exact technical details.

---

## Quick start (for users)

1. Open the [Web App](https://intabpdf.pages.dev) or launch the installed Desktop / Android app.
2. Pick a tool from the home screen (or open/share a `.pdf` file on Desktop/Android to read it).
3. Drop or choose your files, adjust options, run the tool, and save the output file to your device.

---

## Developer setup

Requires **[Node.js](https://nodejs.org) 22.12+ (or 24+)**. Building native Android APKs also requires **Java 21** and **Android SDK 36**.

```bash
git clone https://github.com/intabtools/intabpdf.git
cd intabpdf
npm install
npm run dev
```

Common commands:

```bash
npm run lint                                   # ESLint checks
npm test                                       # Vitest unit & core tests
npm run test:e2e                               # Playwright browser end-to-end tests
npm run build                                  # Production Web bundle (dist/)
npm run build:desktop                          # Web assets built for Electron
npm run dist                                   # Package Electron desktop installers
npm run android:build                          # Sync web assets and build Android debug APKs
```

### Project documentation

- **[Developer & Contributing Guide](docs/contributing.md):** prerequisites, setup, commands, workflow, and PR checklist
- **[Platforms & Packaging](docs/platforms.md):** Web (Cloudflare Pages), Electron desktop, and Android details
- **[Architecture](docs/architecture.md):** module layers, Web Worker pipeline, Electron IPC, and bundle splitting
- **[Folder Guide](docs/folder-guide.md):** directory layout, file placement, and naming rules
- **[Privacy Rules](docs/privacy.md):** privacy rules, CSP headers, Electron and Android boundaries
- **[Adding a Tool](docs/adding-a-tool.md):** step-by-step guide to adding a new PDF tool
- **[API Reference](docs/api-reference.md):** internal TypeScript, worker, and native bridge contracts
- **[Code Quality](docs/code-quality.md)** · **[Dependencies](docs/dependencies.md)** · **[Commit Conventions](docs/commit-conventions.md)** · **[Maintainer Guide](docs/maintainer-guide.md)** · **[Decisions Log](docs/decisions.md)**

---

## Contributing

Contributions of code, bug reports, tests, and documentation improvements are welcome:

1. Create a feature branch from **`testing`** (for example, `fix/rotate-page-order` or `docs/update-setup`).
2. Make focused changes, run `npm run lint`, `npm test`, and relevant builds locally.
3. Open a pull request targeting **`testing`**.
4. Maintainers review PRs on `testing` and promote verified releases from `testing` to **`main`**.

Read [docs/contributing.md](docs/contributing.md) for the full guide.

---

## Security and license

- **Security & privacy bugs:** Do not post public issues for vulnerabilities. Report privately by following [SECURITY.md](SECURITY.md).
- **License:** Released under the [MIT License](LICENSE). Third-party software copyright and license notices are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
