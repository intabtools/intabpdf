// Validation logic for drop zone file selection limits.
import {
  ANDROID_MAX_PDF_BYTES,
  ANDROID_PDF_TOO_LARGE_MESSAGE,
  isAndroidSizeLimitExceeded,
} from '../platform/nativePdf';

/**
 * Validates file selection count against the multiple flag.
 * Returns true if the selection is accepted, or false if rejected.
 */
export function validateFileSelectionCount(
  count: number,
  multiple: boolean,
  onMultipleRejected?: (count: number) => void
): boolean {
  if (!multiple && count > 1) {
    onMultipleRejected?.(count);
    return false;
  }
  return true;
}

/**
 * Validates Android PDF file sizes before reading full buffers into WebView memory.
 */
export function validateAndroidPdfSelectionSize(
  files: readonly { name: string; type: string; size: number }[],
  platformType: string,
  accept: string,
  onRejected?: (message: string) => void
): boolean {
  if (platformType !== 'android') {
    return true;
  }
  const acceptIncludesPdf = accept.toLowerCase().includes('pdf');
  for (const file of files) {
    const isPdfFile =
      acceptIncludesPdf ||
      file.type === 'application/pdf' ||
      file.name.toLowerCase().endsWith('.pdf');
    if (isPdfFile && isAndroidSizeLimitExceeded(file.size, ANDROID_MAX_PDF_BYTES)) {
      onRejected?.(ANDROID_PDF_TOO_LARGE_MESSAGE);
      return false;
    }
  }
  return true;
}
