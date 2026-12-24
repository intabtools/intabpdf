import type { OpenedFile } from '../platform/types';

export interface ReadFailureDetail {
  name: string;
  reason: string;
}

export interface ReadFileSelectionResult {
  opened: OpenedFile[];
  failed: string[];
  details: ReadFailureDetail[];
  failedFiles: File[];
}

// Keep successfully read files on partial imports and report each failed file with a safe reason
// so callers can retain valid items and offer targeted retry or clear recovery feedback.
export async function readFileSelection(files: File[]): Promise<ReadFileSelectionResult> {
  const opened: OpenedFile[] = [];
  const failed: string[] = [];
  const details: ReadFailureDetail[] = [];
  const failedFiles: File[] = [];
  for (const file of files) {
    try {
      const buffer = await file.arrayBuffer();
      if (!buffer.byteLength) {
        throw new Error('File is empty.');
      }
      if (buffer.byteLength !== file.size) {
        throw new Error('Incomplete file read.');
      }
      opened.push({ name: file.name, bytes: new Uint8Array(buffer) });
    } catch (err) {
      const reason =
        err instanceof Error && (err.message === 'File is empty.' || err.message === 'Incomplete file read.')
          ? err.message
          : 'File could not be read.';
      failed.push(file.name);
      details.push({ name: file.name, reason });
      failedFiles.push(file);
    }
  }
  return { opened, failed, details, failedFiles };
}
