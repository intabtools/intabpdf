// Safe SAF-based file saving, recovery export, and conflict protection for Android.
import { registerPlugin } from '@capacitor/core';
import { getConflictPromptHandler, type ConflictPromptOptions } from './conflictDialog';
import { uint8ArrayToBase64 } from './index';
import {
  notifyDestinationReprompt,
  notifyRecoveryRequired,
  notifySaveCleanupWarning,
} from './recoveryEvents';
import type {
  RecoveryBackupSummary,
  SaveCleanupWarning,
  SaveFileResult,
} from './types';

export interface PrepareSaveDestinationResult {
  ready: boolean;
  cancelled?: boolean;
  reprompt?: boolean;
  reason?: string;
  folderUri?: string;
  displayPath?: string;
  existingNames?: string[];
}

export interface WriteToDestinationOptions {
  fileName: string;
  mimeType: string;
  base64Data: string;
  replaceExisting: boolean;
}

export type WriteToDestinationResult =
  | {
      status: 'saved';
      fileName: string;
      displayPath?: string;
      documentUri?: string;
      bytesWritten?: number;
      replaced?: boolean;
      warning?: string;
      cleanupWarning?: SaveCleanupWarning;
    }
  | { status: 'needs_folder_selection'; reason?: string }
  | { status: 'conflict'; existingFileName: string; suggestedFileName: string }
  | { status: 'replace_unsupported'; existingFileName: string; suggestedFileName: string; reason: string }
  | {
      status: 'recovery_failed';
      recoveryId: string;
      originalFileName: string;
      attemptedDestination: string;
      explanation: string;
      failureKind: string;
      backupAvailable: boolean;
      safBackupAvailable?: boolean;
      recoverySource?: 'local' | 'saf' | 'unavailable';
      createdAtMillis: number;
      sizeBytes: number;
      safBackupDocumentName?: string;
    }
  | {
      status: 'failed';
      code: string;
      errorMessage: string;
      originalIntact: boolean;
      cleanupWarning?: SaveCleanupWarning;
    };

export type ExportRecoveryBackupResult =
  | {
      status: 'exported';
      recoveryId: string;
      exportedFileName: string;
      exportedUri: string;
      bytesWritten: number;
      backupPreserved: boolean;
      awaitingDeleteConfirmation: boolean;
    }
  | {
      status: 'cancelled';
      recoveryId: string;
      backupPreserved: boolean;
    }
  | {
      status: 'export_failed';
      recoveryId: string;
      code?: string;
      errorMessage: string;
      backupPreserved: boolean;
    };

export type DeleteRecoveryBackupResult =
  | { status: 'deleted'; recoveryId: string }
  | {
      status: 'delete_failed';
      recoveryId: string;
      code?: string;
      errorMessage: string;
      backupPreserved: boolean;
    };

export type CleanupLeftoverSafResult =
  | { status: 'removed'; leftoverFileName: string }
  | { status: 'failed'; code?: string; errorMessage: string };

export interface DocumentSavePlugin {
  prepareSaveDestination(): Promise<PrepareSaveDestinationResult>;
  writeToDestination(options: WriteToDestinationOptions): Promise<WriteToDestinationResult>;
  beginStagedTransfer?(options: {
    expectedTotalBytes: number;
    purpose?: 'save' | 'share';
    fileName?: string;
  }): Promise<{ transferId: string; chunkSizeBytes?: number }>;
  appendStagedChunk?(options: {
    transferId: string;
    chunkIndex: number;
    offset: number;
    base64Data: string;
  }): Promise<{ transferId: string; bytesReceived: number; nextChunkIndex: number }>;
  commitStagedSave?(options: {
    transferId: string;
    fileName: string;
    mimeType: string;
    replaceExisting: boolean;
  }): Promise<WriteToDestinationResult>;
  printStagedPdf?(options: { transferId: string; pageCount: number }): Promise<void>;
  finalizeStagedShare?(options: {
    transferId: string;
  }): Promise<{ fileUrl: string }>;
  abortStagedTransfer?(options: {
    transferId: string;
  }): Promise<{ aborted: boolean }>;
  listRecoveryBackups(): Promise<{ backups: RecoveryBackupSummary[] }>;
  exportRecoveryBackup(options: { recoveryId: string }): Promise<ExportRecoveryBackupResult>;
  confirmDeleteRecoveryBackup(options: { recoveryId: string }): Promise<DeleteRecoveryBackupResult>;
  cleanupLeftoverSafFile(options: {
    leftoverDocumentUri: string;
    verifiedTargetUri?: string;
    expectedSizeBytes?: number;
  }): Promise<CleanupLeftoverSafResult>;
}

export const DEFAULT_ANDROID_TRANSFER_CHUNK_BYTES = 1024 * 1024; // 1 MiB

const DocumentSave = registerPlugin<DocumentSavePlugin>('DocumentSave');

export function getDocumentSavePlugin(): DocumentSavePlugin {
  return DocumentSave;
}

export interface StagedTransferProgress {
  bytesTransferred: number;
  totalBytes: number;
  percent: number;
}

export interface StreamBytesToNativeStageOptions {
  purpose: 'save' | 'share';
  fileName?: string;
  signal?: AbortSignal;
  onProgress?: (progress: StagedTransferProgress) => void;
  chunkSizeBytes?: number;
}

/**
 * Streams a caller-owned Uint8Array in 1 MiB read-only subarray chunks to native staging storage
 * without creating a full-document Base64 copy or detaching/mutating the caller's buffer.
 */
export async function streamBytesToNativeStage(
  bytes: Uint8Array,
  plugin: DocumentSavePlugin = DocumentSave,
  options: StreamBytesToNativeStageOptions = { purpose: 'save' },
): Promise<string> {
  if (
    typeof plugin.beginStagedTransfer !== 'function' ||
    typeof plugin.appendStagedChunk !== 'function' ||
    typeof plugin.abortStagedTransfer !== 'function'
  ) {
    throw new Error('Staged native transfer is unavailable.');
  }
  if (!bytes || bytes.byteLength === 0) {
    throw new Error('Cannot transfer an empty file.');
  }
  if (options.signal?.aborted) {
    throw new DOMException('Transfer cancelled', 'AbortError');
  }

  const totalBytes = bytes.byteLength;
  const { transferId, chunkSizeBytes } = await plugin.beginStagedTransfer({
    expectedTotalBytes: totalBytes,
    purpose: options.purpose,
    fileName: options.fileName,
  });

  const requestedChunkSize =
    typeof options.chunkSizeBytes === 'number' &&
    Number.isFinite(options.chunkSizeBytes) &&
    options.chunkSizeBytes > 0
      ? Math.floor(options.chunkSizeBytes)
      : DEFAULT_ANDROID_TRANSFER_CHUNK_BYTES;
  const resolvedChunkSize =
    typeof chunkSizeBytes === 'number' && Number.isFinite(chunkSizeBytes) && chunkSizeBytes > 0
      ? Math.max(1, Math.min(Math.floor(chunkSizeBytes), requestedChunkSize))
      : requestedChunkSize;

  try {
    let offset = 0;
    let chunkIndex = 0;
    while (offset < totalBytes) {
      if (options.signal?.aborted) {
        throw new DOMException('Transfer cancelled', 'AbortError');
      }
      const end = Math.min(offset + resolvedChunkSize, totalBytes);
      // Use a read-only subarray view so the caller's Uint8Array and ArrayBuffer remain intact.
      const chunkView = bytes.subarray(offset, end);
      const base64Data = uint8ArrayToBase64(chunkView);
      await plugin.appendStagedChunk({
        transferId,
        chunkIndex,
        offset,
        base64Data,
      });
      if (options.signal?.aborted) {
        throw new DOMException('Transfer cancelled', 'AbortError');
      }
      offset = end;
      chunkIndex += 1;
      options.onProgress?.({
        bytesTransferred: offset,
        totalBytes,
        percent: Math.round((offset / totalBytes) * 100),
      });
    }
    return transferId;
  } catch (err) {
    await plugin.abortStagedTransfer({ transferId }).catch(() => undefined);
    throw err;
  }
}

let isSaveInProgress = false;

export function splitFileName(fileName: string): { base: string; ext: string } {
  const lastDot = fileName.lastIndexOf('.');
  if (lastDot <= 0) {
    return { base: fileName, ext: '' };
  }
  return {
    base: fileName.slice(0, lastDot),
    ext: fileName.slice(lastDot),
  };
}

/**
 * Generates an automatically suggested unique filename when a destination file exists,
 * e.g., "document.pdf" -> "document (1).pdf", handling existing numeric suffixes.
 */
export async function suggestUniqueFileName(
  fileName: string,
  checkExists: (name: string) => Promise<boolean> | boolean,
): Promise<string> {
  const { base, ext } = splitFileName(fileName);
  const suffixMatch = base.match(/^(.*?)\s*\((\d+)\)$/);
  let cleanBase = base;
  let nextCounter = 1;

  if (suffixMatch) {
    cleanBase = suffixMatch[1].trim();
    nextCounter = parseInt(suffixMatch[2], 10) + 1;
  }

  for (let counter = nextCounter; counter < nextCounter + 1000; counter++) {
    const candidate = `${cleanBase} (${counter})${ext}`;
    const exists = await checkExists(candidate);
    if (!exists) {
      return candidate;
    }
  }

  return `${cleanBase} (${Date.now()})${ext}`;
}

function appendOriginalExtensionIfMissing(chosenName: string, originalFileName: string): string {
  const { ext: originalExt } = splitFileName(originalFileName);
  const { ext: chosenExt } = splitFileName(chosenName);
  if (originalExt && chosenExt.toLowerCase() !== originalExt.toLowerCase()) {
    return `${chosenName}${originalExt}`;
  }
  return chosenName;
}

function findCollisionCaseInsensitive(existingNames: string[], candidateName: string): string | undefined {
  const targetLower = candidateName.toLowerCase();
  return (
    existingNames.find((name) => name === candidateName) ??
    existingNames.find((name) => name.toLowerCase() === targetLower)
  );
}

async function promptConflictOrThrow(
  existingName: string,
  suggestedName: string,
  options?: ConflictPromptOptions,
) {
  const promptHandler = getConflictPromptHandler();
  if (!promptHandler) {
    throw new Error('Filename conflict detected but no resolution dialog handler is available.');
  }
  return promptHandler(existingName, suggestedName, options);
}

export async function listAndroidRecoveryBackups(
  plugin: DocumentSavePlugin = DocumentSave,
): Promise<RecoveryBackupSummary[]> {
  const res = await plugin.listRecoveryBackups();
  return Array.isArray(res?.backups) ? res.backups : [];
}

export async function exportAndroidRecoveryBackup(
  recoveryId: string,
  plugin: DocumentSavePlugin = DocumentSave,
): Promise<ExportRecoveryBackupResult> {
  return plugin.exportRecoveryBackup({ recoveryId });
}

export async function confirmDeleteAndroidRecoveryBackup(
  recoveryId: string,
  plugin: DocumentSavePlugin = DocumentSave,
): Promise<DeleteRecoveryBackupResult> {
  return plugin.confirmDeleteRecoveryBackup({ recoveryId });
}

export async function cleanupAndroidLeftoverSafFile(
  options: {
    leftoverDocumentUri: string;
    verifiedTargetUri?: string;
    expectedSizeBytes?: number;
  },
  plugin: DocumentSavePlugin = DocumentSave,
): Promise<CleanupLeftoverSafResult> {
  return plugin.cleanupLeftoverSafFile(options);
}

export interface SaveFileAndroidOptions {
  signal?: AbortSignal;
  onProgress?: (progress: StagedTransferProgress) => void;
  chunkSizeBytes?: number;
}

/**
 * Saves a generated document into Android's SAF-granted Documents/InTabPDF/ folder without
 * invoking the Share sheet or touching legacy File APIs in public shared storage.
 */
export async function saveFileAndroid(
  bytes: Uint8Array,
  initialFileName: string,
  mimeType = 'application/pdf',
  plugin: DocumentSavePlugin = DocumentSave,
  options?: SaveFileAndroidOptions,
): Promise<SaveFileResult> {
  if (isSaveInProgress) {
    throw new Error('A save operation is already in progress.');
  }
  if (!bytes || bytes.byteLength === 0) {
    throw new Error('Cannot save an empty file.');
  }
  if (options?.signal?.aborted) {
    throw new DOMException('Save cancelled', 'AbortError');
  }

  isSaveInProgress = true;
  let activeTransferId: string | null = null;
  let legacyBase64Data: string | null = null;

  const supportsStagedTransfer =
    typeof plugin.beginStagedTransfer === 'function' &&
    typeof plugin.appendStagedChunk === 'function' &&
    typeof plugin.commitStagedSave === 'function' &&
    typeof plugin.abortStagedTransfer === 'function';

  try {
    let targetFileName = initialFileName;
    let replaceExisting = false;
    let forcedConflictName: string | undefined;
    let forcedReplaceUnsupportedReason: string | undefined;
    let repromptsUsed = 0;

    for (let attempt = 0; attempt < 6; attempt++) {
      if (options?.signal?.aborted) {
        throw new DOMException('Save cancelled', 'AbortError');
      }
      const prep = await plugin.prepareSaveDestination();
      if (prep.cancelled) {
        return { saved: false, outcome: 'cancelled' };
      }
      if (prep.reprompt) {
        if (prep.reason) {
          notifyDestinationReprompt(prep.reason);
        }
        repromptsUsed += 1;
        if (repromptsUsed > 3) {
          throw new Error(prep.reason || 'A writable Android folder is required to save files.');
        }
        continue;
      }
      if (!prep.ready) {
        throw new Error('Could not prepare the Android destination folder.');
      }

      const displayPath = prep.displayPath || 'Documents/InTabPDF';
      const existingNames = prep.existingNames ?? [];

      // Resolve any pre-existing collision before transferring bytes across the bridge
      while (true) {
        const matchedExisting = findCollisionCaseInsensitive(existingNames, targetFileName);
        if (!matchedExisting && !forcedConflictName && !forcedReplaceUnsupportedReason) {
          break;
        }
        if (replaceExisting && !forcedReplaceUnsupportedReason) {
          break;
        }

        const conflictName = matchedExisting || forcedConflictName || targetFileName;
        const suggestedName = await suggestUniqueFileName(conflictName, (candidate) =>
          Boolean(findCollisionCaseInsensitive(existingNames, candidate)),
        );

        const resolution = await promptConflictOrThrow(conflictName, suggestedName, {
          displayPath,
          replaceDisabledReason: forcedReplaceUnsupportedReason,
        });
        forcedConflictName = undefined;
        forcedReplaceUnsupportedReason = undefined;

        if (resolution.action === 'cancel') {
          return { saved: false, outcome: 'cancelled' };
        }

        if (resolution.action === 'replace') {
          replaceExisting = true;
          targetFileName = conflictName;
          break;
        }

        const chosenName = resolution.newFileName?.trim();
        if (!chosenName) {
          throw new Error('Invalid empty filename provided.');
        }

        const normalizedChosen = appendOriginalExtensionIfMissing(chosenName, initialFileName);
        const chosenConflict = findCollisionCaseInsensitive(existingNames, normalizedChosen);
        if (chosenConflict) {
          targetFileName = chosenConflict;
          replaceExisting = false;
          continue;
        }

        targetFileName = normalizedChosen;
        replaceExisting = false;
        break;
      }

      if (options?.signal?.aborted) {
        throw new DOMException('Save cancelled', 'AbortError');
      }
      let writeRes: WriteToDestinationResult;
      if (supportsStagedTransfer) {
        if (activeTransferId === null) {
          activeTransferId = await streamBytesToNativeStage(bytes, plugin, {
            purpose: 'save',
            signal: options?.signal,
            onProgress: options?.onProgress,
            chunkSizeBytes: options?.chunkSizeBytes,
          });
        }
        writeRes = await plugin.commitStagedSave!({
          transferId: activeTransferId,
          fileName: targetFileName,
          mimeType,
          replaceExisting,
        });
      } else {
        if (legacyBase64Data === null) {
          legacyBase64Data = uint8ArrayToBase64(bytes);
        }
        writeRes = await plugin.writeToDestination({
          fileName: targetFileName,
          mimeType,
          base64Data: legacyBase64Data,
          replaceExisting,
        });
      }

      if (writeRes.status === 'saved') {
        activeTransferId = null;
        const resolvedWarning: SaveCleanupWarning | undefined =
          writeRes.cleanupWarning ??
          (writeRes.warning
            ? {
                code: 'BACKUP_DELETE_FAILED',
                message: writeRes.warning,
              }
            : undefined);

        if (resolvedWarning) {
          notifySaveCleanupWarning(resolvedWarning);
        }

        return {
          saved: true,
          outcome: writeRes.replaced ? 'replaced' : 'saved',
          fileName: writeRes.fileName || targetFileName,
          displayPath: writeRes.displayPath || displayPath,
          cleanupWarning: resolvedWarning,
        };
      }

      if (writeRes.status === 'needs_folder_selection') {
        if (writeRes.reason) {
          notifyDestinationReprompt(writeRes.reason);
        }
        replaceExisting = false;
        continue;
      }

      if (writeRes.status === 'conflict') {
        targetFileName = writeRes.existingFileName;
        forcedConflictName = writeRes.existingFileName;
        replaceExisting = false;
        continue;
      }

      if (writeRes.status === 'replace_unsupported') {
        targetFileName = writeRes.existingFileName;
        replaceExisting = false;
        forcedReplaceUnsupportedReason = writeRes.reason;
        continue;
      }

      if (writeRes.status === 'recovery_failed') {
        activeTransferId = null;
        const recovery: RecoveryBackupSummary = {
          recoveryId: writeRes.recoveryId,
          originalFileName: writeRes.originalFileName,
          attemptedDestination: writeRes.attemptedDestination,
          explanation: writeRes.explanation,
          failureKind: writeRes.failureKind,
          createdAtMillis: writeRes.createdAtMillis,
          sizeBytes: writeRes.sizeBytes,
          status: 'pending_action',
          safBackupDocumentName: writeRes.safBackupDocumentName,
          backupAvailable: writeRes.backupAvailable,
          safBackupAvailable: writeRes.safBackupAvailable,
          recoverySource:
            writeRes.recoverySource ?? (writeRes.backupAvailable ? 'local' : 'unavailable'),
        };
        notifyRecoveryRequired(recovery);
        return {
          saved: false,
          outcome: 'failed_recovery_available',
          originalIntact: false,
          message: writeRes.explanation,
          recovery,
        };
      }

      if (writeRes.status === 'failed') {
        activeTransferId = null;
        if (writeRes.cleanupWarning) {
          notifySaveCleanupWarning(writeRes.cleanupWarning);
        }
        return {
          saved: false,
          outcome: 'failed_original_intact',
          originalIntact: writeRes.originalIntact,
          message: writeRes.errorMessage,
          cleanupWarning: writeRes.cleanupWarning,
        };
      }
    }

    throw new Error('Save did not complete after multiple conflict resolution attempts.');
  } finally {
    if (activeTransferId !== null && plugin.abortStagedTransfer) {
      await plugin.abortStagedTransfer({ transferId: activeTransferId }).catch(() => undefined);
    }
    isSaveInProgress = false;
  }
}
