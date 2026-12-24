# Architecture guide

The web, Electron and Android apps share the same React tools. Document operations run locally. Platform adapters handle opening, saving and sharing files.

## 1. Layer boundaries

```mermaid
flowchart TD
    Config["src/config (screens, version)"] --> Shell["src/components (AppShell, WebShell)"]
    Registry["src/tools (registry, toolDefinitions)"] --> Pages["src/pages & src/viewer"]
    Pages --> Modules["src/tools/modules (lazy UI tools)"]
    Modules --> WorkerService["src/core/worker/service"]
    WorkerService --> WebWorker["src/core/worker/pdfWorker"]
    WorkerService -.->|Fallback| Core["src/core (pure byte operations)"]
    WebWorker --> Core
    Pages --> Platform["src/platform (web, electron, android adapters)"]
```

- **`src/config/`:** App version (`APP_VERSION` in `version.ts`), build-time feature flags (`features.ts`: PDF Editor enabled by default in 2.5.0 unless `VITE_ENABLE_EDITOR=false`), and per-platform screen visibility/routing (`screens.ts`: `/viewer` is disabled on `web`, active on `electron` and `android`).
- **`src/tools/`:** Single authoritative registry (`toolDefinitions.ts`, re-exported via `registry.ts`) containing all 13 PDF tools (`availability: 'available'`) across 4 categories (`Create`, `Organize`, `Shrink and secure`, `Sign and convert`). Each tool lazy-loads via `getToolComponent(tool)` with no router edits needed. (The Android-only `DocumentScanner` feature is surfaced conditionally outside `TOOLS` via `useScanDocument.ts`.)
- [AppRouter](../src/platform/AppRouter.tsx) uses `createBrowserRouter` on web and `createHashRouter` in packaged apps. Vite uses `/` and `./` respectively. [App](../src/App.tsx) imports HomePage directly and lazy-loads ToolPage, ViewerPage, EditorPage and AboutPage.
- The [web generator](website-seo.md) prerenders empty screens with a memory router. The site hydrates the generated HTML. Keep tool descriptions in [pages.ts](../src/web/pages.ts) in sync with the registry.
- `src/core/` holds PDF, text and ZIP operations. Keep byte transformations independent of React and native APIs. PDF.js and canvas work have separate rendering lifecycles.
- **`src/editor/`:** Overlay PDF editor (`EditorPage`, `EditorInspector`, `PageSurface`, `prepare`) with 3 Standard 14 fonts and 8 lazy-loaded, SHA-256 pinned open-source static TrueType font families stored once under `public/fonts/editor/` and fetched directly by both the main thread and ES module Web Worker (`src/core/editor/bundledFonts.ts`).
- **`src/viewer/`:** Embedded PDF.js reader used on Desktop and Android (canvas rendering, text layer, search, zoom 25% to 400%, thumbnail drawer, window fullscreen, and distraction-free layout toggle).

## 2. Code splitting & bundle chunks

Vite (`vite.config.ts`) uses `worker: { format: 'es' }` and splits heavy PDF libraries into dedicated on-demand chunks (`vendor-pdfjs`, `vendor-pdflib`, `vendor-react`, `vendor-lucide`), separate route chunks, lazy per-tool UI chunks, and `pdfWorker` / `pdf.worker.min` workers so initial startup stays lightweight. Shared `.ttf` font files live once in `public/fonts/editor/` with zero base64 JS wrapper duplication. On the web, `scripts/prerender.tsx` links `/manifest.webmanifest` for lightweight browser installation without any service worker or custom offline cache.

## 3. Web Worker pipeline (`src/core/worker/`)

```mermaid
sequenceDiagram
    participant UI as Tool UI
    participant Svc as pdfProcessingService
    participant W as pdfWorker
    participant Core as src/core
    UI->>Svc: execute(operation, payload)
    Svc->>W: postMessage (sliced transferable buffers)
    W->>Core: pure PDF function
    Core-->>W: Uint8Array result
    W-->>Svc: postMessage result
    Svc-->>UI: Promise<Uint8Array>
```

- **Defensive buffer slicing:** Input `Uint8Array`s are sliced before transfer so caller buffers stay intact if the user retries or falls back to the main thread.
- **Timeouts & cancellation:** Default timeouts are `60s` (`rotate`, `remove-pages`, `text-to-pdf`, `reorder`, `sign`, `protect`, `unlock`), `120s` (`merge`, `split`), and `180s` (`compress`, `images-to-pdf`), overridable via `timeoutMs`. Passing `AbortSignal` aborts queued tasks, terminates active workers immediately, and propagates cancellation to main-thread fallbacks.
- **Fallback:** If a worker fails to start, the service retries that operation on the main thread. After three consecutive failures it stops trying to spawn workers. PDF.js tools (`pdf-to-images`, `extract-text`) use `pdfjs-dist` and its bundled worker directly.

The service dispatches one queued operation at a time and uses a dedicated worker for each. In Compress, Preserve text uses this service. Image-only uses PDF.js and renders one visible page at a time. [The solver](../src/tools/modules/compress/imageOnlyTarget.ts) measures complete output files and bounds candidate reuse. Color and grayscale use JPEG. Black and white uses [packed bits](../src/core/monochrome.ts) and Flate. See [limits and cancellation](api-reference.md#image-only-compression).

## 4. Electron IPC bridge architecture

[`electron/main.cjs`](../electron/main.cjs), [`electron/preload.cjs`](../electron/preload.cjs), [`electron/security.cjs`](../electron/security.cjs), and [`electron/args.cjs`](../electron/args.cjs) enforce `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, and `allowRunningInsecureContent: false`.

The main process validates IPC senders. The `window.intab` preload API exposes these operations.

- `hasPendingPdf()` / `clearPendingPdf()`
- `onOpenPdf(cb)` / `onOpenPdfStart(cb)` / `onOpenPdfError(cb)`
- `openExternalUrl(url)` (HTTPS-only allowlist: canonical GitHub repository & Google Search)
- `openPdfExternalUrl(url)` (`http:` / `https:` links inside PDF annotations after native user confirmation dialog)
- `copyText(text)` / `setViewerCopyAllowed(allowed)` / `onContextSelectAll(cb)`
- `openDefaultAppsSettings()` (zero-argument IPC restricted to `process.platform === 'win32'` and trusted main frames; opens `ms-settings:defaultapps`)

See [Privacy Rules](privacy.md) for platform security details, [Platforms & Builds](platforms.md) for Web/Desktop/Android packaging behavior, and [API Reference](api-reference.md) for full TypeScript signatures.
