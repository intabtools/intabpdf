# API & type reference

Technical reference for InTabPDF's TypeScript contracts, worker protocol, and platform bridges.

## 1. Screen configuration (`src/config/screens.ts`)

```typescript
export type ScreenId = 'home' | 'viewer' | 'about' | 'tool';

export interface AppConfiguration {
  enabledScreens: Record<ScreenId, boolean>;
  initialDestinations: Record<PlatformType, string>;
  defaultShellVisibility: Record<PlatformType, boolean>;
}

export function resolveDestination(targetPath: string, platform: PlatformType): string;
```

The client sends disabled destinations such as `/viewer` on web to the platform home screen. The production website serves a 404 for unknown URLs on a direct request.

## 2. Tool registry (`src/tools/types.ts`, `src/tools/registry.ts`)

```typescript
export type ToolAvailability = 'available' | 'coming-soon';

export interface ToolDefinition {
  id: string;
  name: string;
  description: string;
  category: ToolCategory;
  icon: string;
  fileType: 'pdf' | 'img' | 'txt';
  actionVerb: string;
  noun: string;
  outputName: string;
  multipleFiles: boolean;
  options: ToolOption[];
  keywords?: string[];
  availability: ToolAvailability;
  component?: () => Promise<{ default: ComponentType<ToolComponentProps> }>;
}

export interface ToolComponentProps {
  tool: ToolDefinition;
  stagedFiles: StagedFile[];
  onFilesChange?: (files: StagedFile[]) => void;
  optionsState: Record<string, boolean>;
  onOptionsChange: (options: Record<string, boolean>) => void;
  onExecute: (runner: (
    signal: AbortSignal,
    updateMessage?: (message: string) => void,
    updateProgress?: (progress: LoadingProgress | null) => void,
  ) => Promise<Uint8Array>) => Promise<void>;
  onDraftChange?: (hasDraft: boolean) => void;
  isProcessing: boolean;
  extraState?: Record<string, unknown>;
  onExtraStateChange?: (key: string, value: unknown) => void;
  outputBaseName?: string;
  onOutputBaseNameChange?: (name: string) => void;
  defaultBaseName?: string;
  outputExtension?: '.pdf' | '.zip' | string;
}
```

Helpers in `src/tools/registry.ts`: `getToolById`, `getToolsByCategory`, `getAvailableTools`, `getComingSoonTools`, `isToolImplemented`, `getToolComponent`, `validateRegistry`.

## 3. PDF worker service (`src/core/worker/service.ts`)

```typescript
export type PdfOperation =
  | 'merge'
  | 'rotate'
  | 'remove-pages'
  | 'split'
  | 'images-to-pdf'
  | 'compress'
  | 'text-to-pdf'
  | 'reorder'
  | 'sign'
  | 'protect'
  | 'unlock';

export interface ExecuteOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}
```

- `pdfProcessingService.execute(operation, payload, optionsOrTimeout)` defensively slices input `ArrayBuffer`s before transfer, uses the main thread if a worker is unavailable or fails to start, and rejects with `TimeoutError` / `AbortError` when timed out (`60s` / `120s` / `180s` defaults) or aborted.
- `pdfProcessingService.terminateWorker()` terminates only the currently active dispatched worker.
- Multi-file batch jobs (`executeBatchOperation` in `src/tools/batchOperation.ts`) and `PdfToImagesTool` report per-item progress via `ProcessingContext.updateMessage`.

### Choosing a compression method

Start with **Preserve text** for office documents, diagrams and searchable PDFs. Use a quality preset or set a target. Here KB means 1,024 bytes and MB means 1,048,576 bytes. If the file is already small, you may see little change.

Use **Image-only** if a scan or a complex page is still too large and you can give up search, links and editable forms. It converts the whole visible page, even in a PDF exported from Word. Choose color for stamps and photos, grayscale for shades of gray or black and white for high-contrast print. Review the warning before continuing. Extreme compression can make small print unreadable.

Choose 50, 100, 200 or 500 KB, 1 or 2 MB, or a custom limit. In this mode 50 KB means 50,000 bytes and 50 KiB means 51,200 bytes. For an upload portal, enter its limit in bytes. Check the actual size and **Preview output** before saving. The original stays unchanged.

### Batch validation

Independent jobs run in selection order. The [batch helper](../src/tools/batchOperation.ts) and [compression runner](../src/tools/modules/compress/batchCompress.ts) give duplicate output names distinct suffixes. A ZIP contains completed results. Check named failures and retry affected files separately. If all files fail, the run is cancelled or an archive limit is exceeded, there is no partial download. Merge needs every input and Split needs every requested range.

Each image-only PDF has its own target. A valid copy over the limit still goes into the ZIP and counts as a missed target. The ZIP itself has no such target. The image-only batch limit below applies before ZIP overhead.

[ZIP32 checks](../src/core/zip.ts) cover entry sizes, offsets, directory bounds, the 65,535-entry limit and the 65,535-byte UTF-8 filename limit. PDF to Images allows up to 25 million pixels per rendered page and 500 MiB of cumulative image data across the job. Reduce the resolution or split the job if it exceeds these limits.

### Image-only compression

Preserve text runs through the PDF worker. Only explicit image-only consent starts `compressImageOnlyToTarget` in `src/tools/modules/compress/imageOnlyTarget.ts`. The UI accepts 1 through 67,108,864 bytes per PDF. KB/MB use 1,000/1,000,000 bytes and KiB/MiB use 1,024/1,048,576. Fractional units allow up to six decimal places and round down to whole bytes. Exact bytes require an integer. Changing the selection or image settings invalidates consent.

The solver measures up to three complete serializations. It chooses the highest tested quality meeting the inclusive cap, otherwise the smallest completed miss. Check both `targetMet` and `smallerThanOriginal`. A target hit can still mean growth. Normal settings span 90–144 DPI and JPEG quality .35–.72. Explicit extreme authorization permits 72 DPI and .30. Color and grayscale use JPEG. The optional `color: 'monochrome'` mode varies DPI within the same authorized bounds and omits `jpegQuality`. No mode switches automatically.

Monochrome uses a white background, a local mean over roughly a quarter inch and a 16-level contrast margin. Values below 110 remain black to protect solid dark strokes. Contrast stays fixed across attempts to avoid erasing ink to meet a target. Each row starts at a byte boundary with the leftmost pixel in the high bit. A white pixel is 1. The single DeviceGray image per page uses one bit per component and FlateDecode. Rolling column sums and a reused RGBA readback avoid a second full grayscale plane. Packing periodically yields for cancellation. Synchronous per-page deflation can delay it.

Prefer this mode for high-contrast print. Inspect the output for missing thin rules, pale or colored writing, seals and signatures. Use color for hue-dependent information and grayscale for continuous tones. Shadows, screened photos and noisy paper can increase size or obscure content. Dense native text can be far smaller with Preserve text.

PDF.js renders one visible crop at a time. The new page retains the source boxes, rotation and UserUnit. Supported stored appearances become pixels. The copy loses the text layer, accessibility structure, vector detail, interactive fields, links, annotation objects and digital signatures. This is unsuitable for redaction. Reject locked or malformed inputs, XFA, unreliable widget appearances and ambiguous geometry. Valid-looking stale appearances or unsupported rendering features may still affect fidelity.

Limits per document include 64 MiB input, 250 pages, 25 MP per declared source image, 4 MP and 4,096 pixels per canvas side, 48 MiB encoded streams with allowance for an incumbent, 180 MP total work and a cooperative 180-second deadline. Up to three matching sampled image streams share a 4 MiB reuse budget. These limits cannot cap process memory. Native parsing, encoding and serialization may delay cancellation.

Completed image-only PDFs share a 64 MiB batch output cap. Exceeding it stops the batch. Preview reads one stored member on demand and releases its renderer when closed.

### Text and page placement

Extract Text uses PDF.js text items and their positions to reconstruct spaces and line breaks. It can keep line breaks or join lines within paragraphs. Check reading order in tables and columns. It cannot recognize letters in an image. For a visual signature, check the stamp and optional date on the final page, particularly on rotated or cropped pages. A stamp provides no cryptographic proof of identity.

### Interactive forms in page operations

Merge, Reorder, Split and Remove Pages preserve standard AcroForm fields with identifiable page widgets. Tested controls include text fields, checkboxes, radio groups and dropdowns. Page annotations determine widget ownership. Existing values, appearance streams and form resources travel with the fields.

Merge keeps the first input's field names. If a later input uses the same top-level name, Merge appends an available suffix such as `_2` to that input's root. For example, `client.name` becomes `client_2.name`. Consumers that look up fields by name should account for this change. Incompatible appearance settings or conflicting default resources can prevent a merge.

Split and Remove Pages keep a shared field's value while any of its widgets survive. Keep all pages of a radio group or button with indexed export options together. Removing an entire group is supported. A partial group or a field without an assignable widget can prevent page filtering. A failed range cancels the whole Split archive. Page removal does not guarantee redaction of data duplicated elsewhere.

These operations reject XFA, including hybrid XFA/AcroForm files, because XFA can store independent form data. No download is offered on rejection. Other rejected cases include signature fields, calculation order entries, field actions, duplicate sibling names, orphan widgets and ambiguous ownership. Document-level scripts, external data bindings and arbitrary custom form behavior are outside the preservation guarantee.

### Editing protected PDFs

Merge, Sign and Rotate require unencrypted inputs. The tools inspect each selected PDF and keep the action disabled until every file is ready. For a supported protected input, **Unlock for editing** runs the local `unlock` worker with `options.forEditing` set to `true` and a nonempty password. The tool uses the resulting temporary copy in the original selection order. Removing the input or leaving the tool releases the copy.

**Output is unencrypted**, including each PDF inside a Rotate ZIP. The original remains protected. Use Protect separately if the result needs password protection.

This editing path accepts standard RC4-40 (V1/R2), RC4-128 (V2/R3) with ASCII passwords and AES-256 (V5/R6, AESV3). It rejects restricted permissions even with an owner password because the decryptor does not identify which credential matched. AES-128, AES-256 revision 5, encrypted object streams, custom security handlers and per-stream crypt filters require an unrestricted, unencrypted copy. Sign adds a visual stamp and rejects detected digital signatures or certifications.

## 4. Shell context (`src/components/shellContextDef.ts`, `src/hooks/useShell.ts`)

```typescript
export type ShellMode = 'web' | 'app';

export interface ShellContextType {
  shell: ShellMode;
  setShell: (mode: ShellMode) => void;
  showAppLayout: boolean;
  setShowAppLayout: (show: boolean | ((prev: boolean) => boolean)) => void;
}
```

## 5. Platform adapters & native bridges (`src/platform/`)

Key interfaces in [`src/platform/types.ts`](../src/platform/types.ts):

```typescript
export type SaveOutcomeStatus =
  | 'saved'
  | 'replaced'
  | 'cancelled'
  | 'failed_original_intact'
  | 'failed_recovery_available';

export interface SaveFileResult {
  saved: boolean;
  outcome?: SaveOutcomeStatus;
  fileName?: string;
  displayPath?: string;
  originalIntact?: boolean;
  message?: string;
  cleanupWarning?: SaveCleanupWarning;
  recovery?: RecoveryBackupSummary;
}

export interface PlatformAdapter {
  onFileOpenCancel?(handler: () => void): () => void;
  hasPendingFile?(): boolean;
  clearPendingFile?(): void;
  pickPdfFile(onStart?: (fileName: string) => void): Promise<OpenedFile | null>;
  onFileOpened(handler: (file: OpenedFile) => void): () => void;
  onFileOpenStart?(handler: (fileName: string) => void): () => void;
  onFileOpenError?(handler: (error: string) => void): () => void;
  saveFile?(bytes: Uint8Array, fileName: string, mimeType?: string): Promise<SaveFileResult | void>;
}
```

Desktop & Android global bridges:

```typescript
declare global {
  interface Window {
    intab?: {
      hasPendingPdf?(): boolean;
      clearPendingPdf?(): void;
      onOpenPdf(callback: (file: OpenedFile) => void): () => void;
      onOpenPdfError?(callback: (errorData: { name: string; error: string }) => void): () => void;
      onOpenPdfStart?(callback: (startData: { name: string }) => void): () => void;
      openExternalUrl?(url: string): void;
      openPdfExternalUrl?(url: string): Promise<PdfExternalLinkResult>;
      copyText?(text: string): Promise<boolean>;
      setViewerCopyAllowed?(allowed: boolean): void;
      onContextSelectAll?(callback: () => void): () => void;
    };
    NativeIntent?: {
      setSystemBarTheme?(dark: boolean, headerRgb: number, navigationRgb: number): void;
      hasPendingPdf?(): boolean;
      getPendingPdf?(): string;
      clearPendingPdf?(): void;
      notifyInitialUiReady?(): void;
      setPdfSelectionActive?(active: boolean): void;
      resolveNativePdf?(uri: string): string;
    };
  }
}
```

`PdfExternalLinkResult` reports `opened`, `cancelled`, `blocked` or `failed`. The last two include a reason.

### Android Capacitor plugins

- `DocumentSave` (`DocumentSavePlugin.kt`): `prepareSaveDestination`, `beginStagedTransfer`, `appendStagedChunk`, `commitStagedSave`, `finalizeStagedShare`, `abortStagedTransfer`, `writeToDestination`, `listRecoveryBackups`, `exportRecoveryBackup`, `confirmDeleteRecoveryBackup`, `cleanupLeftoverSafFile`.
- `DocumentScanner` (`DocumentScannerPlugin.kt`): `isAvailable`, `startScan`, `setTheme`, `cleanupOutput`.
- `NativePdf` (`NativePdfPlugin.kt`): `resolvePdf`, `cancelResolve` (enforcing `NativePdfPolicy.MAX_ANDROID_PDF_BYTES` = `100 MiB`, mirrored by `ANDROID_MAX_PDF_BYTES` in `src/platform/nativePdf.ts`).

## 6. Output filename sanitization (`src/tools/filename.ts`)

`getCleanBaseName`, `getDefaultOutputBaseName`, `getOutputExtension`, and `sanitizeOutputFileName` strip duplicate extensions, replace illegal filesystem characters (`/ \ : * ? " < > |` and control chars) with `-`, append `-file` to reserved Windows device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`), and enforce the expected output extension (`.pdf`, `.zip`, `.txt`, or image format).
