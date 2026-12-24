# Privacy rules

InTabPDF processes PDFs on your device. No account is required. The app has no ads, tracking SDKs, analytics or automatic crash uploads. Do not add remote scripts, telemetry or unapproved network requests.

## What leaves the device

The browser downloads the site and loads additional code as you use tools. Scripts, styles, icons, the 8 embedded open-source Editor font families, and the PDF.js worker come from the same site (no remote Google Fonts or CDN requests). Desktop and Android bundle these assets for offline use. InTabPDF does not automatically send documents, names, passwords or processing results to a server.

- Project links open GitHub in your browser.
- **Search the web** sends up to 200 characters of selected Viewer text to Google. Avoid this with sensitive text.
- PDF links may lead to external sites. The embedded Viewer rejects URLs with credentials or control characters. Electron asks before opening HTTP or HTTPS links and warns about insecure HTTP. Browser PDF readers have their own policies.
- Sharing gives the chosen app a copy. Clipboard history and synced folders can keep copies outside InTabPDF. A cloud storage provider can upload files you choose to save there.

## Platform technical controls

### Web (Cloudflare Pages)

HTTP response headers in [`public/_headers`](../public/_headers) enforce:

```http
Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'self';
Permissions-Policy: camera=(), microphone=(), geolocation=()
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: no-referrer
```

- `connect-src 'self' blob:` allows same-origin bundle loading and local `blob:` PDF reads while blocking external network requests.
- `'wasm-unsafe-eval'` enables PDF.js WebAssembly fast paths.
- `'unsafe-inline'` in `style-src` supports canvas positioning and theme styles.
- Camera, microphone, and geolocation APIs are disabled via `Permissions-Policy`.
- Local storage holds theme, layout and sidebar preferences (`intab.theme`, `intab.shell`, `intab.sc`). The Viewer uses session storage for `intab.viewer.autohide`. No PDF bytes, filenames, or document history are stored.
- The web app ships a standards-compliant web app manifest (`public/manifest.webmanifest`) for lightweight standalone browser installation with no service worker, no Cache API offline caching, and no background asset downloads.
- Run `node scripts/test-csp-runtime.mjs` (after `npm run build`) to test runtime CSP compliance against `dist/`.

### Desktop (Electron)

Configured across [`electron/main.cjs`](../electron/main.cjs), [`electron/security.cjs`](../electron/security.cjs), and [`electron/preload.cjs`](../electron/preload.cjs):

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, and `allowRunningInsecureContent: false`.
- `onBeforeRequest`, `will-navigate`, `will-redirect`, `will-attach-webview`, and `setWindowOpenHandler` block external navigation and subrequests cleanly; only `clipboard-sanitized-write` and `clipboard-read` are allowed in permission handlers on trusted origins.
- IPC handlers check the caller. The crash reporter and auto-updater are off.
- `openExternalUrl` restricts non-PDF external links strictly to HTTPS URLs under `https://github.com/intabtools/intabpdf` or Google Search (`https://www.google.com/search`). Links clicked inside PDF annotations require `openPdfExternalUrl` user confirmation.
- File reads launched from OS arguments or file associations enforce a `200 MiB` limit (`MAX_PDF_BYTES`).

### Android (Capacitor + native Kotlin/Java)

- Does **not** declare `android.permission.INTERNET` and does **not** request legacy broad storage permissions (`READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`, `MANAGE_EXTERNAL_STORAGE`).
- Declares only `android.permission.CAMERA` (with `android.hardware.camera` marked `required="false"`) for the on-device document scanner.
- Opening PDFs (`NativePdfPolicy`, `NativePdfLaunchCoordinator`): accepts only `content://` URIs, rejects own FileProvider authorities and malformed URIs, checks `%PDF-` header within 1024 bytes, enforces a `100 MiB` (`100 * 1024 * 1024` bytes) ceiling both natively and in TypeScript, copies via atomic temp swap to `cacheDir/external_launch.pdf`, and cleans stale files automatically.
- Saving & recovery (`DocumentSavePlugin`): uses Android's Storage Access Framework (`OPEN_DOCUMENT_TREE`, `CREATE_DOCUMENT`), stores only the user's chosen destination URI in `SharedPreferences("intabpdf_saf_save_prefs")`, stages writes in `cacheDir/saf_save_staging/` (6-hour stale cleanup), and keeps crash-recovery backups only after failed/interrupted replacements in **`noBackupFilesDir/saf_recovery_backups`** (automatically migrating any legacy `filesDir/saf_recovery_backups` entries with SHA-256 verification).
- Android stages saves and outgoing PDFs in chunks of 1 MiB by default. A completed share uses a read-only FileProvider grant for a file under `cacheDir/share_tmp/`. Copies become eligible for cleanup after 15 minutes. Cleanup can run later, and it cannot remove copies kept by recipients.
- Scanner sessions and output under `cacheDir/scanner_sessions/` and `cacheDir/scanner_outputs/` have a 24-hour stale cleanup threshold. The incoming save action streams up to 50 shared content URIs to a location you choose.
- If recovery is needed, export and verify the backup before confirming deletion. Never include document paths, text, passwords or provider error details in diagnostic logs.

## Reviewer verification checklist

| Allowed | Not allowed |
|---|---|
| Same-origin bundles and bundled fonts/workers | Analytics, ads, telemetry, crash uploaders, CDNs |
| Explicit user clicks to repo links, viewer **Search the web** (max 200 chars), or PDF annotation links (confirmed on Desktop) | Automatic network calls carrying filenames, paths, or document data |
| UI preferences (`intab.theme`, `intab.shell`, `intab.sc`) and session viewer auto-hide state | Persisting document contents or "recent files" lists |
| Transient on-device Android cache files and recovery backups until confirmed deletion | Keeping hidden document copies or uploading user files |

See [SECURITY.md](../SECURITY.md) for reporting vulnerabilities privately.
