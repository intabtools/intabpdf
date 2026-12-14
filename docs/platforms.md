# Platforms & builds

InTabPDF builds **Web**, **Desktop (Electron)**, and **Android (Capacitor)** targets from a single TypeScript + React codebase (`src/`). All 13 PDF tools work across all platforms.

## 1. Platform detection & styling

Platform resolution lives in [`src/platform/index.ts`](../src/platform/index.ts) via `getPlatformType()`:

1. Explicit URL query override (`?platform=web|electron|android`) for testing.
2. Native Capacitor runtime (`Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'`).
3. Electron runtime (`window.intab !== undefined`, `Electron` user agent, or desktop build mode).
4. Default `'web'`.

[`src/components/ShellContainer.tsx`](../src/components/ShellContainer.tsx) writes `data-platform` (`web` | `electron` | `android`) and `data-shell` (`web` | `app`) on `<div id="root">` for CSS-only platform rules (such as mobile hidden scrollbars vs. desktop floating 6px thumbs vs. standard web scrollbars in [`src/styles/base.css`](../src/styles/base.css)).

## 2. Web platform & Cloudflare Pages hosting

- **PDF viewing:** Redirects `/viewer` to `/` and opens PDFs in a new browser tab (`openPdfInNewTab` in [`src/platform/webPdf.ts`](../src/platform/webPdf.ts)) using a `blob:` URL with `#filename=...` (auto-revoked after 10 minutes or on `beforeunload`). Falls back to download toast if popups are blocked.
- **Saving & sharing:** Uses Web Share API Level 2 when supported, otherwise triggers an in-memory `Blob` download (`URL.revokeObjectURL` after 1 second).
- **Cloudflare Pages deployment:**
  - Branch: `main` (preview deployments for pull requests)
  - Build command: `npm run build` → output directory `dist`
  - Recommended Node version: `22`
  - Security headers (`Content-Security-Policy`, `Permissions-Policy`, `X-Frame-Options`, `Referrer-Policy`) live in [`public/_headers`](../public/_headers); see [Privacy Rules](privacy.md)
  - The web build generates route HTML, canonical metadata, robots, sitemap, redirects and a real 404 page. See [website routing and search indexing](website-seo.md) for deployment and verification.

## 3. Desktop platform (Electron on Windows and Linux x64)

- **Architectures & outputs:** Packaged with `electron-builder` into `release/installers/`:
  - Windows x64: `intabpdf-<version>-windows-x64-setup.exe` (`nsis`), `intabpdf-<version>-windows-x64-portable.zip` (`zip`)
  - Linux x64: `intabpdf-<version>-linux-x64.{AppImage,deb,rpm,tar.gz}`
  - macOS builds are deferred (no macOS icons or signing setup yet).
- **Optimization & notices:** Bundles all frontend and PDF dependencies into `dist/` via Vite with zero runtime `node_modules/` in `package.json`, maximum `asar`/installer compression, `electronLanguages: ["en-US"]`, plus root `LICENSE` and `THIRD_PARTY_NOTICES.md`.
- **Capabilities & limits:** Embedded PDF viewer (`/viewer`, zoom, search, thumbnails, window fullscreen & distraction-free reading mode), OS PDF file association / CLI open handling via `electron/args.cjs` (`200 MiB` file size limit in `electron/main.cjs`), and hardened preload isolation. See [Architecture Guide](architecture.md#4-electron-ipc-bridge-architecture) and [Privacy Rules](privacy.md#desktop-electron).

## 4. Android platform (Capacitor, ARM only)

- **Toolchain & ABI splits (`android/app/build.gradle`, `android/variables.gradle`):**
  - Java 21, AGP `8.13.0`, Kotlin `2.2.10`, `minSdkVersion = 24`, `compileSdkVersion = 36`, `targetSdkVersion = 36`.
  - Targets **ARM only** (`armeabi-v7a`, `arm64-v8a`, and `universalApk true`), explicitly excluding `x86` and `x86_64`.
  - Variant `versionCode` uses `baseVersionCode * 10 + suffix` (`universal`: `0` → `60`; `armeabi-v7a`: `1` → `61`; `arm64-v8a`: `2` → `62` for base code `6`).
  - Release outputs produced by Gradle: `app-universal-release.apk`, `app-arm64-v8a-release.apk`, `app-armeabi-v7a-release.apk`.
- **Native capabilities:**
  - **External PDF opening (`NativePdfPlugin` / `NativePdfLaunchCoordinator`):** Validates `content://` URIs (excluding own FileProvider), enforces a `100 MiB` (`100 * 1024 * 1024` bytes) ceiling aligned with TypeScript (`ANDROID_MAX_PDF_BYTES`), verifies `%PDF-` header, and stages atomically at `cacheDir/external_launch.pdf`.
  - **SAF save & recovery (`DocumentSavePlugin` / `SafSaveRepository`):** Stages in `cacheDir/saf_save_staging/`, saves via Android Storage Access Framework (`OPEN_DOCUMENT_TREE`) to user-chosen folders, handles case-insensitive file collisions (`Replace` / `Save as new name` / `Cancel`) via staged swap or verified `"wt"` write, and stores recovery backups on failed replacement in `noBackupFilesDir/saf_recovery_backups` (with SHA-256-verified migration from legacy `filesDir/saf_recovery_backups`).
  - **Share & Save to Device:** Viewer sharing stages `.share_tmp_*` in cache for `@capacitor/share`; `SaveToDeviceActivity` receives `ACTION_SEND` / `ACTION_SEND_MULTIPLE` (`content://` URIs, up to 50 items) and streams directly to SAF.
  - **Document scanner (`DocumentScannerPlugin` / `ScannerActivity`):** Android-only multi-page scanner powered by CameraX (`1.5.0`) + OpenCV (`4.12.0`) + Android `PdfDocument`.
- **Pre-build guards:** Gradle `preBuild` runs `checkWebAssets` to ensure `npm run sync:android` has generated `android/app/src/main/assets/public/index.html`, and release tasks (`assembleRelease`, `bundleRelease`, `packageRelease`) depend on `checkReleaseSigning`.
- **Note on `scripts/cap.cjs`:** `@capacitor/cli` v8 declares a `>=22.0.0` Node engine requirement; `npm run cap` invokes `@capacitor/cli/dist/index` so Node 20 environments that only sync web assets avoid engine-check errors, while CI, release packaging, and Vitest 5 target Node 22.

For build/test commands, see the [Developer & Contributing Guide](contributing.md).
