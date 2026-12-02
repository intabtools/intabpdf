# Architecture guide

InTabPDF is a client-only application across Web, Electron Desktop, and Capacitor Android. All 13 PDF tools share pure TypeScript document logic in `src/core/`, while platform shells stay thin under `src/platform/`, `electron/`, and `android/`.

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

- **`src/config/`:** App version (`APP_VERSION` in `version.ts`) and per-platform screen visibility/routing (`screens.ts`: `/viewer` is disabled on `web`, active on `electron` and `android`).
- **`src/tools/`:** Single authoritative registry (`toolDefinitions.ts`, re-exported via `registry.ts`) containing all 13 PDF tools (`availability: 'available'`) across 4 categories (`Create`, `Organize`, `Shrink and secure`, `Sign and convert`). Each tool lazy-loads via `getToolComponent(tool)` with no router edits needed. (The Android-only `DocumentScanner` feature is surfaced conditionally outside `TOOLS` via `useScanDocument.ts`.)
- **`src/App.tsx` & `src/platform/AppRouter.tsx`:** Selects `BrowserRouter` on Web and `HashRouter` on Electron/Android (`base: '/'` vs `'./'` in `vite.config.ts`). Top-level screens (`HomePage`, `ToolPage`, `ViewerPage`, `AboutPage`) are `React.lazy()` code-split.
- **`src/core/`:** Pure PDF/text/ZIP functions (`Uint8Array` in → `Uint8Array` out) with zero DOM, React, Electron, or Capacitor dependencies.
- **`src/viewer/`:** Embedded PDF.js reader used on Desktop and Android (canvas rendering, text layer, search, zoom 25% to 400%, thumbnail drawer, window fullscreen, and distraction-free layout toggle).

## 2. Code splitting & bundle chunks

Vite (`vite.config.ts`) splits heavy PDF libraries into dedicated on-demand chunks (`vendor-pdfjs`, `vendor-pdflib`, `vendor-react`, `vendor-lucide`), separate route chunks, lazy per-tool UI chunks, and `pdfWorker` / `pdf.worker.min` workers so initial startup stays lightweight.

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
- **Fallback:** After 3 consecutive worker spawn failures (`consecutiveSpawnFailures >= 3`), `pdfProcessingService` automatically routes operations to `executeOnMainThread()`. PDF.js tools (`pdf-to-images`, `extract-text`) use `pdfjs-dist` and its bundled worker directly.

## 4. Electron IPC bridge architecture

[`electron/main.cjs`](../electron/main.cjs), [`electron/preload.cjs`](../electron/preload.cjs), [`electron/security.cjs`](../electron/security.cjs), and [`electron/args.cjs`](../electron/args.cjs) enforce `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, and `allowRunningInsecureContent: false`.

The `window.intab` preload API exposes only:
- `hasPendingPdf()` / `clearPendingPdf()`
- `onOpenPdf(cb)` / `onOpenPdfStart(cb)` / `onOpenPdfError(cb)`
- `openExternalUrl(url)` (HTTPS-only allowlist: canonical GitHub repository & Google Search)
- `openPdfExternalUrl(url)` (`http:` / `https:` links inside PDF annotations after native user confirmation dialog)
- `copyText(text)` / `setViewerCopyAllowed(allowed)` / `onContextSelectAll(cb)`

See [Privacy Rules](privacy.md) for platform security details, [Platforms & Builds](platforms.md) for Web/Desktop/Android packaging behavior, and [API Reference](api-reference.md) for full TypeScript signatures.
