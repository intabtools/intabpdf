# Folder guide

Quick map of where files live and where new code belongs.

```mermaid
flowchart TD
    A["New code"] --> B{"Pure PDF/ZIP byte logic?"}
    B -- Yes --> C["src/core"]
    B -- No --> D{"Differs across Web / Desktop / Android?"}
    D -- Yes --> E["src/platform"]
    D -- No --> K{"App screen (Home, About, etc.)?"}
    K -- Yes --> L["src/pages"]
    K -- No --> F{"Shared across tools?"}
    F -- No --> J["src/tools/modules/"]
    F -- Yes --> G{"UI component?"}
    G -- Yes --> H["src/components"]
    G -- No --> I["src/hooks or src/core"]
```

## Directory layout

```
intabpdf/
├── public/              Static assets served verbatim (_headers, _redirects, robots.txt, sitemap.xml, favicon.svg, icons.svg, sample.pdf)
├── src/
│   ├── core/            Pure PDF, text extraction, and ZIP logic + centralized worker/
│   ├── platform/        Web, Electron bridge, and Android Capacitor adapters
│   ├── tools/           toolDefinitions.ts, registry.ts, modules/, batchOperation.ts, filename.ts, types.ts
│   ├── viewer/          Embedded PDF.js viewer screen (Electron and Android)
│   ├── pages/           HomePage, AboutPage, ToolPage (+ page helpers in pages/tool/)
│   ├── components/      Shared UI (AppShell, WebShell, DropZone, ModalDialog, ScanDocumentFab, SaveRecoveryDialog, etc.)
│   ├── hooks/           Shared React hooks (useShell, useProcessing, useToast, useViewer, useScanDocument, useSaveRecovery)
│   ├── config/          Screen routing config (screens.ts) and APP_VERSION (version.ts)
│   ├── styles/          Global styles and CSS variables (tokens.css, base.css, web.css)
│   ├── assets/          Reserved static asset directory (currently empty)
│   ├── App.tsx          Root component
│   └── main.tsx         Entry point
├── electron/            Desktop shell (main.cjs, preload.cjs, security.cjs, args.cjs)
├── android/             Capacitor Android app, SAF save/recovery, native scanner, Save to Device
├── e2e/                 Playwright E2E test suites and fixtures
├── scripts/             Utility scripts (cap.cjs, test-csp-runtime.mjs)
├── .github/workflows/   GitHub Actions CI (ci.yml) and Release packaging (release.yml)
└── docs/                Project documentation
```

## Type placement & naming

Keep types next to the code that uses them rather than in a global `src/types/` folder:
- Component props stay in the component file; single-module types stay in that module; shared domain types live in `src/core/types.ts`, `src/platform/types.ts`, or `src/tools/types.ts`.
- Naming: React components & pages use `PascalCase` (`DropZone.tsx`, `MergeTool.tsx`, `HomePage.tsx`), helpers/logic use `camelCase` (`filename.ts`), unit tests use `*.test.ts(x)`, and Playwright E2E specs use `e2e/*.spec.ts`.

## Key root files

| File | Purpose |
|---|---|
| `index.html` | HTML entry point (no remote scripts or fonts) |
| `package.json` / `package-lock.json` | npm scripts, dependencies, and Electron Builder config |
| `vite.config.ts` / `vitest.config.ts` / `playwright.config.ts` | Build, unit test, and E2E configuration |
| `eslint.config.js` / `tsconfig.json` | ESLint and strict TypeScript config |
| `capacitor.config.ts` | Capacitor Android ID (`org.intabtools.intabpdf`), name, and `dist` web dir |
| `README.md`, `SECURITY.md`, `LICENSE`, `THIRD_PARTY_NOTICES.md` | Project overview, security policy, MIT license, third-party notices |
