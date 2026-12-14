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
