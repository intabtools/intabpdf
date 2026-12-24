# Dependencies

Discuss new packages in an issue first. Check whether an existing dependency or a small, tested function already solves the problem. Explain the trade-off, license and bundle impact in the pull request.

## Checklist before adding a package

- [ ] Review the license and transitive dependencies. MIT, Apache-2.0, BSD and ISC are common here. Escalate GPL, AGPL or uncertain terms for compatibility review before adding a package.
- [ ] **No network or tracking code.** Look at its source and its own dependencies.
- [ ] **Runs in its target environment.** Shared PDF operations need browser and worker support without Node-only APIs.
- [ ] **Still maintained.** Recent releases and a healthy number of users.
- [ ] **Size is okay.** Check the build output. Lazy load big libraries inside the tool that needs them.
- [ ] **`package-lock.json` is committed.**
- [ ] **Attribution updated.** Update [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) (and `android/app/src/main/assets/THIRD_PARTY_NOTICES.txt` if Android-distributed libraries change).
- [ ] **Correct dependency section.** Keep frontend/build packages bundled by Vite in `devDependencies` rather than `dependencies` when `electron/` scripts do not import them at runtime.

## Bundled PDF libraries

| Library | Typical use | Note |
|---|---|---|
| `pdf-lib` | Create, merge, split, reorder, sign, edit pages | Pure JavaScript, client-side PDF manipulation |
| `pdfjs-dist` | Draw pages on canvas, extract text, viewer rendering | Mozilla PDF.js with bundled local worker so nothing loads from a CDN |
| `@pdfsmaller/pdf-encrypt` / `@pdfsmaller/pdf-decrypt` | Password-protect and unlock PDFs | Pure JS PDF encryption and decryption libraries bundled locally |
| `pako` | Flate compression | Used by `pdf-lib` to compress packed one-bit image streams |

MuPDF is outside the current stack. Review licensing, including AGPL obligations, before considering a WASM build.

## Desktop tooling

`electron` and `electron-builder` are used for the desktop app. Electron comes with Chromium, so please keep it updated for security fixes. Do not turn on Electron features that talk to a server (crash reporter, auto-updater) without a new entry in the [decisions log](decisions.md).

## Android tooling

`@capacitor/core`, `@capacitor/android` and `@capacitor/cli` are used for the Android app. Check every Capacitor plugin like any other library, and read its source for network code. Do not add plugins that talk to a server (push notifications, analytics, Firebase, crash reporting) without a new entry in the [decisions log](decisions.md). Keep Capacitor and the Android build setup updated.

Use Node 22.22.2 or later on the CI Node 22 line. The desktop build tree includes node-gyp 13.2.0, which requires that patch level or Node 24.15+ on the Node 24 line. The Capacitor launcher cannot provide missing Node APIs.

## Packaging overrides

Review the npm overrides when upgrading Electron Builder. Remove each override once its parent supports the patched version. Check a clean install, `npm ls --all`, the full audit, Android sync and Linux and Windows packaging.

- tar 8 handles archives on the build host. Keep node-gyp 13.2.0 with it because node-gyp 12 uses an incompatible extraction stream. The app ships no native Node modules.
- @electron/asar 4 uses a patched glob. The minimatch override covers app-builder-lib and @electron/universal. The exceptions preserve the existing APIs for dir-compare, filelist and temp.
- The unused Squirrel.Windows dependency chain still resolves glob 7 through temp and rimraf 2. Its callback API prevents a direct glob 14 substitution. Review [the ignore-pattern advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) before enabling Squirrel or changing packaging targets.
- `vite` is updated to `^8.4.4` (resolves `vite@8.4.6` / `rolldown@1.6.0`) to remediate `GHSA-p4f5-76q4-ffq7` (critical, `>=8.3.0 <8.3.7` network-exposed dev server RCE; dev server remains localhost-only by default in `vite.config.ts`).
- `axios@1.22.0` overrides `wait-on@9.5.1`'s `axios@1.20.0` (dev-only) to remediate `GHSA-6746-99mh-37fc` (high) and `GHSA-26pv-57r2-4g6r` (moderate).
- `semver@5` (`5.7.3`), `semver@6` (`6.3.2`), and `semver@7` (`7.8.6`) patch `GHSA-rfgr-cjwv-66j6` (moderate ReDoS in range parsing) across dev/build tooling without major-version bumps. Remove once upstream parents require patched versions.

## Testing tooling

- `vitest`: Fast, headless unit test runner for `src/core/` and component logic.
- `@playwright/test`: Chromium-based end-to-end testing verifying real browser startup, tool workflows, and downloaded output integrity.

## Updating dependencies

- Use a `deps:` commit.
- Update one big dependency per PR.
- After updating a PDF library, run the tests and try every tool by hand.
- Run `npm audit` now and then. See the [maintainer guide](maintainer-guide.md#monthly-check).
