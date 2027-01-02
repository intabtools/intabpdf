// Global type declaration for the Electron preload bridge and Android NativeIntent.
import type { OpenedFile, PdfExternalLinkResult } from './types';

declare global {
    interface Window {
        intab?: {
            platform?: string;
            openDefaultAppsSettings?(): Promise<boolean>;
            previewPrintPdf?(bytes: Uint8Array): Promise<boolean>;
            setDocumentState?(state: { workspace: 'none' } | { workspace: 'viewer'; name: string } |
                { workspace: 'editor'; name: string; dirty: boolean } | { workspace: 'combine-pages' } |
                { workspace: 'combine-pages'; name: string; dirty: boolean; result: boolean }): void;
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
            setViewerFullscreen?(active: boolean): void;
            setSystemBarTheme?(dark: boolean, headerRgb: number, navigationRgb: number): void;
            hasPendingPdf?(): boolean;
            getPendingPdf?(): string;
            clearPendingPdf?(): void;
            resolveNativePdf?(uri: string): string;
        };
    }
}

export {};
