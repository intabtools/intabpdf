# Code quality

Keep each pull request focused. Explain what changed, why and how to test it. Follow the [layer boundaries](architecture.md#1-layer-boundaries) and [privacy rules](privacy.md).

## Code and types

- Give public functions explicit input and return types. Narrow unknown values at boundaries. Explain any unavoidable use of `any`.
- Use descriptive names such as `rotatePages`. Prefer a short loop over a hard-to-read expression. Extract a helper when it has a clear job or several callers.
- Start core files and tool entry points with a short purpose comment. Explain unusual decisions near the code. Remove dead code. Review files around 300 lines for responsibilities that could be separated.
- Keep shared behavior outside individual tool modules. Isolate platform checks in adapters. Keep PDF edits out of React components and native shells.
- Keep byte operations independent of the DOM, network and storage. Preserve input buffers. Treat filenames, passwords, PDF text and provider errors as sensitive.

## Failures and cleanup

The PDF worker returns `{ id, ok: false, error }` on failure. Give users a clear reason and a way to retry. Do not expose stack traces or log private data. Explain any intentionally ignored cleanup failure. Distinguish cancellation from a failed input and from a valid result that misses a size target.

Lazy-load heavy libraries. Use the processing service for worker operations. Transfer owned buffers and keep caller-owned inputs available for retries. Process large jobs sequentially. Release canvases, object URLs, PDF.js tasks and temporary buffers on success, failure, cancellation and navigation away. Measure time, memory and bundle size before and after an optimization.

## Tests and review

- Test core logic with generated documents or small, non-sensitive fixtures. Cover one and many pages, empty files, malformed PDFs, protected files and resource limits. Check that inputs remain unchanged.
- Inspect generated pages, forms and text. Use qpdf for structure and Poppler for independent rendering or extraction. For compression, check fine print visually and compare actual byte counts.
- Add a Chromium workflow for each new tool. Verify downloads, batch failures and cancellation followed by a successful retry.
- Try desktop and mobile layouts. Label controls, check keyboard focus and use readable contrast in both themes. Explain errors without relying on color alone. Respect reduced motion.
- Update affected documentation. Check formatting with Prettier where appropriate. ESLint and TypeScript run separately. See [local commands](contributing.md) and the [required CI jobs](maintainer-guide.md). All required checks must pass before merge.

## Document acceptance evidence

Keep a small, permanent corpus of synthetic or redistributable difficult inputs. Record provenance, generation commands, hashes, expected output and the defect each case covers. Include rotated and mixed page sizes, embedded fonts and non-Latin text, transparency, scanned images, large documents, damaged structure and password protection. Keep private reproductions outside Git.

For each affected operation compare the input hash before and after success, cancellation and failure. Save to a separate destination by default. Stage and validate the result before replacing anything. Require explicit overwrite intent and use atomic replacement where available. Exercise denied access, unavailable storage, an interrupted write and a failed close. On providers without atomic replacement, report incomplete writes accurately, retain retry data and never delete a pre-existing destination to clean up a failure.

Reopen the **saved bytes** with an independent reader. Combine structural checks with page count, order, dimensions, rotation, text, rendered content and applicable forms, links, metadata and permissions. Define intentional changes in the fixture expectations. Check print or raster output when text extraction alone cannot detect a defect. Verify that a subsequent valid operation succeeds without restarting the app.

## Performance budgets

Before a change, record the reference revision, device, build variant, fixture, cache state and measurement endpoints. Use the same workload and settings for the candidate. Track cold and returning startup to usable controls, first rendered page, operation completion, cancellation to usable controls and peak memory. Report units and sample counts. Use median timings across at least three comparable runs for release comparisons and report tail latency for longer replays. Separate process working sets, Android PSS and managed heap measurements.

Use the accepted baseline as the default budget. Investigate a repeatable increase over 10% in median latency or peak memory before accepting it. Document any approved tradeoff and its absolute cost. After ten open, process and close cycles, verify that workers, object URLs and temporary files return to baseline. Investigate sustained memory growth after warm-up even below the percentage threshold.

## Platform acceptance

Record each result against the exact artifact hash and variant in the [release checklist](maintainer-guide.md#release-checklist). Keep missing, blocked and deferred checks visible. A development build cannot establish packaged behavior.

| Target | Evidence to retain |
| --- | --- |
| Web | Production routes and headers, keyboard and mobile workflows, offline reopen and update, network inspection during local processing |
| Linux | Mounted AppImage startup, sandbox and PDF launcher, per-distribution runtime dependencies, installed package upgrade and removal |
| Windows | Native installer and portable startup, chosen directory, shortcuts, Explorer and running-instance opens, default viewer preserved through uninstall |
| Android | ABI, package identity, signature and bundled feature flags. Automate physical Viewer, Editor where included, image export, scanner lifecycle and Auto, storage save and reopen. Record device, API, WebView and instrumentation totals. Distinguish synthetic replay from real camera acceptance |

Check the shipped dependency set and bundled third-party notices against the lockfile and license obligations. Record vulnerability dispositions, verify signatures and checksums, and inspect artifacts for private material. Exercise renderer isolation, IPC restrictions, CSP, requested permissions and local-only processing on the platforms they affect.
