# Decisions log

These entries describe the choices made at the time. Keep old entries intact and append a new decision when a choice changes. For current behavior, see the [architecture](architecture.md) and [CI checks](maintainer-guide.md).

## Template

```
## NNN: Title
Status: accepted (or: replaced by NNN)
Context: what problem or choice we had
Decision: what we chose
Consequences: what becomes easier and what becomes harder
```

---

## 001: Fully client-side, no backend

Status: accepted

Context: Online PDF tools usually upload files to a server. This is a privacy risk, and it also costs money to run.

Decision: All processing happens on the user's device. No backend, no accounts, no file storage.

Consequences: Strong privacy and no server cost. Speed depends on the user's device, so heavy work goes in Web Workers.

## 002: One TypeScript implementation for all platforms

Status: replaced by 011 (the desktop shell changed from Tauri to Electron; the one-TypeScript-implementation idea stays)

Context: We plan a web app, a desktop app (Tauri) and an Android app (Capacitor).

Decision: Tauri and Capacitor load the same web build. No native PDF code in Rust or Kotlin.

Consequences: A feature reaches all platforms together and behaves the same. The native apps stay thin.

## 003: Modular tool folders with a registry

Status: accepted

Context: Many contributors and many tools can cause merge conflicts and messy code.

Decision: Each tool lives in `src/tools/<name>/` and is listed in `tools/registry.ts`. Shared PDF logic lives in `core/`.

Consequences: People can build tools in parallel. The home grid and routes are made from the registry.

## 004: BrowserRouter and HashRouter

Status: replaced by 012

Context: Static hosting, Tauri and Capacitor have no server to rewrite URLs.

Decision: Use `BrowserRouter` and `HashRouter`.

Consequences: Works everywhere without extra setup.

## 005: Commit format `area: description`

Status: accepted

Context: We want a clear history without heavy tooling.

Decision: Use a lowercase area prefix from a fixed list. See [Commit conventions](commit-conventions.md).

Consequences: Easy to read and filter. It is not exactly Conventional Commits, so changelog tools need a small custom setup.

## 006: Enforce architecture with tools, not only with reviews

Status: replaced by 007

Context: Reviewers can forget rules, and contributors are often new.

Decision: Use ESLint import restrictions and CI so folder mistakes fail automatically.

Consequences: Less review effort and fewer arguments, but some setup work at the start.

## 007: Keep the process light while the project is small

Status: accepted

Context: The project has just started and the team is a few students. Too many rules and checks can scare new contributors and slow everyone down.

Decision: Start with a few simple rules (the privacy promise and the folder rules in [Architecture](architecture.md)). Treat other guidelines as tips. Add ESLint boundary checks and CI later, when the codebase and the team are bigger.

Consequences: Easier for newcomers to join and send their first PR. Reviewers need to watch the folder rules by hand for now.

## 008: Keep `pages/`, drop the global `workers/` folder

Status: accepted

Context: The repo started with `src/pages/` and `src/workers/` folders. They group files by type, which clashes with decision 003 (everything for one tool lives in its own folder). We also need a place for screens that are not tools, like Home and Donate.

Decision: Keep `src/pages/` only for non-tool screens. Remove `src/workers/`: each tool keeps its worker in `src/tools/<name>/`, shared message types go in `src/tools/types.ts` and the shared hook goes in `src/hooks/`. Global CSS moves to `src/styles/`.

Consequences: One place to look for everything about a tool, and fewer merge conflicts. Contributors must not put tool pages in `pages/`. Reviewers need to watch for this by hand for now (see decision 007).

## 009: Keep types next to the code that uses them

Status: accepted

Context: A global `src/types/` folder becomes a dumping ground over time. It also lets `core` depend on files outside `core`, which breaks the architecture rules.

Decision: There is no global types folder. A type stays in the file that uses it. Types shared inside a folder go in that folder's `types.ts`, for example `core/types.ts`, `platform/types.ts` and `tools/types.ts`.

Consequences: A file can be understood without searching the project, and `core` stays independent. If a type is needed in many folders, we move it to the lowest folder that all of them are allowed to import from.

## 010: Simple and explainable code comes first

Status: accepted

Context: This is a group project of students with different levels, and it is at a very early stage.

Decision: Our four goals are simple, modular, explainable and maintainable. When two solutions work, we choose the one that is easier to explain. We build only what is needed now.

Consequences: Code may look plainer, but anyone can read it, review it and take it over. Reviewers can ask for a simpler version of a PR.

## 011: Electron instead of Tauri for desktop

Status: accepted (replaces the desktop part of 002)

Context: We planned to use Tauri for the desktop app. Tauri uses the WebView that comes with each operating system. So the app can behave differently on Windows, on Linux and on different versions of the same system. A PDF tool uses workers, canvas and a lot of memory, so we want the same behaviour everywhere.

Decision: Use Electron for desktop. Electron comes with its own Chromium, so every install runs the same engine. It loads the same web build (`dist/`). The main process (`electron/main.cjs`) only sets up the window, opens files and saves files. The preload script (`electron/preload.cjs`) is the only bridge to the React code. Context isolation, sandbox and web security are on. Node integration in the renderer is off. The URLs that can load, and the navigation, are limited. We build the packages with Electron Builder: NSIS and ZIP for Windows, and AppImage, DEB, RPM and TAR.GZ for Linux. There is still no PDF logic in the shell.

Consequences: The app behaves the same on every desktop system. Nobody needs to learn Rust. Windows packages can be built from a Linux machine. The downside is that downloads and memory use are bigger, because Chromium is inside the app. We must update Electron often for security fixes. The main process and preload are sensitive, so we keep them small and review them carefully. macOS packaging is not set up yet. We still need to test the installers and file associations on real Windows and Linux machines.

## 012: Choose the router by platform

Status: accepted (replaces 004)

Context: Decision 004 said "BrowserRouter and HashRouter" but did not say where to use which. In Electron, `BrowserRouter` does not work, because the packaged app opens `file://` URLs and no server rewrites the paths. On the web, `HashRouter` gives URLs like `/#/merge`. These are not nice for sharing and not good for search engines.

Decision: The web build uses `BrowserRouter`. The Electron and Capacitor builds use `HashRouter`. We make this choice in one place inside `src/platform/` (for example an `AppRouter` component). Tools and pages just use normal React Router links and routes. The choice is made at build time, not while the app runs. The Vite `base` setting follows the same choice: `/` for web and `./` for packaged apps.

The web build now [prerenders the public routes](website-seo.md) and generates a root 404 page. Direct requests receive route-specific HTML, then React takes over navigation. Desktop and Android keep hash routing and separate builds.

## 013: First release is a PDF viewer

Status: accepted

Context: The desktop and Android shells are ready (packaging and icons), but no tool exists yet. The first tools (merge and others) need shared parts first: tool types, the registry, the worker hook and the app shell. That takes time. We want something useful to release early, so we can test installers, file opening, signing and the release steps on real devices.

Decision: The first release is a simple PDF viewer for the desktop and Android apps (the web gets it from the same code). A user can open a PDF from the operating system or a file picker, read it, move between pages and zoom. No editing. Tools are built after that, in separate PRs.

Consequences: We test the whole path from shell to screen early, and users have a reason to install. Tool work can run in parallel once the viewer lands. A viewer is not our main promise (PDF tools), so release notes must say clearly what is included and what is coming. We add `pdfjs-dist` before any tool exists (see [Dependencies](dependencies.md)).

## 014: The viewer lives in `src/viewer/`

Status: accepted

Context: The viewer is a screen, not a tool: it makes no output file and is not in the registry. It draws pages on a canvas with `pdfjs-dist`, which needs the DOM, so it cannot go in `core` (decision 001 and the rules in [Architecture](architecture.md) keep `core` free of the DOM). `src/pages/` is only for screens without PDF code (decision 008).

Decision: The viewer gets its own folder, `src/viewer/`, with its page, the plain code that talks to `pdfjs-dist`, and viewer-only components. Its route is added in `App.tsx` directly, not from the registry. The PDF.js worker is bundled locally. The viewer does not import tools, and tools do not import the viewer. If a tool later needs page previews, we move the shared drawing code to `components/` or `hooks/`, the lowest folder both can import from.

Consequences: One place to look for everything about the viewer. It is the one folder where PDF-related code may use the canvas. Rule 4 still holds: drawing code stays in plain `.ts` files, not inside React components. Reviewers need to watch this by hand for now (see decision 007).

## 015: Centralized PDF processing service
Status: accepted (replaces the worker-per-tool model of 008)
Context: Creating separate Web Worker scripts per tool led to duplicated worker lifecycles, larger bundle overhead, and fragmented timeout and fallback mechanisms.
Decision: Unify heavy document manipulation into a centralized singleton service (`src/core/worker/service.ts`) and a shared background worker (`src/core/worker/pdfWorker.ts`). The service manages FIFO task queuing, zero-copy transferable buffers with defensive slicing, universal 60-second timeouts, and automatic main-thread fallback. Tools requiring Mozilla PDF.js (`pdf-to-images`, `extract-text`) use `pdfjs-dist` and its dedicated worker.
Consequences: Simpler tool implementations, zero code duplication in worker lifecycle management, reliable timeout and termination handling.

## 016: Multi-tier CI and Playwright end-to-end verification
Status: accepted
Context: Relying solely on unit tests left multi-step browser user workflows, file downloads, CSP restrictions, and invalid-input handling unverified in automated checks.
Decision: Introduce `@playwright/test` for Chromium-based end-to-end testing alongside Vitest, and configure GitHub Actions (`.github/workflows/ci.yml`) to enforce 4 separate status checks: lint, unit-tests, build, and e2e.
Consequences: Deterministic validation of actual generated PDF, ZIP, and TXT files. High test confidence prior to merging. E2E specs are isolated from Vitest via explicit configuration.

## 017. Rendering and worker limits

This updates the canvas and worker guidance in 014 and 015. The processing service serializes jobs and starts a dedicated worker per dispatched operation. The default timeout depends on the operation. PDF.js also renders pages outside the Viewer for image export and optional image-only compression. Keeping these paths separate lets the tools bound raster work and release each page. See [architecture](architecture.md) and [compression limits](api-reference.md#image-only-compression).

## 018. Native checks and website generation

The [CI workflow](../.github/workflows/ci.yml) now includes Android checks alongside the four jobs in 016. Only the website build generates public HTML. Keeping the [prerenderer](website-seo.md) in the build avoids a runtime server and leaves native routing and titles independent of search metadata.

## 019: Application-wide loading and toast policy

Status: accepted

Context: An intermediate `'inline'` stage in `useLoadingStage` caused a fixed bottom compact pill (`processing-compact`) to flash before the full-screen `PaperOrbit` loader, and Viewer/Editor preparation paths rendered inconsistent inline progress chrome. Partial multi-file import failures also discarded readable files unnecessarily.

Decision: Remove the intermediate `'inline'` loading stage and `.processing-compact` presentation so operations transition directly from the `160ms` anti-flash delay to the full-screen `ProcessingLoadingScreen` (with `PdfLoadingScreen` for Viewer document opens). Omit progress toasts, successful-import toasts, redundant processing-success toasts and unnecessary cancellation notices. Retain toasts for saves, downloads, clipboard operations, failures, permission errors and warnings. On partial multi-file imports, retain readable files and report failed items with safe reasons and targeted retry in the persistent dialog. See [Loading and toast policy](code-quality.md#loading-and-toast-policy).

Consequences: Consistent, distraction-free feedback across web, desktop and Android with fewer transient notifications and better resilience during partial multi-file imports.

## 020: Shared static Editor fonts, ES module workers, production Editor and lightweight web manifest

Status: accepted

Context: Duplicating base64-encoded Editor font bundles across the main application and classic worker builds inflated `pdfWorker` to ~20.3 MB and added duplicate font payload across `app.asar` and Android APKs. For 2.5.0, the PDF Editor needed to leave `import.meta.env.DEV` across all platforms, and web installation needed to stay lightweight without service-worker caching risks.

Decision: Switch Vite workers to ES module format (`worker: { format: 'es' }`), store the 32 unmodified static `.ttf` faces once under `public/fonts/editor/` with SHA-256 verification and lazy per-face `fetch()` in `src/core/editor/bundledFonts.ts`, enable the PDF Editor by default (`VITE_ENABLE_EDITOR !== 'false'`) while keeping preview builds forced `noindex`, and ship a standards-compliant `public/manifest.webmanifest` (with separate `any` and `maskable` icons) linked only from `scripts/prerender.tsx` with no service worker, managed offline cache, or custom update mechanism.

Consequences: Distributed font payload dropped from `39,382,296 B` (16 duplicate JS chunks) to `14,767,492 B` (32 single-copy `.ttf` files), `pdfWorker` dropped to `588,602 B`, and all platforms run the same offline-verified fonts without remote requests. Web visitors get native standalone browser installation without risking stale service-worker caches, while guaranteed offline operation stays on the Windows, Linux and Android apps.
