// Multi-PDF batch conversion orchestrator enforcing aggregate memory and ZIP entry-count budgets.
import { getPdfPageCount } from '../../../core/split';
import { MAX_ZIP32_ENTRY_COUNT } from '../../../core/zip';
import { BatchLimitError, executeBatchOperation } from '../../batchOperation';
import { getCleanBaseName } from '../../filename';
import type { LoadingProgress } from '../../../components/loadingOperations';
import type { StagedFile } from '../../types';
import { parseImagePageSelection } from './pageSelection';
import {
  formatCumulativeMemoryError,
  formatZipEntryLimitError,
  renderPdfPageImages,
} from './renderer';
import {
  MAX_CUMULATIVE_BYTES,
  type ImageFormat,
  type ResolutionPreset,
} from './types';

export interface PdfBatchToImagesOptions {
  stagedFiles: StagedFile[];
  format: ImageFormat;
  scale: ResolutionPreset;
  jpegQuality?: number;
  pageSelectionMode: 'all' | 'range';
  rangeInput: string;
  updateMessage?: (message: string) => void;
  updateProgress?: (progress: LoadingProgress | null) => void;
  onExtraStateChange?: (key: string, value: unknown) => void;
  signal?: AbortSignal;
  maxCumulativeBytes?: number;
  maxZipEntries?: number;
  getPageCount?: (bytes: Uint8Array) => Promise<number>;
}

export interface PdfBatchToImagesResult {
  zipBytes: Uint8Array;
  imageCount: number;
}

/**
 * Converts multiple staged PDFs into a single ZIP archive while enforcing
 * shared aggregate encoded-image byte and ZIP entry-count budgets across files.
 */
export async function convertPdfBatchToImages({
  stagedFiles,
  format,
  scale,
  jpegQuality = 0.85,
  pageSelectionMode,
  rangeInput,
  updateMessage,
  updateProgress,
  onExtraStateChange,
  signal,
  maxCumulativeBytes = MAX_CUMULATIVE_BYTES,
  maxZipEntries = MAX_ZIP32_ENTRY_COUNT,
  getPageCount = getPdfPageCount,
}: PdfBatchToImagesOptions): Promise<PdfBatchToImagesResult> {
  let retainedBytes = 0;
  let retainedEntries = 0;
  let totalImageCount = 0;

  const zipBytes = await executeBatchOperation({
    actionVerb: 'Converting',
    stagedFiles,
    updateMessage,
    updateProgress,
    onExtraStateChange,
    signal,
    processFile: async (curFile, fileIndex) => {
      const curDocPageCount = await getPageCount(curFile.bytes);
      let targetPages: number[];

      if (pageSelectionMode === 'all') {
        targetPages = Array.from({ length: curDocPageCount }, (_, i) => i + 1);
      } else {
        const parsed = parseImagePageSelection(rangeInput, curDocPageCount);
        if (parsed.error || parsed.pages.length === 0) {
          throw new Error(parsed.error || 'No matching pages for range selection');
        }
        targetPages = parsed.pages;
      }

      if (retainedEntries + targetPages.length > maxZipEntries) {
        throw new BatchLimitError(formatZipEntryLimitError(maxZipEntries));
      }

      if (retainedBytes >= maxCumulativeBytes) {
        throw new BatchLimitError(formatCumulativeMemoryError(maxCumulativeBytes));
      }

      const images = await renderPdfPageImages(curFile.bytes, {
        format,
        scale,
        jpegQuality,
        pages: targetPages,
        signal,
        maxCumulativeBytes,
        initialCumulativeBytes: retainedBytes,
        maxZipEntries: maxZipEntries - retainedEntries,
        onProgress: (progress) => {
          updateMessage?.(
            `[${fileIndex + 1}/${stagedFiles.length}] Converting page ${progress.current} of ${progress.total} (${progress.percent}%)…`
          );
          const overallFraction = (fileIndex + progress.current / Math.max(1, progress.total)) / stagedFiles.length;
          updateProgress?.({
            current: fileIndex + 1,
            total: stagedFiles.length,
            percent: Math.round(overallFraction * 100),
            label: `File ${fileIndex + 1}/${stagedFiles.length} • Page ${progress.current} of ${progress.total}`,
          });
        },
      });

      for (const img of images) {
        retainedBytes += img.bytes.byteLength;
      }
      retainedEntries += images.length;
      totalImageCount += images.length;

      const cleanBase = getCleanBaseName(curFile.name) || 'document';
      return images.map((img) => ({
        name: `${cleanBase}-${img.fileName}`,
        bytes: img.bytes,
      }));
    },
  });

  return {
    zipBytes,
    imageCount: totalImageCount,
  };
}
