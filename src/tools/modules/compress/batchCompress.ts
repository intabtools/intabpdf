// Sequential batch PDF compression engine with individual failure isolation and dynamic progress reporting.
import type { CompressionPreset } from '../../../core/compress';
import { pdfProcessingService } from '../../../core/worker/service';
import { createZip, type ZipEntry } from '../../../core/zip';
import { batchFailure, BatchLimitError } from '../../batchOperation';
import { getCleanBaseName } from '../../filename';
import type { LoadingProgress } from '../../../components/loadingOperations';
import type { StagedFile } from '../../types';
import type { CompressionMode } from './compressConfig';

import type { ImageOnlyTargetOptions, ImageOnlyTargetResult } from './imageOnlyTarget';

export type ImageResult = Omit<
  ImageOnlyTargetResult,
  'outputBytes' | 'targetBytes' | 'targetMet' | 'attempts' | 'stopReason' | 'excessBytes' | 'sampledPages'
> & {
  targetBytes?: number;
  targetMet?: boolean;
  attempts?: number;
  stopReason?: ImageOnlyTargetResult['stopReason'];
  excessBytes?: number;
  sampledPages?: ImageOnlyTargetResult['sampledPages'];
  name: string;
  offset: number;
};

export type ImageOnlyBatchOptions =
  | (Pick<ImageOnlyTargetOptions, 'targetBytes' | 'color' | 'allowExtreme'> & { manual?: false })
  | {
      manual: true;
      dpi: number;
      jpegQuality?: number;
      color: NonNullable<ImageOnlyTargetOptions['color']>;
    };

export interface BatchCompressionOptions {
  imageOnly?: ImageOnlyBatchOptions;
  mode: CompressionMode;
  targetBytes?: number | null;
  corePreset?: CompressionPreset;
  downsampleImages?: boolean;
  stripMetadata?: boolean;
}

export interface BatchCompressionCallbacks {
  updateMessage?: (message: string) => void;
  updateProgress?: (progress: LoadingProgress | null) => void;
  onExtraStateChange?: (key: string, value: unknown) => void;
  signal?: AbortSignal;
}

export async function executeBatchCompression(
  stagedFiles: StagedFile[],
  options: BatchCompressionOptions,
  callbacks?: BatchCompressionCallbacks
): Promise<Uint8Array> {
  if (stagedFiles.length === 0) {
    throw new Error('No files staged for processing.');
  }

  if (callbacks?.signal?.aborted) {
    throw new DOMException('Operation cancelled', 'AbortError');
  }

  const isImageOnly = Boolean(options.imageOnly);
  const isManualImageOnly = Boolean(options.imageOnly?.manual);
  const solve =
    isImageOnly && !isManualImageOnly
      ? (await import('./imageOnlyTarget')).compressImageOnlyToTarget
      : undefined;
  const runManual = isManualImageOnly
    ? (await import('./imageOnly')).compressImageOnly
    : undefined;
  const results: ImageResult[] = [];
  let retained = 0;
  const zipEntries: ZipEntry[] = [];
  const usedNames = new Set<string>();
  const failures: { fileName: string; reason: string }[] = [];
  let successfulOriginalBytes = 0;

  for (let i = 0; i < stagedFiles.length; i++) {
    if (callbacks?.signal?.aborted) {
      throw new DOMException('Operation cancelled', 'AbortError');
    }

    const curFile = stagedFiles[i];
    callbacks?.updateMessage?.(`Compressing file ${i + 1} of ${stagedFiles.length}…`);
    callbacks?.updateProgress?.({
      current: i,
      total: stagedFiles.length,
      label: `File ${i + 1} of ${stagedFiles.length}`,
    });
    // Micro-pause to allow UI loader re-render, paint, and cancel click
    await new Promise((resolve) => setTimeout(resolve, 10));

    if (callbacks?.signal?.aborted) {
      throw new DOMException('Operation cancelled', 'AbortError');
    }

    try {
      let compressedBytes: Uint8Array;
      let details: Omit<ImageResult, 'name' | 'offset'> | undefined;
      if (runManual && options.imageOnly?.manual) {
        const { dpi, jpegQuality, color } = options.imageOnly;
        const effectiveQuality = color === 'monochrome' ? undefined : jpegQuality;
        const outputBytes = await runManual(curFile.bytes, {
          dpi,
          jpegQuality: effectiveQuality,
          color,
          signal: callbacks?.signal,
          onProgress({ stage, current, total }) {
            const prefix = stagedFiles.length > 1 ? `PDF ${i + 1} of ${stagedFiles.length} · ` : '';
            callbacks?.updateMessage?.(
              prefix + (stage === 'saving' ? 'Saving PDF…' : 'Creating image-only PDF…')
            );
            callbacks?.updateProgress?.({ current, total, label: 'Page' });
          },
        });
        compressedBytes = outputBytes;
        const warnings = [
          'Every page was converted to an image. Text, links, forms and signatures are no longer interactive.',
        ];
        if (color === 'monochrome') {
          warnings.push('Black & white removes all colors and intermediate shades. Preview before saving.');
        }
        if (outputBytes.length > curFile.size) {
          warnings.push('The output is larger than the original. Try a lower DPI or JPEG quality.');
        }
        details = {
          actualBytes: outputBytes.length,
          originalBytes: curFile.size,
          smallerThanOriginal: outputBytes.length < curFile.size,
          dpi,
          jpegQuality: effectiveQuality,
          warnings,
        };
        retained += outputBytes.length;
        if (stagedFiles.length > 1 && retained > 64 * 1024 * 1024)
          throw new BatchLimitError(
            'Image-only PDFs exceed the 64 MiB batch output limit. Split the batch.'
          );
      } else if (solve && options.imageOnly && !options.imageOnly.manual) {
        const { outputBytes, ...summary } = await solve(curFile.bytes, {
          ...options.imageOnly,
          signal: callbacks?.signal,
          onProgress({ stage, attempt, current, total }) {
            const prefix = stagedFiles.length > 1 ? `PDF ${i + 1} of ${stagedFiles.length} · ` : '';
            callbacks?.updateMessage?.(
              prefix +
                (stage === 'sampling'
                  ? 'Sampling pages…'
                  : stage === 'saving'
                    ? 'Measuring output…'
                    : `Creating image-only PDF · attempt ${attempt} of 3`)
            );
            callbacks?.updateProgress?.({
              current,
              total,
              label: stage === 'sampling' ? 'Sample' : 'Page',
            });
          },
        });
        compressedBytes = outputBytes;
        details = summary;
        retained += outputBytes.length;
        if (stagedFiles.length > 1 && retained > 64 * 1024 * 1024)
          throw new BatchLimitError(
            'Image-only PDFs exceed the 64 MiB batch output limit. Split the batch.'
          );
      } else {
        compressedBytes = await pdfProcessingService.execute(
          'compress',
          {
            buffer: curFile.bytes,
            options: {
              targetBytes:
                options.mode === 'target' ? (options.targetBytes ?? undefined) : undefined,
              preset: options.corePreset,
              downsampleImages: options.downsampleImages ?? true,
              stripMetadata: options.stripMetadata ?? false,
            },
          },
          { signal: callbacks?.signal }
        );
      }
      if (callbacks?.signal?.aborted) {
        throw new DOMException('Operation cancelled', 'AbortError');
      }

      const rawBase = getCleanBaseName(curFile.name) || `document-${i + 1}`;
      const prefix = details ? 'image-only' : 'compressed';
      let entryName = `${prefix}-${rawBase}.pdf`;
      let counter = 2;
      while (usedNames.has(entryName.toLowerCase())) {
        entryName = `${prefix}-${rawBase}-${counter}.pdf`;
        counter++;
      }
      usedNames.add(entryName.toLowerCase());

      if (details) results.push({ ...details, name: entryName, offset: 0 });
      zipEntries.push({
        name: entryName,
        bytes: compressedBytes,
      });
      successfulOriginalBytes += curFile.size;
    } catch (err) {
      if (
        err instanceof BatchLimitError ||
        callbacks?.signal?.aborted ||
        (err instanceof Error &&
          (err.name === 'AbortError' || (!isImageOnly && err.message.toLowerCase().includes('cancel'))))
      ) {
        throw err;
      }
      const reason =
        err instanceof Error && err.message ? err.message : 'Corrupt or unsupported PDF structure';
      failures.push({
        fileName: curFile.name,
        reason,
      });
    }
  }

  if (callbacks?.signal?.aborted) {
    throw new DOMException('Operation cancelled', 'AbortError');
  }

  if (zipEntries.length === 0) {
    throw batchFailure('compress', failures);
  }

  let output: Uint8Array;
  if (isImageOnly && stagedFiles.length === 1) {
    output = zipEntries[0].bytes;
  } else {
    if (isImageOnly) {
      callbacks?.updateMessage?.('Creating ZIP…');
      callbacks?.updateProgress?.(null);
      await new Promise((resolve) => setTimeout(resolve, 0));
      callbacks?.signal?.throwIfAborted();
    }
    output = createZip(
      zipEntries,
      isImageOnly
        ? (index, offset) => {
            results[index].offset = offset;
          }
        : undefined
    );
  }
  callbacks?.signal?.throwIfAborted();
  if (isImageOnly) callbacks?.onExtraStateChange?.('imageResults', results);
  callbacks?.onExtraStateChange?.('batchStats', {
    total: stagedFiles.length,
    successCount: zipEntries.length,
    failureCount: failures.length,
    failures,
  });
  callbacks?.onExtraStateChange?.('successfulOriginalBytes', successfulOriginalBytes);

  return output;
}
