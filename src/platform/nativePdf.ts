// Android native PDF opening policy, safe error sanitization, and async Capacitor bridge wrapper.
import { registerPlugin } from '@capacitor/core';

/**
 * Android PDF opening size limit (100 MiB).
 * Must match NativePdfPolicy.MAX_ANDROID_PDF_BYTES in native Android code.
 */
export const ANDROID_MAX_PDF_BYTES = 100 * 1024 * 1024;

export const ANDROID_PDF_TOO_LARGE_MESSAGE =
  'This PDF exceeds the maximum Android file size limit (100 MB).';

export const DEFAULT_PDF_OPEN_ERROR_MESSAGE =
  'Could not open this PDF. Check whether the file is damaged, unsupported, or accessible.';

const SAFE_ERROR_MESSAGES_BY_CODE: Record<string, string> = {
  EMPTY_URI: 'No PDF location was provided.',
  UNSUPPORTED_URI:
    'Could not open this PDF because its file source is unsupported or not permitted.',
  UNAUTHORIZED_URI:
    'Could not open this PDF because the open request was not authorized or has expired.',
  PERMISSION_DENIED: 'Permission denied while trying to access this PDF.',
  TOO_LARGE: ANDROID_PDF_TOO_LARGE_MESSAGE,
  INVALID_PDF: 'Could not open this file because it is not a valid PDF document.',
  CANCELLED: 'Opening this PDF was cancelled.',
  READ_FAILED: DEFAULT_PDF_OPEN_ERROR_MESSAGE,
};

export interface NativePdfResolveResponse {
  success?: boolean;
  name?: string;
  fileUrl?: string;
  code?: string;
  error?: string;
  cancelled?: boolean;
}

export interface NativePdfPlugin {
  resolvePdf(options: { uri: string }): Promise<NativePdfResolveResponse>;
  cancelResolve?(): Promise<{ cancelled: boolean }>;
}

export const NativePdf = registerPlugin<NativePdfPlugin>('NativePdf');

export class NativePdfCancelledError extends Error {
  constructor() {
    super(SAFE_ERROR_MESSAGES_BY_CODE.CANCELLED);
    this.name = 'NativePdfCancelledError';
  }
}

export function isAndroidSizeLimitExceeded(
  sizeBytes: number | undefined | null,
  limitBytes: number = ANDROID_MAX_PDF_BYTES,
): boolean {
  return typeof sizeBytes === 'number' && Number.isFinite(sizeBytes) && sizeBytes > limitBytes;
}

export function sanitizeAndroidPdfErrorMessage(
  code?: string,
  rawError?: string,
): string {
  if (code && SAFE_ERROR_MESSAGES_BY_CODE[code]) {
    return SAFE_ERROR_MESSAGES_BY_CODE[code];
  }
  if (!rawError || typeof rawError !== 'string') {
    return DEFAULT_PDF_OPEN_ERROR_MESSAGE;
  }
  const trimmed = rawError.trim();
  if (!trimmed || trimmed.length > 200) {
    return DEFAULT_PDF_OPEN_ERROR_MESSAGE;
  }
  const lower = trimmed.toLowerCase();
  const unsafeFragments = [
    'content://',
    'file://',
    'android.resource://',
    'http://',
    'https://',
    '/data/',
    '/storage/',
    'exception',
    'java.',
    'kotlin.',
    'stacktrace',
    '\n',
    '\r',
    '\\',
  ];
  if (unsafeFragments.some((fragment) => lower.includes(fragment))) {
    return DEFAULT_PDF_OPEN_ERROR_MESSAGE;
  }
  return trimmed;
}

export function isAllowedResolvedCacheFileUrl(fileUrl: unknown): fileUrl is string {
  if (typeof fileUrl !== 'string') {
    return false;
  }
  const trimmed = fileUrl.trim();
  if (!trimmed || trimmed.length > 4096) {
    return false;
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return false;
    }
  }
  const lower = trimmed.toLowerCase();
  if (!lower.startsWith('file://') || !lower.endsWith('.pdf')) {
    return false;
  }
  if (trimmed.includes('..') || trimmed.includes('\\')) {
    return false;
  }
  return true;
}

export function isSupportedAndroidLaunchUrl(url: unknown): url is string {
  if (typeof url !== 'string') {
    return false;
  }
  const trimmed = url.trim();
  if (!trimmed) {
    return false;
  }
  const lower = trimmed.toLowerCase();
  return (
    lower.endsWith('.pdf') ||
    lower.startsWith('content://') ||
    lower.startsWith('file://')
  );
}
