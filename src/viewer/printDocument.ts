import { Capacitor } from '@capacitor/core';
import { PermissionFlag } from 'pdfjs-dist';
import { getPlatformType, openPdfInNewTab, type OpenedFile } from '../platform';
import type { PdfDocument } from './renderPage';

// Check the source PDF's printing permissions before exporting or opening a print dialog.
export async function checkPrintPermissions(doc: PdfDocument): Promise<string | null> {
  let permissions;
  try {
    permissions = await doc.getPermissions();
  } catch {
    return 'Cannot verify printing permissions for this PDF.';
  }
  if (permissions !== null) {
    const flags = Array.isArray(permissions) ? new Set<number>(permissions) : permissions;
    if (!(flags instanceof Set) || !flags.has(PermissionFlag.PRINT)) {
      return 'Printing is restricted by this PDF.';
    }
    if (!flags.has(PermissionFlag.PRINT_HIGH_QUALITY)) {
      return 'This PDF only allows low-resolution printing, which is unavailable here.';
    }
  }
  return null;
}

// Always pass through the saved PDF. Reading rotation and zoom never rewrite
// content, scale it to screen resolution or expose the surrounding workspace.
export async function printDocument(
  doc: PdfDocument,
  file: OpenedFile,
  signal: AbortSignal,
  note = 'Viewer rotation is temporary.',
) {
  const permissionError = await checkPrintPermissions(doc);
  if (permissionError) return permissionError;
  if (signal.aborted || document.querySelector('[aria-modal="true"]')) return;
  const suffix = note ? ` ${note}` : '';
  if (window.intab?.previewPrintPdf) {
    return await window.intab.previewPrintPdf(file.bytes)
      ? `Use Print in the PDF preview.${suffix}`
      : 'Could not open another print preview. Close any existing preview and try again.';
  }
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    let permissions;
    try {
      permissions = await doc.getPermissions();
    } catch {
      return 'Cannot verify printing permissions for this PDF.';
    }
    if (permissions !== null) return 'Android printing needs an unencrypted PDF.';
    const { getDocumentSavePlugin, streamBytesToNativeStage } = await import('../platform/androidSave');
    const plugin = getDocumentSavePlugin();
    if (!plugin.printStagedPdf) return 'Printing is unavailable on this device.';
    const transferId = await streamBytesToNativeStage(file.bytes, plugin, {
      purpose: 'share', fileName: 'document.pdf', signal,
    });
    try {
      if (signal.aborted || document.querySelector('[aria-modal="true"]')) return;
      await plugin.printStagedPdf!({ transferId, pageCount: doc.numPages });
    } finally {
      await plugin.abortStagedTransfer?.({ transferId }).catch(() => undefined);
    }
    return;
  }
  if (getPlatformType() !== 'web') return 'Printing is unavailable on this device.';
  return openPdfInNewTab(file.bytes, file.name)
    ? `Use Print in the browser PDF tab.${suffix}`
    : 'Allow a new PDF tab to print this document.';
}
