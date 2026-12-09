// PDF page rasterization engine using PDF.js and HTMLCanvasElement.
// Designed to run outside src/core to preserve pure-core architecture.
import { destroyPdf, loadPdf } from '../../../viewer/renderPage';
import { createZip, MAX_ZIP32_ENTRY_COUNT, type ZipEntry } from '../../../core/zip';
import { BatchLimitError } from '../../batchOperation';
import {
  MAX_CUMULATIVE_BYTES,
  type ConvertedPageImage,
  type PdfToImagesOptions,
  type PdfToImagesResult,
} from './types';

export { MAX_CUMULATIVE_BYTES };
export const MAX_RENDER_PIXELS = 25000000; // 25 megapixels safety limit per page

export function formatCumulativeMemoryError(maxCumulativeBytes: number): string {
  const thresholdLabel =
    maxCumulativeBytes >= 1024 * 1024
      ? `${Math.round(maxCumulativeBytes / (1024 * 1024))} MB`
      : `${maxCumulativeBytes} bytes`;
  return `Cumulative image output exceeded memory safety threshold (${thresholdLabel}). To convert more pages, select a lower resolution, JPEG format, or smaller batches.`;
}

export function formatZipEntryLimitError(maxZipEntries: number): string {
  return `Cumulative image output exceeded maximum ZIP entry count (${maxZipEntries} entries). To convert more pages, split the conversion into smaller batches.`;
}

function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('Conversion cancelled');
  }
}

/**
 * Encodes an HTML canvas element into compressed image bytes (PNG or JPEG).
 * Supports both standard canvas.toBlob() and canvas.toDataURL() fallbacks.
 */
export async function canvasToBytes(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
  signal?: AbortSignal
): Promise<Uint8Array> {
  throwIfCancelled(signal);
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), mimeType, quality);
    });
    // Native encoding cannot be interrupted. Skip reading its result after cancellation.
    throwIfCancelled(signal);

    if (blob) {
      const buffer = await blob.arrayBuffer();
      throwIfCancelled(signal);
      return new Uint8Array(buffer);
    }
  }

  if (typeof canvas.toDataURL === 'function') {
    const dataUrl = canvas.toDataURL(mimeType, quality);
    const base64 = dataUrl.split(',')[1];
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  throw new Error('Canvas export is not supported in this environment.');
}

/**
 * Sequentially renders requested PDF pages into image files.
 * Manages memory by disposing canvases and calling page.cleanup() after each rasterization.
 * Supports cancellation via AbortSignal and the active PDF.js renderTask.
 */
export async function renderPdfPageImages(
  pdfBytes: Uint8Array,
  options: PdfToImagesOptions
): Promise<ConvertedPageImage[]> {
  if (!pdfBytes || pdfBytes.byteLength === 0) {
    throw new Error('No PDF file provided for conversion.');
  }

  const {
    format,
    scale,
    jpegQuality = 0.85,
    pages,
    signal,
    onProgress,
    maxCumulativeBytes = MAX_CUMULATIVE_BYTES,
    initialCumulativeBytes = 0,
    maxZipEntries = MAX_ZIP32_ENTRY_COUNT,
  } = options;

  if (!pages || pages.length === 0) {
    throw new Error('No pages selected for conversion.');
  }

  throwIfCancelled(signal);

  if (pages.length > maxZipEntries) {
    throw new BatchLimitError(formatZipEntryLimitError(maxZipEntries));
  }

  if (initialCumulativeBytes >= maxCumulativeBytes) {
    throw new BatchLimitError(formatCumulativeMemoryError(maxCumulativeBytes));
  }

  const doc = await loadPdf(pdfBytes);
  const images: ConvertedPageImage[] = [];
  let cumulativeBytes = initialCumulativeBytes;
  let documentCleanupFailure: { error: unknown } | undefined;

  try {
    for (let i = 0; i < pages.length; i++) {
      throwIfCancelled(signal);

      const pageNumber = pages[i];
      const page = await doc.getPage(pageNumber);
      let canvas: HTMLCanvasElement | undefined;
      let pageCleanupFailure: { error: unknown } | undefined;

      try {
        throwIfCancelled(signal);
        const viewport = page.getViewport({ scale });
        const width = Math.max(1, Math.floor(viewport.width));
        const height = Math.max(1, Math.floor(viewport.height));

        if (width * height > MAX_RENDER_PIXELS) {
          throw new Error(
            `Page ${pageNumber} exceeds practical memory safety limits (${width}×${height}px). Try selecting Standard resolution.`
          );
        }

        canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Canvas 2D rendering context is not available.');
        }

        // Fill white background for clean rendering and transparency handling
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);

        const renderTask = page.render({
          canvas,
          canvasContext: ctx,
          viewport,
        });

        const abortHandler = () => {
          try {
            renderTask.cancel();
          } catch {
            // Ignore cancel errors
          }
        };

        if (signal) {
          signal.addEventListener('abort', abortHandler, { once: true });
        }

        try {
          await renderTask.promise;
        } catch (err: unknown) {
          if (
            signal?.aborted ||
            (err instanceof Error &&
              (err.name === 'RenderingCancelledException' ||
                err.name === 'AbortException' ||
                err.message.includes('cancelled')))
          ) {
            throw new Error('Conversion cancelled', { cause: err });
          }
          throw err;
        } finally {
          if (signal) {
            signal.removeEventListener('abort', abortHandler);
          }
        }

        throwIfCancelled(signal);
        const mimeType = format === 'jpeg' ? 'image/jpeg' : 'image/png';
        const ext = format === 'jpeg' ? 'jpg' : 'png';
        const imageBytes = await canvasToBytes(canvas, mimeType, jpegQuality, signal);
        throwIfCancelled(signal);

        cumulativeBytes += imageBytes.byteLength;
        if (cumulativeBytes > maxCumulativeBytes) {
          throw new BatchLimitError(formatCumulativeMemoryError(maxCumulativeBytes));
        }

        const paddedPage = String(pageNumber).padStart(3, '0');
        const fileName = `page-${paddedPage}.${ext}`;

        images.push({
          pageNumber,
          fileName,
          bytes: imageBytes,
          width,
          height,
        });
      } finally {
        try {
          try {
            if (canvas) {
              canvas.width = 0;
              canvas.height = 0;
            }
          } finally {
            page.cleanup();
          }
        } catch (cleanupError) {
          pageCleanupFailure = { error: cleanupError };
        }
      }
      if (pageCleanupFailure) throw pageCleanupFailure.error;

      // Micro-task yield to allow browser garbage collection and UI paint
      await new Promise((resolve) => setTimeout(resolve, 0));

      throwIfCancelled(signal);
      onProgress?.({
        current: i + 1,
        total: pages.length,
        pageNumber,
        percent: Math.round(((i + 1) / pages.length) * 100),
      });
    }
    throwIfCancelled(signal);
  } finally {
    try {
      await destroyPdf(doc);
    } catch (cleanupError) {
      documentCleanupFailure = { error: cleanupError };
    }
  }

  throwIfCancelled(signal);
  if (documentCleanupFailure) throw documentCleanupFailure.error;
  return images;
}

export async function renderPdfToImages(
  pdfBytes: Uint8Array,
  options: PdfToImagesOptions
): Promise<PdfToImagesResult> {
  const images = await renderPdfPageImages(pdfBytes, options);
  throwIfCancelled(options.signal);
  const { format, scale } = options;

  if (images.length === 1) {
    const single = images[0];
    return {
      outputBytes: single.bytes,
      isZip: false,
      outputExtension: format === 'jpeg' ? '.jpg' : '.png',
      pageCount: 1,
      format,
      scale,
      singleFileName: single.fileName,
      images,
    };
  }

  // Multi-page export: package into clean ZIP archive using existing pure createZip
  const zipEntries: ZipEntry[] = images.map((img) => ({
    name: img.fileName,
    bytes: img.bytes,
  }));

  const zipBytes = createZip(zipEntries);

  return {
    outputBytes: zipBytes,
    isZip: true,
    outputExtension: '.zip',
    pageCount: images.length,
    format,
    scale,
    images,
  };
}
