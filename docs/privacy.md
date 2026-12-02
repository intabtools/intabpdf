# Privacy rules

InTabPDF processes documents locally on the user's device. Privacy is a hard requirement for every change: PRs that add tracking, remote scripts, or unapproved outbound requests cannot be merged.

## Core privacy commitments

- **No automatic uploads:** No network request automatically sends user files, filenames, or document contents to any server.
- **No analytics, telemetry, or ads:** No tracking SDKs, crash-reporting uploads, or advertising scripts exist on any platform.
- **No accounts or logins:** All features work without registration.
- **No remote runtime assets:** Scripts, stylesheets, icons, and the PDF.js worker are bundled inside the app (no CDN requests).
- **No cloud document history:** Documents are processed locally in memory on Web and Desktop. On Android, temporary app-private cache files used while opening, sharing, scanning, or saving documents are cleaned up automatically; crash-recovery backups remain locally in app storage only if a file replacement fails or is interrupted until the user exports and confirms deletion.

## Verified outbound network behavior

Only explicitly user-initiated actions can trigger outbound navigation or browser requests:

1. **Project links:** Opening repository or release pages (`https://github.com/intabtools/intabpdf`, `https://github.com/intabtools/intabpdf/releases`) from navigation/About/home download controls.
2. **Viewer "Search the web":** Choosing **Search the web** in the viewer selection menu opens `https://www.google.com/search?q=...` in the user's browser with up to 200 characters of explicitly selected text.
3. **Clickable links inside PDF documents:** Clicking an external `http://` or `https://` link inside a rendered PDF page opens that URL (`isValidExternalUrl` rejects embedded credentials and control characters). On Electron Desktop, `openPdfExternalUrl` always prompts with a native confirmation dialog first and warns explicitly for insecure `http:` URLs.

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
- Browser local storage stores only UI preferences (`intab.theme`, `intab.shell`, sidebar collapse `intab.sc`) and session viewer auto-hide state (`intab.viewer.autohide`). No PDF bytes, filenames, or document history are stored.
- Run `node scripts/test-csp-runtime.mjs` (after `npm run build`) to test runtime CSP compliance against `dist/`.

### Desktop (Electron)

Configured across [`electron/main.cjs`](../electron/main.cjs), [`electron/security.cjs`](../electron/security.cjs), and [`electron/preload.cjs`](../electron/preload.cjs):

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, and `allowRunningInsecureContent: false`.
- `onBeforeRequest`, `will-navigate`, `will-redirect`, `will-attach-webview`, and `setWindowOpenHandler` block external navigation and subrequests cleanly; only `clipboard-sanitized-write` and `clipboard-read` are allowed in permission handlers on trusted origins.
- Crash reporter and auto-updater are off.
- `openExternalUrl` restricts non-PDF external links strictly to HTTPS URLs under `https://github.com/intabtools/intabpdf` or Google Search (`https://www.google.com/search`). Links clicked inside PDF annotations require `openPdfExternalUrl` user confirmation.
- File reads launched from OS arguments or file associations enforce a `200 MiB` limit (`MAX_PDF_BYTES`).

### Android (Capacitor + native Kotlin/Java)

- Does **not** declare `android.permission.INTERNET` and does **not** request legacy broad storage permissions (`READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`, `MANAGE_EXTERNAL_STORAGE`).
- Declares only `android.permission.CAMERA` (with `android.hardware.camera` marked `required="false"`) for the on-device document scanner.
- Opening PDFs (`NativePdfPolicy`, `NativePdfLaunchCoordinator`): accepts only `content://` URIs, rejects own FileProvider authorities and malformed URIs, checks `%PDF-` header within 1024 bytes, enforces a `100 MiB` (`100 * 1024 * 1024` bytes) ceiling both natively and in TypeScript, copies via atomic temp swap to `cacheDir/external_launch.pdf`, and cleans stale files automatically.
- Saving & recovery (`DocumentSavePlugin`): uses Android's Storage Access Framework (`OPEN_DOCUMENT_TREE`, `CREATE_DOCUMENT`), stores only the user's chosen destination URI in `SharedPreferences("intabpdf_saf_save_prefs")`, stages writes in `cacheDir/saf_save_staging/` (6-hour stale cleanup), and keeps crash-recovery backups only after failed/interrupted replacements in **`noBackupFilesDir/saf_recovery_backups`** (automatically migrating any legacy `filesDir/saf_recovery_backups` entries with SHA-256 verification).
- Sharing & scanner: viewer sharing cleans temporary `.share_tmp_*` cache copies automatically; scanner stores transient session/output files in `cacheDir/scanner_sessions/` and `cacheDir/scanner_outputs/` (24-hour stale cleanup); **Save to Device** streams shared `content://` URIs (up to 50 items) directly to user-selected SAF locations.

## Reviewer verification checklist

| Allowed | Not allowed |
|---|---|
| Same-origin bundles and bundled fonts/workers | Analytics, ads, telemetry, crash uploaders, CDNs |
| Explicit user clicks to repo links, viewer **Search the web** (max 200 chars), or PDF annotation links (confirmed on Desktop) | Automatic network calls carrying filenames, paths, or document data |
| UI preferences (`intab.theme`, `intab.shell`, `intab.sc`) and session viewer auto-hide state | Persisting document contents or "recent files" lists |
| Transient on-device Android cache files and recovery backups until confirmed deletion | Keeping hidden document copies or uploading user files |

See [SECURITY.md](../SECURITY.md) for reporting vulnerabilities privately.
