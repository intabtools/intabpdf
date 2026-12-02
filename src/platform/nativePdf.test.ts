import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pluginMocks = vi.hoisted(() => ({
  resolvePdf: vi.fn(),
  cancelResolve: vi.fn().mockResolvedValue({ cancelled: true }),
}));

const fsMocks = vi.hoisted(() => ({
  readFile: vi.fn(),
}));

const appMocks = vi.hoisted(() => ({
  addListener: vi.fn().mockResolvedValue({ remove: vi.fn() }),
  getLaunchUrl: vi.fn().mockResolvedValue(null),
}));

let mockPlatform: 'android' | 'ios' | 'web' = 'android';
let mockIsNative = true;
const convertFileSrcSpy = vi.fn((url: string) => url);

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => mockIsNative,
    getPlatform: () => mockPlatform,
    convertFileSrc: (url: string) => convertFileSrcSpy(url),
  },
  registerPlugin: () => pluginMocks,
}));

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    readFile: fsMocks.readFile,
  },
}));

vi.mock('@capacitor/app', () => ({
  App: appMocks,
}));

import { handleLaunchUri, platform } from './index';
import { ANDROID_MAX_PDF_BYTES, ANDROID_PDF_TOO_LARGE_MESSAGE } from './nativePdf';

describe('NativePdf Android async plugin and fail-closed routing', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    mockPlatform = 'android';
    mockIsNative = true;
    const win = globalThis as unknown as { window?: Record<string, unknown> };
    if (!win.window) {
      win.window = {};
    }
    delete win.window.NativeIntent;
    platform.clearPendingFile?.();
  });

  afterEach(() => {
    platform.clearPendingFile?.();
    globalThis.fetch = originalFetch;
  });

  it('resolves PDF asynchronously via Capacitor NativePdf plugin without blocking', async () => {
    const opened: Array<{ name: string; bytes: Uint8Array }> = [];
    const errors: string[] = [];
    let cancelled = 0;

    const unsubOpen = platform.onFileOpened((f) => opened.push(f));
    const unsubErr = platform.onFileOpenError?.((e) => errors.push(e));
    const unsubCancel = platform.onFileOpenCancel?.(() => {
      cancelled += 1;
    });

    pluginMocks.resolvePdf.mockResolvedValueOnce({
      success: true,
      name: 'async-launch.pdf',
      fileUrl: 'file:///data/user/0/org.intabtools.intabpdf/cache/external_launch.pdf',
    });

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-length': '8' }),
      arrayBuffer: async () =>
        new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]).buffer,
    } as Response);

    await handleLaunchUri('content://com.android.externalstorage.documents/document/doc.pdf');

    expect(pluginMocks.resolvePdf).toHaveBeenCalledWith({
      uri: 'content://com.android.externalstorage.documents/document/doc.pdf',
    });
    expect(opened).toHaveLength(1);
    expect(opened[0].name).toBe('async-launch.pdf');
    expect(errors).toEqual([]);
    expect(cancelled).toBe(0);

    unsubOpen();
    unsubErr?.();
    unsubCancel?.();
  });

  it('fails closed on Android when NativePdf rejects or returns unsafe/malformed fileUrl', async () => {
    const errors: string[] = [];
    const unsubErr = platform.onFileOpenError?.((e) => errors.push(e));
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    pluginMocks.resolvePdf.mockResolvedValueOnce({
      success: false,
      code: 'UNSUPPORTED_URI',
      error: 'Could not open this PDF because its file source is unsupported or not permitted.',
    });
    await handleLaunchUri('file:///data/user/0/org.intabtools.intabpdf/files/secret.pdf');

    pluginMocks.resolvePdf.mockResolvedValueOnce({
      success: true,
      name: 'missing-url.pdf',
    });
    await handleLaunchUri('content://com.android.providers/missing');

    pluginMocks.resolvePdf.mockResolvedValueOnce({
      success: true,
      name: 'traversal.pdf',
      fileUrl: 'file:///data/user/0/org.intabtools.intabpdf/cache/../files/secret.pdf',
    });
    await handleLaunchUri('content://com.android.providers/traversal');

    pluginMocks.resolvePdf.mockResolvedValueOnce({
      success: true,
      name: 'http-scheme.pdf',
      fileUrl: 'https://evil.example/a.pdf',
    });
    await handleLaunchUri('content://com.android.providers/http');

    expect(convertFileSrcSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(fsMocks.readFile).not.toHaveBeenCalled();
    expect(errors).toHaveLength(4);

    unsubErr?.();
  });

  it('rejects oversized cached response headers over 100 MiB on Android before loading full arrayBuffer', async () => {
    expect(ANDROID_MAX_PDF_BYTES).toBe(100 * 1024 * 1024);
    expect(ANDROID_PDF_TOO_LARGE_MESSAGE).toContain('100 MB');

    const errors: string[] = [];
    const unsubErr = platform.onFileOpenError?.((e) => errors.push(e));
    const arrayBufferSpy = vi.fn();

    pluginMocks.resolvePdf.mockResolvedValueOnce({
      success: true,
      name: 'giant.pdf',
      fileUrl: 'file:///data/user/0/org.intabtools.intabpdf/cache/external_launch.pdf',
    });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-length': String(ANDROID_MAX_PDF_BYTES + 1) }),
      arrayBuffer: arrayBufferSpy,
    } as unknown as Response);

    await handleLaunchUri('content://com.android.providers/giant');

    expect(arrayBufferSpy).not.toHaveBeenCalled();
    expect(errors).toEqual([ANDROID_PDF_TOO_LARGE_MESSAGE]);

    unsubErr?.();
  });

  it('routes cancellation to onFileOpenCancel without triggering onFileOpenError', async () => {
    const errors: string[] = [];
    let cancelled = 0;

    const unsubErr = platform.onFileOpenError?.((e) => errors.push(e));
    const unsubCancel = platform.onFileOpenCancel?.(() => {
      cancelled += 1;
    });

    pluginMocks.resolvePdf.mockResolvedValueOnce({
      success: false,
      code: 'CANCELLED',
      cancelled: true,
      error: 'Opening this PDF was cancelled.',
    });

    await handleLaunchUri('content://com.android.providers/cancelled');

    expect(cancelled).toBe(1);
    expect(errors).toEqual([]);

    unsubErr?.();
    unsubCancel?.();
  });

  it('preserves Filesystem.readFile fallback on non-Android platforms when native resolver is absent', async () => {
    mockPlatform = 'ios';
    const opened: string[] = [];
    const unsubOpen = platform.onFileOpened((f) => opened.push(f.name));

    globalThis.fetch = vi.fn().mockRejectedValue(new Error('not reachable via http'));
    fsMocks.readFile.mockResolvedValueOnce({
      data: btoa('%PDF-1.7\n'),
    });

    await handleLaunchUri('file:///tmp/ios-doc.pdf');

    expect(pluginMocks.resolvePdf).not.toHaveBeenCalled();
    expect(fsMocks.readFile).toHaveBeenCalledTimes(1);
    expect(opened).toEqual(['ios-doc.pdf']);

    unsubOpen();
  });
});
