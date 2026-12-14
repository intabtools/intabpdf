# Contributing to InTabPDF

For bug reports, include your platform, app version and steps to reproduce the issue. Use a synthetic sample if a file is needed. [Report security and privacy bugs privately](../SECURITY.md).

## Requirements

- Use npm with Node.js 22.22.2 or later on the CI Node 22 line. Node 24 users need 24.15 or later for the packaging toolchain.
- Install qpdf and Poppler for PDF interoperability tests. On Debian or Ubuntu run `sudo apt install qpdf poppler-utils`.
- Install Chromium for browser tests after installing the project packages with `npm ci`. Run `npx playwright install chromium`, or use `npx playwright install --with-deps chromium` on a fresh Linux host.
- **Android builds only:** **Java 21** and **Android SDK 36** (`platforms;android-36`, `build-tools;36.0.0`).
- **Linux RPM packaging (optional):** `rpm` and `xz-utils` when building `.rpm` installers locally.

## Clone and install

```bash
git clone https://github.com/intabtools/intabpdf.git
cd intabpdf
npm ci
npm run dev
```

## Development, test, and build commands

All scripts are defined in [package.json](../package.json):

| Task | Command | Notes |
|---|---|---|
| Local Web dev server | `npm run dev` | Starts Vite at `http://localhost:5173` |
| Desktop dev mode | `npm run desktop:dev` | Starts Vite + Electron with `--dev` |
| Lint (ESLint) | `npm run lint` | Must pass with zero errors |
| Type check | `./node_modules/.bin/tsc -b` | Check the configured TypeScript projects |
| Unit & core tests (Vitest) | `npm test` | Runs headless tests in `src/` |
| Browser E2E tests (Playwright) | `npm run test:e2e` | Chromium browser tests in `e2e/` (`npx playwright install chromium` first time) |
| Production Web build | `npm run build` | Type-checks and prerenders public pages into `dist/` |
| Check website routes and CSP | `node scripts/test-csp-runtime.mjs` | Run after the web build with Chromium installed |
| Desktop bundle build | `npm run build:desktop` | Builds `dist/` with relative `./` paths for Electron |
| Package Desktop installers | `npm run dist` / `npm run dist:linux` / `npm run dist:win` | Outputs standardized packages to `release/installers/` |
| Android assets only | `npm run build:android` | Writes `dist/` without copying to Android |
| Build & sync Android web assets | `npm run sync:android` | Runs `build:android` (`--mode android`) and `cap sync android` |
| Build Android debug APKs | `npm run android:build` | Syncs assets and runs `./gradlew assembleDebug` in `android/` |
| Android JVM unit tests | `cd android && ./gradlew :app:testDebugUnitTest --no-daemon` | Runs Android Kotlin/Java unit tests |

All three builds reuse `dist/`. Run the web build last for website checks. For Android, sync after changing shared code and before running Gradle. Use `gradlew.bat` on Windows.

## Project guides

- [Folder guide](folder-guide.md), [architecture](architecture.md) and [decisions log](decisions.md)
- [Platforms and installation](platforms.md) and [website generation and deployment](website-seo.md)
- [Adding a tool](adding-a-tool.md), [API reference](api-reference.md) and [code quality](code-quality.md)
- [Maintainer guide](maintainer-guide.md) and [commit conventions](commit-conventions.md)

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

Use GitHub Issues for general bugs and feature requests. Keep sensitive reports private.

## Non-negotiable rules

- **Privacy:** Follow [Privacy Rules](privacy.md) strictly. Never add analytics, tracking, remote fonts/scripts, or unapproved outbound network requests.
- **Layer boundaries:** Keep document edits in `src/core/`. Keep React, platform calls and UI controls out of byte operations. Native shells handle device integration.
- **Dependencies:** Review [Dependencies](dependencies.md) before adding or updating any npm package.

## Quick PR checklist

- [ ] Branched from `testing` and targeting `testing`
- [ ] Focused scope (one tool or fix per PR)
- [ ] Local checks (`lint`, `test`, `build`) pass
- [ ] Privacy rules respected and no unneeded dependencies added
- [ ] Related documentation updated if behavior or commands changed
