import { useRef, useState } from 'react';
import type { DragEvent, ReactNode } from 'react';
import { FileText, Plus } from 'lucide-react';
import { getPlatformType, type OpenedFile } from '../platform';
import { readFileSelection, type ReadFailureDetail } from './readFileSelection';
import {
  validateAndroidPdfSelectionSize,
  validateFileSelectionCount,
} from './dropZoneValidation';

export interface ReadFailure {
  names: string[];
  details?: ReadFailureDetail[];
  importedCount?: number;
  retry: () => void;
}

interface DropZoneProps {
  title?: string;
  subtitle?: string;
  ctaText?: string;
  accept?: string;
  multiple?: boolean;
  onFilesSelected?: (files: OpenedFile[], requestId?: number, failure?: ReadFailure) => void;
  onFilesSelectedStart?: (files: FileList | File[]) => number | false | void;
  onMultipleRejected?: (count: number) => void;
  onFileRejected?: (message: string) => void;
  className?: string;
  artwork?: ReactNode;
  showDropHint?: boolean;
  describedBy?: string;
}

export default function DropZone({
  title = 'Open PDF files',
  subtitle = 'Choose files or drop them here.',
  ctaText = 'Choose files',
  accept = 'application/pdf,.pdf',
  multiple = false,
  onFilesSelected,
  onFilesSelectedStart,
  onMultipleRejected,
  onFileRejected,
  className = '',
  artwork,
  showDropHint = false,
  describedBy,
}: DropZoneProps): ReactNode {
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const processFileList = async (fileList: File[]) => {
    if (fileList.length === 0 || !onFilesSelected) {
      return;
    }
    const requestId = onFilesSelectedStart?.(fileList);
    if (requestId === false) return;
    const importId = typeof requestId === 'number' ? requestId : undefined;
    // Yield to the event loop so the browser paints the loading screen immediately
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { opened, failed, details, failedFiles } = await readFileSelection(fileList);
    if (failed.length) {
      if (importId === undefined) onFileRejected?.(`Could not read ${failed.join(', ')}.`);
      const retained = multiple ? opened : [];
      onFilesSelected(retained, importId, {
        names: failed,
        details,
        importedCount: retained.length,
        retry: () => void processFileList(multiple ? failedFiles : fileList),
      });
      return;
    }
    onFilesSelected(opened, importId);
  };

  const handleClick = () => {
    fileInputRef.current?.click();
  };

  const handleDragOver = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const rawFiles = e.dataTransfer.files;
    if (!rawFiles || rawFiles.length === 0) return;
    const fileArray = Array.from(rawFiles);

    if (!validateFileSelectionCount(fileArray.length, multiple, onMultipleRejected)) {
      return;
    }

    if (
      !validateAndroidPdfSelectionSize(fileArray, getPlatformType(), accept, onFileRejected)
    ) {
      return;
    }

    void processFileList(fileArray);
  };

  return (
    <button
      type="button"
      className={`dz ${isDragging ? 'drag' : ''} ${className}`}
      aria-describedby={describedBy}
      onClick={handleClick}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        style={{ display: 'none' }}
        onChange={(e) => {
          const rawFiles = e.target.files;
          if (!rawFiles || rawFiles.length === 0) return;
          const fileArray = Array.from(rawFiles);
          e.target.value = '';

          if (!validateFileSelectionCount(fileArray.length, multiple, onMultipleRejected)) {
            return;
          }

          if (
            !validateAndroidPdfSelectionSize(
              fileArray,
              getPlatformType(),
              accept,
              onFileRejected
            )
          ) {
            return;
          }

          void processFileList(fileArray);
        }}
      />
      <span className="di">
        {artwork ?? <>
          <FileText size={22} />
          <u><Plus size={11} strokeWidth={2.5} /></u>
        </>}
      </span>
      <span className="dt">
        <b>{title}</b>
        <small>{subtitle}</small>
        {showDropHint && <small className="dz-drop-hint">or drag and drop here</small>}
      </span>
      <span className="go">{ctaText}</span>
    </button>
  );
}
