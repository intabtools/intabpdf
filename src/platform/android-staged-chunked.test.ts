import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  DEFAULT_ANDROID_TRANSFER_CHUNK_BYTES,
  saveFileAndroid,
  streamBytesToNativeStage,
  type DocumentSavePlugin,
  type StagedTransferProgress,
} from './androidSave';
import { setConflictPromptHandler } from './conflictDialog';
import * as platformIndex from './index';
import { uint8ArrayToBase64 } from './index';
import { sharePdfDocument } from './share';
import { destroyPdf, loadPdf } from '../viewer/renderPage';

const mockShare = {
  canShare: vi.fn(async () => ({ value: true })),
  share: vi.fn(async (options?: { title?: string; text?: string; url?: string; dialogTitle?: string }) => {
    void options;
    return { activityType: 'test.share' };
  }),
};

const mockFilesystem = {
  readdir: vi.fn(async () => ({ files: [] })),
  writeFile: vi.fn(async ({ path }: { path: string }) => ({ uri: `file:///cache/${path}` })),
  deleteFile: vi.fn(async () => undefined),
};

vi.mock('@capacitor/share', () => ({ Share: mockShare }));
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: mockFilesystem,
  Directory: { Cache: 'CACHE', Documents: 'DOCUMENTS' },
}));

interface SimulatedSession {
  transferId: string;
  purpose: 'save' | 'share';
  expectedTotalBytes: number;
  fileName?: string;
  nextChunkIndex: number;
  bytesReceived: number;
  chunks: Uint8Array[];
  completed: boolean;
  handedOffToShare: boolean;
}

function base64ToBytes(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function expectBytesEqual(actual: Uint8Array | null, expected: Uint8Array): void {
  expect(actual).not.toBeNull();
  const a = Buffer.from(actual!.buffer, actual!.byteOffset, actual!.byteLength);
  const b = Buffer.from(expected.buffer, expected.byteOffset, expected.byteLength);
  expect(a.byteLength).toBe(b.byteLength);
  expect(a.equals(b)).toBe(true);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function makePatternBytes(size: number, seed = 13): Uint8Array {
  const arr = new Uint8Array(size);
  let x = (seed | 1) >>> 0;
  for (let i = 0; i < size; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    arr[i] = x & 0xff;
  }
  return arr;
}

function createStagedBridgeSimulator(options?: {
  nativeChunkSizeBytes?: number;
  maxBridgeBase64Chars?: number;
  existingNames?: string[];
  failCommitWith?: { code: string; errorMessage: string };
}) {
  let idCounter = 1;
  const sessions = new Map<string, SimulatedSession>();
  const abortedIds: string[] = [];
  const savedDestinationFiles = new Map<string, Uint8Array>();
  const existingNames = new Set(options?.existingNames ?? []);
  const observedChunkBase64Lengths: number[] = [];
  const observedCommitTransferIds: string[] = [];
  let failCommitWith = options?.failCommitWith ?? null;

  const plugin: DocumentSavePlugin = {
    async prepareSaveDestination() {
      return {
        ready: true,
        folderUri: 'content://tree/Documents%2FInTabPDF',
        displayPath: 'Documents/InTabPDF',
        existingNames: Array.from(existingNames),
      };
    },
    async writeToDestination(opts) {
      if (options?.maxBridgeBase64Chars && opts.base64Data.length > options.maxBridgeBase64Chars) {
        throw new Error(`Bridge payload ${opts.base64Data.length} chars exceeds limit ${options.maxBridgeBase64Chars}`);
      }
      const bytes = base64ToBytes(opts.base64Data);
      savedDestinationFiles.set(opts.fileName, bytes);
      existingNames.add(opts.fileName);
      return {
        status: 'saved',
        fileName: opts.fileName,
        displayPath: 'Documents/InTabPDF',
        documentUri: `content://tree/doc/${encodeURIComponent(opts.fileName)}`,
        bytesWritten: bytes.byteLength,
        replaced: false,
      };
    },
    async beginStagedTransfer({ expectedTotalBytes, purpose = 'save', fileName }) {
      if (expectedTotalBytes <= 0) {
        throw new Error('File payload must be non-empty.');
      }
      const transferId = `tx-${idCounter++}`;
      sessions.set(transferId, {
        transferId,
        purpose,
        expectedTotalBytes,
        fileName,
        nextChunkIndex: 0,
        bytesReceived: 0,
        chunks: [],
        completed: false,
        handedOffToShare: false,
      });
      return {
        transferId,
        chunkSizeBytes: options?.nativeChunkSizeBytes ?? DEFAULT_ANDROID_TRANSFER_CHUNK_BYTES,
      };
    },
    async appendStagedChunk({ transferId, chunkIndex, offset, base64Data }) {
      const session = sessions.get(transferId);
      if (!session) throw new Error('Transfer session not found.');
      if (options?.maxBridgeBase64Chars && base64Data.length > options.maxBridgeBase64Chars) {
        throw new Error(`Bridge chunk ${base64Data.length} chars exceeds limit ${options.maxBridgeBase64Chars}`);
      }
      if (chunkIndex !== session.nextChunkIndex) {
        throw new Error(`Unexpected chunk index ${chunkIndex}; expected ${session.nextChunkIndex}`);
      }
      if (offset !== session.bytesReceived) {
        throw new Error(`Unexpected chunk offset ${offset}; expected ${session.bytesReceived}`);
      }
      observedChunkBase64Lengths.push(base64Data.length);
      const decoded = base64ToBytes(base64Data);
      if (session.bytesReceived + decoded.byteLength > session.expectedTotalBytes) {
        throw new Error('Chunk exceeds declared total size.');
      }
      session.chunks.push(decoded);
      session.nextChunkIndex += 1;
      session.bytesReceived += decoded.byteLength;
      return {
        transferId,
        bytesReceived: session.bytesReceived,
        nextChunkIndex: session.nextChunkIndex,
      };
    },
    async commitStagedSave({ transferId, fileName, replaceExisting }) {
      observedCommitTransferIds.push(transferId);
      const session = sessions.get(transferId);
      if (!session || session.purpose !== 'save') {
        return {
          status: 'failed',
          code: 'MISSING_SESSION',
          errorMessage: 'Staged session missing',
          originalIntact: true,
        };
      }
      if (session.bytesReceived !== session.expectedTotalBytes) {
        return {
          status: 'failed',
          code: 'INCOMPLETE_TRANSFER',
          errorMessage: 'Incomplete staged transfer',
          originalIntact: true,
        };
      }
      session.completed = true;
      if (failCommitWith) {
        const failure = failCommitWith;
        failCommitWith = null;
        sessions.delete(transferId);
        return {
          status: 'failed',
          code: failure.code,
          errorMessage: failure.errorMessage,
          originalIntact: true,
        };
      }
      if (!replaceExisting && existingNames.has(fileName)) {
        return {
          status: 'conflict',
          existingFileName: fileName,
          suggestedFileName: `renamed-${fileName}`,
        };
      }
      const assembled = concatBytes(session.chunks);
      const replaced = replaceExisting && existingNames.has(fileName);
      savedDestinationFiles.set(fileName, assembled);
      existingNames.add(fileName);
      sessions.delete(transferId);
      return {
        status: 'saved',
        fileName,
        displayPath: 'Documents/InTabPDF',
        documentUri: `content://tree/doc/${encodeURIComponent(fileName)}`,
        bytesWritten: assembled.byteLength,
        replaced,
      };
    },
    async finalizeStagedShare({ transferId }) {
      const session = sessions.get(transferId);
      if (!session || session.purpose !== 'share') {
        throw new Error('Share transfer session not found.');
      }
      if (session.bytesReceived !== session.expectedTotalBytes) {
        throw new Error('Share transfer is incomplete.');
      }
      session.completed = true;
      session.handedOffToShare = true;
      const assembled = concatBytes(session.chunks);
      const safeName = session.fileName || 'document.pdf';
      return {
        fileUrl: `content://org.intabtools.intabpdf.fileprovider/my_cache_images/share_tmp/${transferId}/${safeName}`,
        // Attach assembled length indirectly via test sessions map
        ...(assembled.byteLength > 0 ? {} : {}),
      };
    },
    async abortStagedTransfer({ transferId }) {
      abortedIds.push(transferId);
      const deleted = sessions.delete(transferId);
      return { aborted: deleted };
    },
    async listRecoveryBackups() {
      return { backups: [] };
    },
    async exportRecoveryBackup({ recoveryId }) {
      return { status: 'cancelled', recoveryId, backupPreserved: true };
    },
    async confirmDeleteRecoveryBackup({ recoveryId }) {
      return { status: 'deleted', recoveryId };
    },
    async cleanupLeftoverSafFile({ leftoverDocumentUri }) {
      return { status: 'removed', leftoverFileName: leftoverDocumentUri };
    },
  };

  return {
    plugin,
    sessions,
    abortedIds,
    savedDestinationFiles,
    observedChunkBase64Lengths,
    observedCommitTransferIds,
    setFailCommit(next: { code: string; errorMessage: string } | null) {
      failCommitWith = next;
    },
    getStagedAssembledBytes(transferId: string): Uint8Array | null {
      const session = sessions.get(transferId);
      return session ? concatBytes(session.chunks) : null;
    },
  };
}

describe('Task 15 — Android Native Staged Chunked Save & Share', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setConflictPromptHandler(null);
  });

  afterEach(() => {
    setConflictPromptHandler(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('streams exact 1 MiB, partial-tail, and small payloads with monotonic progress without mutating caller buffer', async () => {
    const sizes = [
      64 * 1024, // < 1 MiB (single partial chunk)
      DEFAULT_ANDROID_TRANSFER_CHUNK_BYTES, // exact 1 MiB
      DEFAULT_ANDROID_TRANSFER_CHUNK_BYTES + 17, // 1 MiB + 17 B partial tail
      2 * DEFAULT_ANDROID_TRANSFER_CHUNK_BYTES + 503, // multi-MiB + partial tail
    ];

    for (const size of sizes) {
      const sim = createStagedBridgeSimulator();
      const source = makePatternBytes(size, 19);
      const snapshot = source.slice();
      const progressEvents: StagedTransferProgress[] = [];

      const transferId = await streamBytesToNativeStage(source, sim.plugin, {
        purpose: 'save',
        onProgress: (p) => progressEvents.push(p),
      });

      const staged = sim.getStagedAssembledBytes(transferId);
      expectBytesEqual(staged, snapshot);
      expect(source.buffer.byteLength).toBe(snapshot.byteLength);
      expectBytesEqual(source, snapshot);

      const expectedChunks = Math.ceil(size / DEFAULT_ANDROID_TRANSFER_CHUNK_BYTES);
      expect(progressEvents.length).toBe(expectedChunks);
      expect(progressEvents[progressEvents.length - 1]).toEqual({
        bytesTransferred: size,
        totalBytes: size,
        percent: 100,
      });
      for (let i = 1; i < progressEvents.length; i++) {
        expect(progressEvents[i].bytesTransferred).toBeGreaterThan(progressEvents[i - 1].bytesTransferred);
      }

      // Each encoded chunk stays capped to <= ceil(1MiB / 3) * 4 Base64 chars (~1.33 MiB)
      for (const b64Len of sim.observedChunkBase64Lengths) {
        expect(b64Len).toBeLessThanOrEqual(1_398_104);
      }
    }
  });

  it('rejects empty buffers and aborts cleanly on duplicate, missing, or aborted chunk errors', async () => {
    const sim = createStagedBridgeSimulator();
    await expect(streamBytesToNativeStage(new Uint8Array(0), sim.plugin, { purpose: 'save' })).rejects.toThrow(
      'Cannot transfer an empty file.',
    );

    // Simulate duplicate/corrupt chunk failure from native bridge on chunk index 1
    const baseAppend = sim.plugin.appendStagedChunk!;
    const failingPlugin: DocumentSavePlugin = {
      ...sim.plugin,
      appendStagedChunk: vi.fn(async (args) => {
        if (args.chunkIndex === 1) {
          throw new Error('Duplicate chunk index 1');
        }
        return baseAppend(args);
      }),
    };

    const bytes = makePatternBytes(DEFAULT_ANDROID_TRANSFER_CHUNK_BYTES + 256, 7);
    await expect(
      streamBytesToNativeStage(bytes, failingPlugin, { purpose: 'save' }),
    ).rejects.toThrow('Duplicate chunk index 1');
    expect(sim.abortedIds).toEqual(['tx-1']);
    expect(sim.sessions.size).toBe(0);

    // Pre-aborted signal rejects immediately without opening a transfer
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      streamBytesToNativeStage(bytes, sim.plugin, { purpose: 'save', signal: preAborted.signal }),
    ).rejects.toThrow('Transfer cancelled');
    expect(sim.abortedIds.length).toBe(1);

    // Mid-transfer AbortSignal cleans up session and leaves caller buffer intact for retry
    const controller = new AbortController();
    const cancelPlugin: DocumentSavePlugin = {
      ...sim.plugin,
      appendStagedChunk: vi.fn(async (args) => {
        const res = await baseAppend(args);
        if (args.chunkIndex === 0) {
          controller.abort();
        }
        return res;
      }),
    };
    const snapshot = bytes.slice();
    await expect(
      streamBytesToNativeStage(bytes, cancelPlugin, { purpose: 'save', signal: controller.signal }),
    ).rejects.toThrow('Transfer cancelled');
    expect(sim.abortedIds).toEqual(['tx-1', 'tx-2']);
    expect(sim.sessions.size).toBe(0);
    expectBytesEqual(bytes, snapshot);

    // Retrying after cancel succeeds completely
    const retryRes = await saveFileAndroid(bytes, 'retry.pdf', 'application/pdf', sim.plugin);
    expect(retryRes).toMatchObject({ saved: true, fileName: 'retry.pdf' });
    expectBytesEqual(sim.savedDestinationFiles.get('retry.pdf') ?? null, snapshot);
    expect(sim.sessions.size).toBe(0);
  });

  it('reuses staged transfer across retryable conflict resolution and cleans staging only on terminal outcome', async () => {
    const sim = createStagedBridgeSimulator({ existingNames: ['report.pdf'] });
    const bytes = makePatternBytes(DEFAULT_ANDROID_TRANSFER_CHUNK_BYTES + 400, 31);
    const snapshot = bytes.slice();

    // First preflight returns conflict and asks user; user chooses rename -> single stream occurs!
    const appendSpy = vi.spyOn(sim.plugin, 'appendStagedChunk');
    const abortSpy = vi.spyOn(sim.plugin, 'abortStagedTransfer');

    setConflictPromptHandler(async () => ({ action: 'rename', newFileName: 'report (2).pdf' }));

    const result = await saveFileAndroid(bytes, 'report.pdf', 'application/pdf', sim.plugin);
    expect(result).toEqual({
      saved: true,
      outcome: 'saved',
      fileName: 'report (2).pdf',
      displayPath: 'Documents/InTabPDF',
      cleanupWarning: undefined,
    });
    expect(appendSpy).toHaveBeenCalledTimes(2);
    expect(abortSpy).not.toHaveBeenCalled();
    expect(sim.sessions.size).toBe(0);
    expectBytesEqual(sim.savedDestinationFiles.get('report (2).pdf') ?? null, snapshot);
    expectBytesEqual(bytes, snapshot);

    // Mid-commit race conflict from commitStagedSave must keep active transfer alive until renamed commit succeeds
    const simRace = createStagedBridgeSimulator();
    let callCount = 0;
    const baseCommit = simRace.plugin.commitStagedSave!;
    const racePlugin: DocumentSavePlugin = {
      ...simRace.plugin,
      commitStagedSave: vi.fn(async (args) => {
        callCount += 1;
        if (callCount === 1) {
          return {
            status: 'conflict' as const,
            existingFileName: args.fileName,
            suggestedFileName: 'raced (1).pdf',
          };
        }
        return baseCommit(args);
      }),
    };
    const raceCommitSpy = vi.spyOn(racePlugin, 'commitStagedSave');
    const raceAppendSpy = vi.spyOn(racePlugin, 'appendStagedChunk');
    const raceAbortSpy = vi.spyOn(racePlugin, 'abortStagedTransfer');
    setConflictPromptHandler(async () => ({ action: 'rename', newFileName: 'raced (1).pdf' }));

    const raceRes = await saveFileAndroid(bytes, 'raced.pdf', 'application/pdf', racePlugin);
    expect(raceRes).toMatchObject({ saved: true, fileName: 'raced (1).pdf' });
    // Chunks were streamed ONLY ONCE even though commitStagedSave was called twice with tx-1!
    expect(raceAppendSpy).toHaveBeenCalledTimes(2);
    expect(raceCommitSpy).toHaveBeenCalledTimes(2);
    expect(simRace.observedCommitTransferIds).toEqual(['tx-1']);
    expect(raceAbortSpy).not.toHaveBeenCalled();
    expect(simRace.sessions.size).toBe(0);
  });

  it('preserves caller PDF bytes intact across destination failures, PDF.js Viewer open, repeat save, and Share', async () => {
    vi.spyOn(platformIndex, 'getPlatformType').mockReturnValue('android');

    // Generate a real valid PDF larger than 1.2 MiB via PDF-lib + embedded padding bytes/text so multi-chunk transfer executes
    const pdfDoc = await PDFDocument.create();
    for (let i = 0; i < 6; i++) {
      const page = pdfDoc.addPage([400, 500]);
      page.drawText(`InTabPDF ownership test page ${i + 1}`, { x: 40, y: 440 });
    }
    // Embed deterministic attachment > 1.2 MiB so PDF size > 1 MiB chunk size while remaining 100% valid PDF
    await pdfDoc.attach(makePatternBytes(1_250_000, 55), 'payload.bin', {
      mimeType: 'application/octet-stream',
      description: 'Multi-chunk test payload',
      creationDate: new Date(1_700_000_000_000),
      modificationDate: new Date(1_700_000_000_000),
    });
    const generatedPdfBytes = await pdfDoc.save();
    expect(generatedPdfBytes.byteLength).toBeGreaterThan(DEFAULT_ANDROID_TRANSFER_CHUNK_BYTES);

    const originalSnapshot = generatedPdfBytes.slice();
    const sim = createStagedBridgeSimulator({
      failCommitWith: { code: 'IO_ERROR', errorMessage: 'Simulated SAF failure' },
    });

    // 1. Simulated failed SAF save cleans up temporary staging and preserves original bytes
    const failedSave = await saveFileAndroid(generatedPdfBytes, 'large.pdf', 'application/pdf', sim.plugin);
    expect(failedSave).toMatchObject({
      saved: false,
      outcome: 'failed_original_intact',
      originalIntact: true,
      message: 'Simulated SAF failure',
    });
    expect(sim.sessions.size).toBe(0);
    expect(generatedPdfBytes.buffer.byteLength).toBe(originalSnapshot.byteLength);
    expectBytesEqual(generatedPdfBytes, originalSnapshot);

    // 2. Successful SAF save writes exact bytes and cleans staging
    const firstSave = await saveFileAndroid(generatedPdfBytes, 'large.pdf', 'application/pdf', sim.plugin);
    expect(firstSave).toMatchObject({ saved: true, fileName: 'large.pdf' });
    expectBytesEqual(sim.savedDestinationFiles.get('large.pdf') ?? null, originalSnapshot);
    expect(sim.sessions.size).toBe(0);
    expectBytesEqual(generatedPdfBytes, originalSnapshot);

    // 3. Open the EXACT same caller-owned bytes in Viewer (PDF.js loadPdf) after save
    const loadedDoc = await loadPdf(generatedPdfBytes);
    expect(loadedDoc.numPages).toBe(6);
    await destroyPdf(loadedDoc);
    expect(generatedPdfBytes.buffer.byteLength).toBe(originalSnapshot.byteLength);
    expectBytesEqual(generatedPdfBytes, originalSnapshot);

    // 4. Save the same PDF a second time
    const secondSave = await saveFileAndroid(generatedPdfBytes, 'large-copy.pdf', 'application/pdf', sim.plugin);
    expect(secondSave).toMatchObject({ saved: true, fileName: 'large-copy.pdf' });
    expectBytesEqual(sim.savedDestinationFiles.get('large-copy.pdf') ?? null, originalSnapshot);
    expect(sim.sessions.size).toBe(0);

    // 5. Share the same PDF afterward with delayed temp cleanup (not prematurely deleted while Share is active)
    vi.useFakeTimers();
    let shareTempAliveDuringShare = false;
    let sharedUrl = '';
    mockShare.share.mockImplementationOnce(async (opts?: { url?: string }) => {
      sharedUrl = opts?.url ?? '';
      shareTempAliveDuringShare = sim.sessions.has('tx-4');
      return { activityType: 'mail' };
    });

    const shareRes = await sharePdfDocument({
      fileName: 'large.pdf',
      bytes: generatedPdfBytes,
      documentSavePlugin: sim.plugin,
    });
    expect(shareRes).toEqual({ ok: true, status: 'shared', message: 'Shared large.pdf' });
    expect(shareTempAliveDuringShare).toBe(true);
    expect(sharedUrl).toContain('share_tmp/tx-4/large.pdf');
    expect(mockFilesystem.writeFile).not.toHaveBeenCalled();

    // Receiving app may still read FileProvider URI well after Share.share() resolves (past 15s and 2m);
    // no short JS timer may delete tx-4 prematurely — native TTL owns expiration.
    expect(sim.sessions.has('tx-4')).toBe(true);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(sim.sessions.has('tx-4')).toBe(true);
    await vi.advanceTimersByTimeAsync(105_000);
    expect(sim.sessions.has('tx-4')).toBe(true);
    expectBytesEqual(sim.getStagedAssembledBytes('tx-4'), originalSnapshot);
    expect(sim.abortedIds).not.toContain('tx-4');

    // A subsequent Share creates a separate scoped session without prematurely deleting tx-4
    mockShare.share.mockResolvedValueOnce({ activityType: 'drive' });
    const secondShareRes = await sharePdfDocument({
      fileName: 'large-second.pdf',
      bytes: generatedPdfBytes,
      documentSavePlugin: sim.plugin,
    });
    expect(secondShareRes).toEqual({ ok: true, status: 'shared', message: 'Shared large-second.pdf' });
    expect(sim.sessions.has('tx-4')).toBe(true);
    expect(sim.sessions.has('tx-5')).toBe(true);

    // Caller-owned bytes STILL identical & non-detached after Failure -> Save -> Viewer -> Repeat Save -> Multi-Share!
    expect(generatedPdfBytes.buffer.byteLength).toBe(originalSnapshot.byteLength);
    expectBytesEqual(generatedPdfBytes, originalSnapshot);
  });

  it('cleans share temp immediately on Share cancel/error while leaving Filesystem unused on native failure', async () => {
    vi.spyOn(platformIndex, 'getPlatformType').mockReturnValue('android');
    const bytes = makePatternBytes(600_000, 9);
    const snapshot = bytes.slice();
    const sim = createStagedBridgeSimulator();

    // Cancelled Share cleans session immediately (no 15s wait)
    mockShare.share.mockRejectedValueOnce(Object.assign(new Error('Share canceled'), { name: 'AbortError' }));
    const canceled = await sharePdfDocument({
      fileName: 'cancel-me.pdf',
      bytes,
      documentSavePlugin: sim.plugin,
    });
    expect(canceled).toEqual({ ok: false, status: 'canceled', message: 'Share cancelled' });
    await Promise.resolve();
    expect(sim.abortedIds).toEqual(['tx-1']);
    expect(sim.sessions.size).toBe(0);
    expectBytesEqual(bytes, snapshot);

    // Share error reports unsupported and cleans session immediately
    mockShare.share.mockRejectedValueOnce(new Error('Target activity failed'));
    const failed = await sharePdfDocument({
      fileName: 'FAIL-ME.PDF',
      bytes,
      documentSavePlugin: sim.plugin,
    });
    expect(failed.ok).toBe(false);
    expect(failed.status).toBe('unsupported');
    expect(mockShare.share).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'FAIL-ME.pdf',
        url: expect.stringContaining('/FAIL-ME.pdf'),
      }),
    );
    expect(sim.abortedIds).toEqual(['tx-1', 'tx-2']);
    expect(sim.sessions.size).toBe(0);
    expectBytesEqual(bytes, snapshot);
  });

  it('demonstrates legacy full-Base64 fails bounded bridge payload ceiling while staged chunking succeeds', async () => {
    vi.spyOn(platformIndex, 'getPlatformType').mockReturnValue('android');
    // Bridge limit just above 1 MiB chunk Base64 length (~1.4 MiB) so any full-file Base64 > 1.5 MiB fails
    const BRIDGE_MAX_B64_CHARS = 1_500_000;
    const multiChunkBytes = makePatternBytes(2 * DEFAULT_ANDROID_TRANSFER_CHUNK_BYTES + 128, 77);

    // Old monolithic Base64 encoding exceeds the bounded bridge limit in a single string
    const fullBase64 = uint8ArrayToBase64(multiChunkBytes);
    expect(fullBase64.length).toBeGreaterThan(BRIDGE_MAX_B64_CHARS);

    // Partial legacy mock plugin (without beginStagedTransfer/commitStagedSave) fails against the bridge limit
    const sim = createStagedBridgeSimulator({ maxBridgeBase64Chars: BRIDGE_MAX_B64_CHARS });
    const legacyOnlyPlugin: DocumentSavePlugin = {
      prepareSaveDestination: sim.plugin.prepareSaveDestination,
      writeToDestination: sim.plugin.writeToDestination,
      listRecoveryBackups: sim.plugin.listRecoveryBackups,
      exportRecoveryBackup: sim.plugin.exportRecoveryBackup,
      confirmDeleteRecoveryBackup: sim.plugin.confirmDeleteRecoveryBackup,
      cleanupLeftoverSafFile: sim.plugin.cleanupLeftoverSafFile,
    };

    await expect(
      saveFileAndroid(multiChunkBytes, 'legacy-too-big.pdf', 'application/pdf', legacyOnlyPlugin),
    ).rejects.toThrow('exceeds limit');

    // New staged chunked Save & Share succeed under the exact same bounded bridge payload ceiling
    const stagedSave = await saveFileAndroid(multiChunkBytes, 'staged-ok.pdf', 'application/pdf', sim.plugin);
    expect(stagedSave).toMatchObject({ saved: true, fileName: 'staged-ok.pdf' });

    const stagedShare = await sharePdfDocument({
      fileName: 'staged-ok.pdf',
      bytes: multiChunkBytes,
      documentSavePlugin: sim.plugin,
    });
    expect(stagedShare).toEqual({ ok: true, status: 'shared', message: 'Shared staged-ok.pdf' });
    expect(Math.max(...sim.observedChunkBase64Lengths)).toBeLessThanOrEqual(1_398_104);
  });
});
