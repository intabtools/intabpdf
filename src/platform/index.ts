// Platform adapter for picking PDFs and listening for OS file-open events across Web, Electron, and Android.
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import './electron';
import {
    ANDROID_MAX_PDF_BYTES,
    ANDROID_PDF_TOO_LARGE_MESSAGE,
    DEFAULT_PDF_OPEN_ERROR_MESSAGE,
    isAllowedResolvedCacheFileUrl,
    isAndroidSizeLimitExceeded,
    isSupportedAndroidLaunchUrl,
    NativePdf,
    NativePdfCancelledError,
    sanitizeAndroidPdfErrorMessage,
    type NativePdfResolveResponse,
} from './nativePdf';
import type { OpenedFile, PdfExternalLinkResult, PlatformAdapter, PlatformType, SaveFileResult } from './types';

function pickPdfFromInput(onStart?: (fileName: string) => void): Promise<OpenedFile | null> {
    return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'application/pdf,.pdf';
        input.style.display = 'none';
        if (typeof document !== 'undefined' && document.body) {
            document.body.appendChild(input);
        }

        let settled = false;
        const finish = (result: OpenedFile | null) => {
            if (settled) return;
            settled = true;
            if (input.parentNode) {
                input.parentNode.removeChild(input);
            }
            resolve(result);
        };

        input.onchange = async () => {
            const file = input.files?.[0];
            if (!file) {
                finish(null);
                return;
            }
            if (getPlatformType() === 'android' && isAndroidSizeLimitExceeded(file.size)) {
                onStart?.(file.name);
                await new Promise((r) => setTimeout(r, 0));
                dispatchFileError(ANDROID_PDF_TOO_LARGE_MESSAGE);
                finish(null);
                return;
            }
            onStart?.(file.name);
            await new Promise((r) => setTimeout(r, 0));
            try {
                const buffer = await file.arrayBuffer();
                finish({ name: file.name, bytes: new Uint8Array(buffer) });
            } catch {
                console.error('Failed to read file.');
                dispatchFileError('Could not read that file. Please try selecting it again.');
                finish(null);
            }
        };

        input.oncancel = () => finish(null);
        input.click();
    });
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
    const CHUNK_SIZE = 0x8000;
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
        chunks.push(
            String.fromCharCode.apply(
                null,
                bytes.subarray(i, i + CHUNK_SIZE) as unknown as number[]
            )
        );
    }
    return btoa(chunks.join(''));
}

function base64ToUint8Array(base64: string): Uint8Array {
    const clean = base64.includes(',') ? base64.split(',')[1] : base64;
    const binary = atob(clean);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

function extractFilename(uri: string): string {
    try {
        const decoded = decodeURIComponent(uri);
        const segments = decoded.split(/[/\\]/);
        const last = segments[segments.length - 1];
        if (last && last.toLowerCase().endsWith('.pdf')) {
            return last;
        }
    } catch {
        // Fall through
    }
    return 'document.pdf';
}

async function consumeResolvedNativePdfPayload(
    info: NativePdfResolveResponse | null | undefined,
    originalUri: string,
): Promise<OpenedFile> {
    if (!info || typeof info !== 'object') {
        throw new Error(DEFAULT_PDF_OPEN_ERROR_MESSAGE);
    }
    if (info.cancelled || info.code === 'CANCELLED') {
        throw new NativePdfCancelledError();
    }
    if (info.success === true && isAllowedResolvedCacheFileUrl(info.fileUrl)) {
        const converted = Capacitor.convertFileSrc(info.fileUrl);
        const resp = await fetch(converted);
        if (!resp.ok) {
            throw new Error(DEFAULT_PDF_OPEN_ERROR_MESSAGE);
        }
        const declaredLen = resp.headers?.get?.('content-length');
        if (declaredLen !== null && declaredLen !== undefined) {
            const parsedLen = Number(declaredLen);
            if (isAndroidSizeLimitExceeded(parsedLen)) {
                throw new Error(ANDROID_PDF_TOO_LARGE_MESSAGE);
            }
        }
        const buf = await resp.arrayBuffer();
        if (buf.byteLength > ANDROID_MAX_PDF_BYTES) {
            throw new Error(ANDROID_PDF_TOO_LARGE_MESSAGE);
        }
        if (buf.byteLength === 0) {
            throw new Error(sanitizeAndroidPdfErrorMessage('INVALID_PDF'));
        }
        return {
            name: info.name || extractFilename(originalUri),
            bytes: new Uint8Array(buf),
        };
    }
    throw new Error(sanitizeAndroidPdfErrorMessage(info.code, info.error));
}

async function resolveViaNativeBridge(uri: string): Promise<NativePdfResolveResponse> {
    const isAndroidNative =
        typeof window !== 'undefined' &&
        Capacitor.isNativePlatform() &&
        Capacitor.getPlatform() === 'android';
    const hasSyncBridge =
        typeof window !== 'undefined' &&
        typeof window.NativeIntent?.resolveNativePdf === 'function';

    if (isAndroidNative) {
        try {
            return await NativePdf.resolvePdf({ uri });
        } catch (pluginErr: unknown) {
            const errObj = pluginErr as { code?: string; message?: string } | null;
            const isUnimplemented =
                errObj?.code === 'UNIMPLEMENTED' ||
                (typeof errObj?.message === 'string' &&
                    errObj.message.toLowerCase().includes('not implemented'));
            if (!isUnimplemented || !hasSyncBridge) {
                throw pluginErr;
            }
        }
    }

    if (hasSyncBridge) {
        const raw = window.NativeIntent!.resolveNativePdf!(uri);
        if (!raw || typeof raw !== 'string') {
            throw new Error(DEFAULT_PDF_OPEN_ERROR_MESSAGE);
        }
        return JSON.parse(raw) as NativePdfResolveResponse;
    }

    throw new Error(DEFAULT_PDF_OPEN_ERROR_MESSAGE);
}

async function readNativeUri(uri: string): Promise<OpenedFile | null> {
    const isAndroidNative =
        typeof window !== 'undefined' &&
        Capacitor.isNativePlatform() &&
        Capacitor.getPlatform() === 'android';
    const hasSyncBridge =
        typeof window !== 'undefined' &&
        typeof window.NativeIntent?.resolveNativePdf === 'function';

    // 1. Android native resolver must fail closed whenever running on Android or via NativeIntent bridge.
    if (isAndroidNative || hasSyncBridge) {
        try {
            const payload = await resolveViaNativeBridge(uri);
            return await consumeResolvedNativePdfPayload(payload, uri);
        } catch (nativeErr: unknown) {
            if (nativeErr instanceof NativePdfCancelledError) {
                throw nativeErr;
            }
            console.error('Native Android PDF resolution failed.');
            const rawMsg = nativeErr instanceof Error ? nativeErr.message : undefined;
            throw new Error(sanitizeAndroidPdfErrorMessage(undefined, rawMsg), { cause: nativeErr });
        }
    }

    // 2. Direct fetch fallback via Capacitor convertFileSrc (non-Android Capacitor platforms only)
    try {
        const converted = Capacitor.convertFileSrc(uri);
        const resp = await fetch(converted);
        if (resp.ok) {
            const buf = await resp.arrayBuffer();
            return {
                name: extractFilename(uri),
                bytes: new Uint8Array(buf),
            };
        }
    } catch {
        console.warn('Direct fetch fallback failed.');
    }

    // 3. Fallback to Filesystem.readFile (non-Android Capacitor platforms only)
    try {
        const { Filesystem } = await import('@capacitor/filesystem');
        const result = await Filesystem.readFile({ path: uri });
        let bytes: Uint8Array;
        if (typeof result.data === 'string') {
            bytes = base64ToUint8Array(result.data);
        } else if (result.data instanceof Blob) {
            const buf = await result.data.arrayBuffer();
            bytes = new Uint8Array(buf);
        } else {
            return null;
        }
        return {
            name: extractFilename(uri),
            bytes,
        };
    } catch {
        console.error('Filesystem.readFile fallback failed.');
    }

    return null;
}

// Manage listeners across platforms (Electron and Capacitor)
const fileListeners = new Set<(file: OpenedFile) => void>();
const fileStartListeners = new Set<(fileName: string) => void>();
const fileErrorListeners = new Set<(error: string) => void>();
const fileCancelListeners = new Set<() => void>();
const bufferedFiles: OpenedFile[] = [];
const bufferedStarts: string[] = [];
const bufferedErrors: string[] = [];
let hasBufferedCancel = false;

let electronOpenUnsub: (() => void) | null = null;
let electronStartUnsub: (() => void) | null = null;
let electronErrorUnsub: (() => void) | null = null;

function ensureElectronBridge() {
    if (typeof window === 'undefined' || !window.intab) return;

    if (!electronStartUnsub && window.intab.onOpenPdfStart) {
        electronStartUnsub = window.intab.onOpenPdfStart(({ name }) => {
            dispatchFileStart(name);
        });
    }

    if (!electronErrorUnsub && window.intab.onOpenPdfError) {
        electronErrorUnsub = window.intab.onOpenPdfError(({ error }) => {
            dispatchFileError(error);
        });
    }

    if (!electronOpenUnsub && window.intab.onOpenPdf) {
        electronOpenUnsub = window.intab.onOpenPdf((file) => {
            const bytes =
                file.bytes instanceof Uint8Array
                    ? file.bytes
                    : new Uint8Array(file.bytes);
            dispatchFile({ name: file.name, bytes });
        });
    }
}

function dispatchFileStart(fileName: string) {
    if (fileStartListeners.size === 0) {
        bufferedStarts.push(fileName);
        return;
    }
    for (const listener of fileStartListeners) {
        try {
            listener(fileName);
        } catch {
            console.error('File start listener threw error.');
        }
    }
}

function dispatchFileError(error: string) {
    if (fileErrorListeners.size === 0) {
        bufferedErrors.push(error);
        return;
    }
    for (const listener of fileErrorListeners) {
        try {
            listener(error);
        } catch {
            console.error('File error listener threw error.');
        }
    }
}

function dispatchFileCancel() {
    if (fileCancelListeners.size === 0) {
        hasBufferedCancel = true;
        return;
    }
    for (const listener of fileCancelListeners) {
        try {
            listener();
        } catch {
            console.error('File cancel listener threw error.');
        }
    }
}

export function notifyFileOpenError(message: string): void {
    dispatchFileError(sanitizeAndroidPdfErrorMessage(undefined, message));
}

let lastDispatchedName: string | null = null;
let lastDispatchedTime = 0;

// A declined OS open may be retried immediately. Leave the launch queue alone.
export function allowOpenRetry(file: OpenedFile) {
    if (lastDispatchedName === file.name) lastDispatchedName = null;
}

function dispatchFile(file: OpenedFile) {
    const now = Date.now();
    // Guard against identical file event dispatched within 500ms
    if (lastDispatchedName === file.name && (now - lastDispatchedTime) < 500) {
        return;
    }
    lastDispatchedName = file.name;
    lastDispatchedTime = now;

    if (fileListeners.size === 0) {
        bufferedFiles.push(file);
        return;
    }
    for (const listener of fileListeners) {
        try {
            listener(file);
        } catch {
            console.error('File listener threw error.');
        }
    }
}

let activeLaunchUri: string | null = null;
let lastConsumedUri: string | null = null;
let lastConsumedTime = 0;

export async function handleLaunchUri(uri: string): Promise<void> {
    if (!uri) return;

    const now = Date.now();
    // Prevent duplicate handling if already running or consumed within the last 3 seconds
    if (activeLaunchUri === uri || (lastConsumedUri === uri && (now - lastConsumedTime) < 3000)) {
        return;
    }

    activeLaunchUri = uri;
    dispatchFileStart(extractFilename(uri));

    try {
        const file = await readNativeUri(uri);
        if (file) {
            lastConsumedUri = uri;
            lastConsumedTime = Date.now();
            dispatchFile(file);
        } else {
            lastConsumedUri = uri;
            lastConsumedTime = Date.now();
            dispatchFileError(DEFAULT_PDF_OPEN_ERROR_MESSAGE);
        }
    } catch (err: unknown) {
        if (err instanceof NativePdfCancelledError) {
            dispatchFileCancel();
        } else {
            lastConsumedUri = uri;
            lastConsumedTime = Date.now();
            console.error('Failed to read launch PDF.');
            const rawMsg = err instanceof Error ? err.message : undefined;
            dispatchFileError(sanitizeAndroidPdfErrorMessage(undefined, rawMsg));
        }
    } finally {
        activeLaunchUri = null;
    }
}

// Initialize native Capacitor handlers if on a native platform
if (typeof window !== 'undefined' && Capacitor.isNativePlatform()) {
    // Cold start: check NativeIntent bridge first synchronously
    if (window.NativeIntent?.getPendingPdf) {
        const pending = window.NativeIntent.getPendingPdf();
        if (pending) {
            void handleLaunchUri(pending);
        }
    }

    // Warm start: intent arrives while app is already open/in background (also handles retained cold-start event)
    App.addListener('appUrlOpen', async (data) => {
        if (isSupportedAndroidLaunchUrl(data.url)) {
            await handleLaunchUri(data.url);
        }
    }).catch(() => {
        console.warn('Failed to attach appUrlOpen listener.');
    });

    // Cold start: App.getLaunchUrl fallback
    App.getLaunchUrl().then(async (launchUrl) => {
        if (isSupportedAndroidLaunchUrl(launchUrl?.url)) {
            await handleLaunchUri(launchUrl.url);
        }
    }).catch(() => {
        console.warn('Failed to retrieve cold-start launch URL.');
    });
}

let pendingLaunchFileConsumed = false;

export const platform: PlatformAdapter = {
    hasPendingFile() {
        if (pendingLaunchFileConsumed) return false;
        if (typeof window !== 'undefined') {
            if (window.intab?.hasPendingPdf) {
                const has = Boolean(window.intab.hasPendingPdf());
                if (has) {
                    pendingLaunchFileConsumed = true;
                    return true;
                }
            }
            if (window.NativeIntent?.hasPendingPdf) {
                const has = Boolean(window.NativeIntent.hasPendingPdf());
                if (has) {
                    pendingLaunchFileConsumed = true;
                    return true;
                }
            }
        }
        return false;
    },

    clearPendingFile() {
        pendingLaunchFileConsumed = false;
        lastConsumedUri = null;
        lastConsumedTime = 0;
        lastDispatchedName = null;
        lastDispatchedTime = 0;
        bufferedFiles.length = 0;
        bufferedStarts.length = 0;
        bufferedErrors.length = 0;
        hasBufferedCancel = false;
        if (typeof window !== 'undefined') {
            void NativePdf.cancelResolve?.().catch(() => undefined);
            window.NativeIntent?.clearPendingPdf?.();
            window.intab?.clearPendingPdf?.();
        }
    },

    pickPdfFile: pickPdfFromInput,

    onFileOpenStart(handler) {
        ensureElectronBridge();
        fileStartListeners.add(handler);
        while (bufferedStarts.length > 0) {
            const next = bufferedStarts.shift()!;
            handler(next);
        }
        return () => {
            fileStartListeners.delete(handler);
            if (fileStartListeners.size === 0 && electronStartUnsub) {
                electronStartUnsub();
                electronStartUnsub = null;
            }
        };
    },

    onFileOpenError(handler) {
        ensureElectronBridge();
        fileErrorListeners.add(handler);
        while (bufferedErrors.length > 0) {
            const next = bufferedErrors.shift()!;
            handler(next);
        }
        return () => {
            fileErrorListeners.delete(handler);
            if (fileErrorListeners.size === 0 && electronErrorUnsub) {
                electronErrorUnsub();
                electronErrorUnsub = null;
            }
        };
    },

    onFileOpenCancel(handler) {
        fileCancelListeners.add(handler);
        if (hasBufferedCancel) {
            hasBufferedCancel = false;
            handler();
        }
        return () => {
            fileCancelListeners.delete(handler);
        };
    },

    onFileOpened(handler) {
        ensureElectronBridge();
        fileListeners.add(handler);

        // Deliver buffered files
        while (bufferedFiles.length > 0) {
            const next = bufferedFiles.shift()!;
            handler(next);
        }

        return () => {
            fileListeners.delete(handler);
            if (fileListeners.size === 0 && electronOpenUnsub) {
                electronOpenUnsub();
                electronOpenUnsub = null;
            }
        };
    },

    async saveFile(bytes: Uint8Array, fileName: string, mimeType?: string): Promise<SaveFileResult | void> {
        const isZip = fileName.toLowerCase().endsWith('.zip');
        const type = mimeType || (isZip ? 'application/zip' : 'application/pdf');

        // 1. Native Capacitor Android runtime
        if (typeof window !== 'undefined' && Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
            try {
                const { saveFileAndroid } = await import('./androidSave');
                return await saveFileAndroid(bytes, fileName, type);
            } catch (nativeErr) {
                console.warn('Native Capacitor Android save failed.');
                throw nativeErr;
            }
        }

        // 2. Web and Electron fallback: HTML5 download anchor
        if (typeof document !== 'undefined') {
            const blob = new Blob([bytes as BlobPart], { type });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = fileName;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        return { saved: true, fileName };
    },
};

export type { OpenedFile, PdfExternalLinkResult, PlatformType, SaveFileResult } from './types';
export { openPdfInNewTab, revokeAllTrackedBlobUrls, getTrackedBlobUrlCount } from './webPdf';

function hasControlChars(value: string): boolean {
    for (let i = 0; i < value.length; i += 1) {
        const code = value.charCodeAt(i);
        if (code <= 0x1f || code === 0x7f) {
            return true;
        }
    }
    return false;
}

export function openExternalUrl(url: string): void {
    if (!url || typeof url !== 'string') return;
    const trimmed = url.trim();
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            console.warn('Blocked opening non-HTTP(S) external URL.');
            return;
        }
    } catch {
        console.warn('Blocked opening invalid external URL.');
        return;
    }

    if (typeof window !== 'undefined' && window.intab?.openExternalUrl) {
        window.intab.openExternalUrl(trimmed);
        return;
    }
    if (typeof window !== 'undefined') {
        window.open(trimmed, '_blank', 'noopener,noreferrer');
    }
}

export async function openPdfExternalUrl(url: string): Promise<PdfExternalLinkResult> {
    if (!url || typeof url !== 'string') {
        return { status: 'blocked', reason: 'Blocked invalid or empty PDF link.' };
    }
    const trimmed = url.trim();
    if (!trimmed || hasControlChars(trimmed)) {
        return { status: 'blocked', reason: 'Blocked unsafe or malformed PDF link.' };
    }

    let parsed: URL;
    try {
        parsed = new URL(trimmed);
    } catch {
        console.warn('Blocked opening invalid external URL.');
        return { status: 'blocked', reason: 'Blocked malformed PDF link.' };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        console.warn('Blocked opening non-HTTP(S) external URL.');
        const scheme = parsed.protocol.replace(/:$/, '');
        return {
            status: 'blocked',
            reason: `Blocked unsupported link scheme (${scheme}:). Only HTTP and HTTPS links can be opened.`,
        };
    }

    if (!parsed.hostname || parsed.username || parsed.password) {
        console.warn('Blocked opening PDF link with missing host or embedded credentials.');
        return {
            status: 'blocked',
            reason: 'Blocked unsafe PDF link with invalid host or embedded credentials.',
        };
    }

    if (typeof window !== 'undefined' && window.intab) {
        if (typeof window.intab.openPdfExternalUrl === 'function') {
            try {
                return await window.intab.openPdfExternalUrl(parsed.href);
            } catch {
                console.warn('Desktop PDF external link handler failed.');
                return {
                    status: 'failed',
                    reason: 'Could not open the link in your system browser.',
                };
            }
        }
        return {
            status: 'failed',
            reason: 'External PDF link opening is unavailable in this desktop build.',
        };
    }

    if (typeof window !== 'undefined') {
        window.open(trimmed, '_blank', 'noopener,noreferrer');
        return { status: 'opened' };
    }

    return { status: 'failed', reason: 'Browser window is unavailable.' };
}

export function getPlatformType(): PlatformType {
    if (typeof window === 'undefined') return 'web';
    // 1. Allow URL query parameter override for automated platform testing (?platform=android|electron|web)
    try {
        const params = new URLSearchParams(window.location.search);
        const p = params.get('platform');
        if (p === 'android' || p === 'electron' || p === 'web') {
            return p;
        }
    } catch {
        // Ignore
    }
    // 2. Native Capacitor Android/iOS runtime
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
        return 'android';
    }
    // 3. Electron desktop runtime
    if (
        window.intab !== undefined ||
        (typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron')) ||
        import.meta.env.MODE === 'desktop'
    ) {
        return 'electron';
    }
    // 4. Default web runtime
    return 'web';
}
