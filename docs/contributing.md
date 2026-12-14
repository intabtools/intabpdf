# Developer & Contributing Guide

Welcome! Bug reports, feature ideas, tests, documentation fixes, and code contributions are all welcome.

## Requirements

- **Node.js `22.22.2+` on the Node 22 line (or `24.15+` on the Node 24 line)** and **npm** (used by CI, Vite 8, Vitest 5, and `@capacitor/cli` v8).
- **Android builds only:** **Java 21** and **Android SDK 36** (`platforms;android-36`, `build-tools;36.0.0`).
- **Linux RPM packaging (optional):** `rpm` and `xz-utils` when building `.rpm` installers locally.

## Clone and install

```bash
git clone https://github.com/intabtools/intabpdf.git
cd intabpdf
npm install
npm run dev
```

## Development, test, and build commands

All scripts are defined in [package.json](../package.json):

| Task | Command | Notes |
|---|---|---|
| Local Web dev server | `npm run dev` | Starts Vite at `http://localhost:5173` |
| Desktop dev mode | `npm run desktop:dev` | Starts Vite + Electron with `--dev` |
| Lint (ESLint) | `npm run lint` | Must pass with zero errors |
| Unit & core tests (Vitest) | `npm test` | Runs headless tests in `src/` |
| Browser E2E tests (Playwright) | `npm run test:e2e` | Chromium browser tests in `e2e/` (`npx playwright install chromium` first time) |
| Production Web build | `npm run build` | Type-checks (`tsc -b`) and outputs `dist/` |
| Desktop bundle build | `npm run build:desktop` | Builds `dist/` with relative `./` paths for Electron |
| Package Desktop installers | `npm run dist` / `npm run dist:linux` / `npm run dist:win` | Outputs standardized packages to `release/installers/` |
| Build & sync Android web assets | `npm run sync:android` | Runs `build:android` (`--mode android`) and `cap sync android` |
| Build Android debug APKs | `npm run android:build` | Syncs assets and runs `./gradlew assembleDebug` in `android/` |
| Android JVM unit tests | `cd android && ./gradlew :app:testDebugUnitTest --no-daemon` | Runs Android Kotlin/Java unit tests |

> **Tip for first-time contributors:** Read the [Folder Guide](folder-guide.md) and [Architecture Guide](architecture.md) before editing code so files land in the right layer.

## Platform setup & deeper docs

- **Web, Electron Desktop & Android details:** [Platforms & Builds](platforms.md)
- **Module boundaries & Electron/Worker internals:** [Architecture Guide](architecture.md)
- **TypeScript contracts, IPC & plugin bridges:** [API Reference](api-reference.md)
- **Building a new PDF tool:** [Adding a Tool](adding-a-tool.md)
- **Style, tests & accessibility tips:** [Code Quality](code-quality.md)

## Contribution workflow

1. **Pick or open an issue first.** Leave a comment so two people do not work on the same task. For big changes (new folders, new packages, or architecture/privacy rule changes), discuss them in an issue before writing code.
2. **Create a feature branch from `testing`:**
   ```bash
   git checkout testing
   git pull origin testing
   git checkout -b fix/your-short-description
   ```
   Use `area/short-description` branch names (for example, `core/split-pages`, `ui/dropzone-focus`, or `docs/setup-guide`) and follow [Commit Conventions](commit-conventions.md).
3. **Keep PRs focused:** one fix or one tool per pull request.
4. **Run checks locally** before opening a PR:
   ```bash
   npm run lint
   npm test
   npm run build
   ```
   Also run `npm run test:e2e`, `npm run build:desktop`, or Android Gradle checks when touching UI workflows, Electron, or Android code.
5. **Open a pull request targeting `testing`:**
   - GitHub Actions CI ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) automatically runs `lint`, `unit-tests`, `build`, `e2e`, and `android-checks`.
   - Explain what changed, why, and how to test it (attach screenshots for UI changes).
   - Reply to review comments. Only maintainers promote reviewed changes from **`testing`** to **`main`**.

### Reporting bugs and requesting features

- Use GitHub Issues for bug reports and feature suggestions. Include your OS/device, platform (Web, Windows, Linux, or Android), app version, and exact reproduction steps.
- For **security or privacy bugs**, never open a public issue. Report them privately as shown in [SECURITY.md](../SECURITY.md).

## Non-negotiable rules

- **Privacy:** Follow [Privacy Rules](privacy.md) strictly. Never add analytics, tracking, remote fonts/scripts, or unapproved outbound network requests.
- **Layer boundaries:** Keep pure PDF byte logic in `src/core/`, keep React/DOM/platform calls out of `core/`, and keep Electron/Android code thin (`electron/` and `android/` must not contain PDF manipulation logic).
- **Dependencies:** Review [Dependencies](dependencies.md) before adding or updating any npm package.

## Quick PR checklist

- [ ] Branched from `testing` and targeting `testing`
- [ ] Focused scope (one tool or fix per PR)
- [ ] Local checks (`lint`, `test`, `build`) pass
- [ ] Privacy rules respected and no unneeded dependencies added
- [ ] Related documentation updated if behavior or commands changed
