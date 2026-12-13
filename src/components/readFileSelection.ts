import type { OpenedFile } from '../platform/types';

// Only a complete selection can enter staging. After the first failure keep
// checking names, releasing partial data before the user decides to retry.
export async function readFileSelection(files: File[]) {
  const opened: OpenedFile[] = [];
  const failed: string[] = [];
  for (const file of files) {
    try {
      const buffer = await file.arrayBuffer();
      if (!buffer.byteLength || buffer.byteLength !== file.size) throw new Error('Incomplete file read');
      if (!failed.length) opened.push({ name: file.name, bytes: new Uint8Array(buffer) });
    } catch {
      opened.length = 0;
      failed.push(file.name);
    }
  }
  return { opened, failed };
}
