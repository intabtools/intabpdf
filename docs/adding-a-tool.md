# Adding a PDF tool

Discuss the scope and any new dependencies first. Use [Rotate](../src/tools/modules/RotateTool.tsx) as a working example of a tool that edits one PDF or processes several in order.

## Define the operation

Write the document operation in `src/core/`. Accept typed options and bytes. Leave the input intact so cancellation and retry are safe. Keep UI, file pickers and native APIs outside the operation.

Decide which documents the operation supports. Use the existing [editing checks](../src/core/editablePdf.ts) and review [protected files and forms](api-reference.md#interactive-forms-in-page-operations). Do not bypass encryption checks or silently flatten forms. Test output bytes, page order, geometry and form values with small synthetic PDFs. Include invalid selections and unsupported files.

## Connect the worker

For a byte operation, add the operation name to `PdfOperation` and its input to `OperationPayloads` in the [processing service](../src/core/worker/service.ts). Review the timeout, input copying and transfer list. Implement dispatch in both the [worker](../src/core/worker/pdfWorker.ts) and the service's main-thread fallback. Test both paths and cancellation.

PDF.js rendering tools use a separate worker. If the tool renders pages, bound the canvas and total work, cancel pending renders and release the document and canvases on every exit. See [the processing pipeline](architecture.md).

## Build the tool screen

Export a default component under `src/tools/modules/` with [ToolComponentProps](../src/tools/types.ts). The shared [ToolPage](../src/pages/ToolPage.tsx) manages selected files, processing and results. Validate the selection before enabling the action. Report unsaved work through `onDraftChange` when needed.

For example, a single-file Rotate action with validated options can pass the cancellation signal through the shared runner.

```ts
await onExecute((signal) =>
  pdfProcessingService.execute('rotate', { buffer: stagedFiles[0].bytes, options }, { signal }),
)
```

For independent files, pass the signal, message and progress callbacks to [executeBatchOperation](../src/tools/batchOperation.ts). Return named outputs for each file. Preserve cancellation and batch-wide limits. Check the [filename helpers](../src/tools/filename.ts) for the output extension, suggested name and ZIP behavior.

## Register the tool

1. Add a unique ID, name, category, icon, file type, selection rules, action text, output name and options in [toolDefinitions.ts](../src/tools/toolDefinitions.ts). Set availability and use a literal dynamic import such as `component: () => import('./modules/RotateTool')`.
2. Check [registry validation](../src/tools/registry.ts), catalog search and the existing `/tool/<id>` route. The shared router loads the component.
3. Add a matching entry to `toolCopy` in [pages.ts](../src/web/pages.ts) with a heading, description and optional picker hint. Check the generated HTML, canonical URL and sitemap using the [website checks](website-seo.md#local-checks). Use no user data in page metadata.

## Verify the result

Add unit tests and a Chromium test that opens the downloaded file and checks its contents. Exercise keyboard and touch input, small screens, both themes, cancellation, retry and navigation away. Check native saves on the affected platforms. Review [privacy](privacy.md) and [code quality](code-quality.md) before opening the pull request.

Run these checks with the [development prerequisites](contributing.md#requirements) installed.

```sh
npm run lint
npm test
npm run test:e2e
npm run build
node scripts/test-csp-runtime.mjs
npm run build:desktop
npm run android:build
(cd android && ./gradlew :app:testDebugUnitTest)
```
