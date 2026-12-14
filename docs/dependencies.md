# Dependencies

Every library we add makes the app bigger and gives us more work later. So please add a library only when it really saves effort. This is not to stop anyone. It just keeps the project light.

```mermaid
flowchart TD
    A["Need a library?"] --> B{"Can we write it in about 20 lines?"}
    B -- Yes --> C["Write it ourselves"]
    B -- No --> D{"Licence compatible?"}
    D -- No --> E["Do not add"]
    D -- Yes --> F{"No network or tracking code?"}
    F -- No --> E
    F -- Yes --> G{"Works in browser and Web Worker?"}
    G -- No --> E
    G -- Yes --> H{"Maintained and size OK?"}
    H -- No --> E
    H -- Yes --> I["Add it and explain in the PR"]
```

## Checklist before adding a package

- [ ] **Licence is compatible.** MIT, Apache-2.0, BSD and ISC are usually fine. **Please be careful with GPL and AGPL.** AGPL can force the whole app to be open under AGPL terms, even when shared as a desktop or Android app.
- [ ] **No network or tracking code.** Look at its source and its own dependencies.
- [ ] **Works in the browser and in a Web Worker.** No Node-only APIs.
- [ ] **Still maintained.** Recent releases and a healthy number of users.
- [ ] **Size is okay.** Check the build output. Lazy load big libraries inside the tool that needs them.
- [ ] **`package-lock.json` is committed.**
- [ ] **Attribution updated.** Update [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) (and `android/app/src/main/assets/THIRD_PARTY_NOTICES.txt` if Android-distributed libraries change).
- [ ] **Correct dependency section.** Keep frontend/build packages bundled by Vite in `devDependencies` rather than `dependencies` when `electron/` scripts do not import them at runtime.

In the PR description, write the licence and why the package is needed. If you are unsure about any point, ask. We are happy to check together.

## PDF libraries to look at

Please check the current licence and how active the project is before choosing. These things can change.

| Library | Typical use | Note |
|---|---|---|
| `pdf-lib` | Create, merge, split, reorder, sign, edit pages | Pure JavaScript, client-side PDF manipulation |
| `pdfjs-dist` | Draw pages on canvas, extract text, viewer rendering | Mozilla PDF.js with bundled local worker so nothing loads from a CDN |
| `@pdfsmaller/pdf-encrypt` / `@pdfsmaller/pdf-decrypt` | Password-protect and unlock PDFs | Pure JS PDF encryption and decryption libraries bundled locally |
| MuPDF (WASM builds) | Fast rendering and compression | Has been AGPL in the past, so check license compatibility carefully |

## Desktop tooling

`electron` and `electron-builder` are used for the desktop app. Electron comes with Chromium, so please keep it updated for security fixes. Do not turn on Electron features that talk to a server (crash reporter, auto-updater) without a new entry in the [decisions log](decisions.md).

## Android tooling

`@capacitor/core`, `@capacitor/android` and `@capacitor/cli` are used for the Android app. Check every Capacitor plugin like any other library, and read its source for network code. Do not add plugins that talk to a server (push notifications, analytics, Firebase, crash reporting) without a new entry in the [decisions log](decisions.md). Keep Capacitor and the Android build setup updated.

Use Node 22.22.2 or later on the CI Node 22 line. The desktop build tree includes node-gyp 13.2.0, which requires that patch level or Node 24.15+ on the Node 24 line. The Capacitor launcher cannot provide missing Node APIs.

### Packaging overrides

Review the npm overrides when upgrading Electron Builder. Remove each override once its parent supports the patched version. Check a clean install, `npm ls --all`, the full audit, Android sync and Linux and Windows packaging.

- tar 8 handles archives on the build host. Keep node-gyp 13.2.0 with it because node-gyp 12 uses an incompatible extraction stream. The app ships no native Node modules.
- @electron/asar 4 uses a patched glob. The minimatch override covers app-builder-lib and @electron/universal. The exceptions preserve the existing APIs for dir-compare, filelist and temp.
- The unused Squirrel.Windows dependency chain still resolves glob 7 through temp and rimraf 2. Its callback API prevents a direct glob 14 substitution. Review [the ignore-pattern advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) before enabling Squirrel or changing packaging targets.

## Testing tooling

- `vitest`: Fast, headless unit test runner for `src/core/` and component logic.
- `@playwright/test`: Chromium-based end-to-end testing verifying real browser startup, tool workflows, and downloaded output integrity.

## Updating dependencies

- Use a `deps:` commit.
- Update one big dependency per PR.
- After updating a PDF library, run the tests and try every tool by hand.
- Run `npm audit` now and then. See the [maintainer guide](maintainer-guide.md#monthly-check).
