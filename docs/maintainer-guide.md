# Maintainer guide

Guide for reviewing PRs, maintaining branch health, triaging issues, and publishing releases. Remember our three core priorities: **privacy**, **clean architecture**, and **respectful reviews**.

## Routine

| Cadence | Action |
|---|---|
| Regularly | Review open PRs on `testing` and triage new issues |
| <a id="monthly-check"></a>Monthly | Check `npm outdated`, `npm audit`, bundle sizes, Electron/Capacitor updates, and scan code for unintended network APIs |
| Before releases | Promote verified `testing` commits to `main` and complete the release checklist below |
| Ongoing | Keep `docs/` and [decisions log](decisions.md) synchronized with codebase changes |

## Branching, PR review & merge rules

- **Default PR target:** Contributors create feature branches from **`testing`** and open PRs into **`testing`**.
- **Promotion to `main`:** Only maintainers promote tested changes from **`testing`** to **`main`** via PR/merge. Never push directly to `main` or bypass CI checks.
- **Required CI checks (`.github/workflows/ci.yml`):** All 5 jobs must pass:
  1. `lint`: ESLint checks
  2. `unit-tests`: Vitest suite (with `qpdf` and `poppler-utils`)
  3. `build`: Web (`build`), Desktop (`build:desktop`), and Android (`sync:android`) builds
  4. `e2e`: Playwright Chromium suite (`npm run test:e2e`)
  5. `android-checks`: Capacitor sync + Gradle `:app:testDebugUnitTest` and `:app:assembleDebug`
- **Review order:** Privacy rules (`fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, external scripts/permissions) → folder boundaries ([Folder Guide](folder-guide.md)) → correctness & edge cases → unit/E2E tests → readability → dependency checks ([Dependencies](dependencies.md)) → docs & commit conventions (`area: description`).
- **Approvals:** At least 1 approval (seek a second reviewer when touching `core/`, `platform/`, `electron/`, `android/`, `toolDefinitions.ts`, CI, or dependencies). Squash-merge regular feature PRs onto `testing`.

## Managing issues

- **Common labels:** `good first issue`, `help wanted`, `bug`, `feature`, `privacy`, `needs info`, `blocked`, `wontfix`, plus area labels (`core`, `ui`, `web`, `desktop`, `android`, `build`, `ci`, `docs`).
- **Triage:** Verify reproduction details (OS, platform, version), tag area/type, mark approachable starter tasks with `good first issue`, and close stale `needs info` threads politely after ~14 days.

## Release checklist

```mermaid
flowchart LR
    A["testing verified"] --> B["Merge testing -> main"]
    B --> C["Run release checks"]
    C --> D["Bump version & tag vX.Y.Z"]
    D --> E["Publish GitHub Release"]
```

Use [Semantic Versioning](https://semver.org) (`MAJOR.MINOR.PATCH`):

1. Confirm all 5 CI jobs pass on `main` (`.github/workflows/ci.yml`).
2. Verify manual smoke tests on Desktop and Android (normal, large, and malformed PDFs; browser Network tab shows zero document uploads; strict `public/_headers` CSP intact).
3. Update synchronized version fields in one `release: ...` commit:
   - `package.json` (`version`) and `package-lock.json`
   - `android/app/build.gradle` (`versionName` matching `X.Y.Z`, and `versionCode` strictly greater than the previous `vX.Y.Z` tag)
   - `src/config/version.ts` (`APP_VERSION`)
4. Confirm repository secrets are set for CI release signing (never commit keystores or secrets):
   - `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`
   - `GPG_PRIVATE_KEY`, `GPG_PASSPHRASE`
5. Tag `vX.Y.Z` on `main` and publish a GitHub Release.
6. Confirm [`.github/workflows/release.yml`](../.github/workflows/release.yml) passes completely:
   - Builds **9 standardized application packages**:
     - 4 Linux x64 packages (`intabpdf-<version>-linux-x64.{AppImage,deb,rpm,tar.gz}`)
     - 2 Windows x64 packages (`intabpdf-<version>-windows-x64-setup.exe`, `intabpdf-<version>-windows-x64-portable.zip`, built with `CSC_IDENTITY_AUTO_DISCOVERY: 'false'` and verified using checksums rather than Authenticode)
     - 3 signed Android ARM APKs (`intabpdf-<version>-android-{universal,arm64-v8a,armeabi-v7a}.apk`), each verified independently with `apksigner verify --verbose --print-certs` against the pinned SHA-256 certificate fingerprint (`c83dafca58599a0b9f9dffdb7be7449e5dae2cd2e3af7fd91dc48f6475ae64b7`) and refusing any `*-unsigned.apk`
   - Generates `SHA256SUMS.txt` across all 9 binaries, GPG-signs `SHA256SUMS.txt.asc`, and uploads all **11 assets** to the GitHub Release.
7. Confirm Cloudflare Pages deploys `main` (`dist/`), [public pages](website-seo.md) load on refresh and unknown paths return 404, and [README.md](../README.md) / docs reflect any user-facing changes.

## Red flags (stop PRs immediately)

- Analytics, telemetry, ads, or unapproved remote scripts/fonts
- AGPL or license-incompatible packages without explicit review
- Weakened CSP directives or Electron security flags (`contextIsolation`, `sandbox`, `webSecurity`, `nodeIntegration`)
- PDF parsing/manipulation added in `electron/` or Android Kotlin/Java
- New Android permissions (especially `INTERNET`) or network-calling Capacitor plugins
- Any keystore, password, or signing secret committed to Git
