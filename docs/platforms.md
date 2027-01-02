# Platforms and builds

## Installation

Use the [web app](https://intabpdf.pages.dev/) without installing anything, or choose a package from the [latest GitHub release](https://github.com/intabtools/intabpdf/releases/latest). Desktop and Android include the tools needed to work offline.

- **Windows x64** — Run the assisted setup EXE (choose your install directory, optional desktop shortcut, Start Menu shortcut, and PDF Open With registration; never launches automatically after install and never silently changes your default PDF viewer). To make InTabPDF your default PDF app, use **About → Open Default Apps settings** on Windows. Uninstall removes app-owned shortcuts and registrations while preserving user data and unrelated associations. For a portable copy, extract the entire ZIP before launching. The Windows packages lack Authenticode signatures; SmartScreen may warn about the publisher. Verify the download before opening it.
- **Linux x64** — Choose the DEB for Debian or Ubuntu, the RPM for Fedora or openSUSE, or extract the tar.gz archive manually. For the AppImage, make the downloaded file executable and run it directly.
- **Web (installable standalone app)** — Ordinary visits load tools on demand with no service worker or custom offline caching. Compatible browsers (such as Chrome/Edge on desktop and Android) can install the site to the home screen or app launcher in standalone mode using `/manifest.webmanifest` (including maskable icons). Because no service worker caches the site, offline availability in the web app is not guaranteed; browser support for standalone installation varies (Safari uses **Add to Home Screen** on iOS/iPadOS and **Add to Dock** on macOS; Firefox desktop does not expose native web app installation). For reliable offline use, download the Windows, Linux or Android app.
- **Android 7 or later** — Open the signed APK on the device. Choose the universal APK if unsure, or download the smaller arm64-v8a or armeabi-v7a package for your processor. All three contain ARM code only. There are no x86 or x86_64 APKs.
- There is no macOS desktop package. Use the web app on other platforms.

### Verify a download

Download the package, `SHA256SUMS.txt` and its detached signature `SHA256SUMS.txt.asc` from the same release. If any are missing, check whether packaging has finished. With a trusted copy of the maintainer's public key, run `gpg --verify SHA256SUMS.txt.asc SHA256SUMS.txt`. Check the signing key fingerprint against a trusted source. A checksum alone only checks that the file matches the list.

For example, run these commands from your download directory on Linux. Replace `X.Y.Z` with the release number. Check that your exact file reports `OK` before running it.

```sh
sha256sum --ignore-missing -c SHA256SUMS.txt
chmod +x intabpdf-X.Y.Z-linux-x64.AppImage
./intabpdf-X.Y.Z-linux-x64.AppImage
```

On Windows run `Get-FileHash .\intabpdf-X.Y.Z-windows-x64-setup.exe -Algorithm SHA256` in PowerShell. Compare the entire hash with the matching filename. Stop if verification fails. See the [release checklist](maintainer-guide.md#release-checklist) for exact package names and the Android certificate fingerprint.

## Opening and saving

All platforms share the PDF tools. The web app opens PDFs in a browser tab using a [local Blob URL](../src/platform/webPdf.ts). If the browser blocks the tab, download the PDF. The app tracks viewing URLs for cleanup after ten minutes or on unload. Web and desktop saves start downloads through the browser or Electron. Starting a download cannot confirm that the file reached disk. The [sharing helper](../src/platform/share.ts) checks browser support for sharing files through Web Share.

### Combine Pages

Open one PDF, then use **Crop** and **Add content** to arrange the sheets. The toolbar keeps the title **Combine Pages**. Open **More actions** to read the full source name or edit **Output file name**. **Preview** shows the generated PDF. **Back to editing** returns to the arrangement. Use **Save PDF** from either view. Cropping changes what is visible and does not securely remove underlying content.

On Windows and Linux, the native window title shows the source basename while editing and the output name on the result screen. An asterisk marks edits or a pending result. Completing the download displays the saved basename, including a rename in the save dialog. Cancelling leaves the result available for retry. The source remains unchanged. Returning to the empty tool shows **Combine Pages — InTabPDF** and returning Home shows **InTabPDF**.

Review any compatibility warning before exporting. If an arrangement would remove accessibility tags, reading order and alternative descriptions can be lost. Review the consequences and explicitly allow the listed changes, or keep the original pages. Excluding attachments on omitted pages requires a separate choice. Changing the arrangement resets consent. Shared attachments can remain elsewhere in the document. The worker checks the plan again and refuses unsafe changes.

Android sends the full PDF unchanged to the system print service. Choose paper size and page range in Android and check the preview before printing. The system print service and printer determine scaling and printable margins.

### Viewer, Editor and Android storage

Desktop and Android include a PDF.js Viewer with search, thumbnails, text selection where allowed, zoom from 25% to 400% and distraction-free reading. On desktop you can also use trackpad zoom, window fullscreen and multiple independent windows. Opening a PDF through a desktop file association or command line has a 200 MiB limit. Android external opens have a 100 MiB limit. Tools can impose lower limits.

All platforms include the **PDF Editor** (`/editor`, and directly from the Viewer on desktop and Android) for overlay editing of PDFs up to 16 MiB and 50 pages: text boxes with optional outlines, 11 offline fonts (3 Standard 14 + 8 embedded open-source families; complex-script shaping is not yet supported), shapes, arrows, 9 vector symbols, freehand drawings, signatures, direct printing and reversibly cropped images (visual only, not secure redaction). Existing embedded PDF text is not rewritten.

On Android, choose a destination folder in the system picker. The app remembers the folder. If a name already exists, replace the file, save under a new name or cancel. If replacement fails, follow any recovery prompt. Export the backup and check the copy before confirming deletion.

On Android, **Share PDF** sends a PDF to an app you choose. To save files from another app, use its share sheet and choose InTab PDF's save action. It accepts up to 50 shared content URIs. The Android scanner can capture or import several pages, crop and filter them, then create a PDF.

## Build details

See [development commands](contributing.md) for setup. Each asset build writes to `dist/`. Build the intended platform last.

- [Platform detection](../src/platform/index.ts) checks the testing override (`?platform=web|electron|android`), Capacitor, then Electron and defaults to web. The override cannot provide native APIs. [ShellContainer](../src/components/ShellContainer.tsx) sets `data-platform` and `data-shell` on the HTML element for [platform styles](../src/styles/base.css).
- Cloudflare Pages publishes `dist/` from `main` after `npm run build`. Only this build generates public HTML and route titles. See [website routing](website-seo.md) and [security headers](../public/_headers).
- Electron uses native window decorations and validates per-window document titles for Viewer, Editor and Combine Pages. Only basenames enter document titles. Electron Builder writes packages to `release/installers/` with ASAR, maximum compression, en-US resources, the license and third-party notices. Vite bundles frontend dependencies. See [Electron IPC](architecture.md#4-electron-ipc-bridge-architecture).
- Android uses Capacitor, Java 21, AGP 8.13.0, Kotlin 2.2.10 and SDK 36 (minimum API 24). CameraX 1.5.0, OpenCV 4.12.0 and Android PdfDocument power the scanner. See [native storage and permissions](privacy.md#android-capacitor--native-kotlinjava).
- [Gradle](../android/app/build.gradle) checks for synced web assets before building and checks signing credentials for release tasks. The output version code is ten times the base code plus 0 for universal, 1 for armeabi-v7a or 2 for arm64-v8a. Gradle produces `app-universal-release.apk`, `app-armeabi-v7a-release.apk` and `app-arm64-v8a-release.apk` before release renaming.
