// Centralized operation-aware metadata and genuine progress helpers for shared loading screens.

export interface LoadingProgress {
  current: number;
  total: number;
  percent?: number;
  label?: string;
}

export interface NormalizedLoadingProgress {
  current: number;
  total: number;
  percent: number;
  label?: string;
}

export interface LoadingOperationDescriptor {
  immediate?: boolean;
  id?: string;
  message: string;
  description?: string;
}

interface ToolLoadingEntry {
  singular: string;
  plural?: string;
  description: string;
}

const TOOL_LOADING_MAP: Record<string, ToolLoadingEntry> = {
  'images-to-pdf': {
    singular: 'Creating PDF from images…',
    description: 'Arranging your images onto PDF pages locally on your device.',
  },
  'text-to-pdf': {
    singular: 'Creating PDF…',
    description: 'Formatting your text and laying out pages locally.',
  },
  merge: {
    singular: 'Merging PDF files…',
    plural: 'Merging {count} PDF files…',
    description: 'Combining documents and preserving page order.',
  },
  split: {
    singular: 'Splitting PDF…',
    description: 'Extracting your selected page ranges locally.',
  },
  reorder: {
    singular: 'Reordering pages…',
    description: 'Rebuilding your document in the new page order.',
  },
  rotate: {
    singular: 'Rotating pages…',
    plural: 'Rotating {count} PDF files…',
    description: 'Updating page orientation privately on your device.',
  },
  'combine-pages': {
    singular: 'Combining pages…',
    description: 'Building your sheets locally and preserving the original PDF.',
  },
  crop: {
    singular: 'Cropping PDF…',
    description: 'Applying page margins locally and preserving the original file.',
  },
  'remove-pages': {
    singular: 'Removing pages…',
    description: 'Creating a clean copy without the removed pages.',
  },
  compress: {
    singular: 'Compressing PDF…',
    plural: 'Compressing {count} PDF files…',
    description: 'Preparing your PDF output locally on this device.',
  },
  protect: {
    singular: 'Protecting PDF…',
    description: 'Applying password encryption locally on your device.',
  },
  unlock: {
    singular: 'Unlocking PDF…',
    description: 'Decrypting your document privately on your device.',
  },
  sign: {
    singular: 'Signing PDF…',
    description: 'Embedding your signature onto the document.',
  },
  'pdf-to-images': {
    singular: 'Converting PDF to images…',
    plural: 'Converting {count} PDFs to images…',
    description: 'Rendering high-clarity page images locally.',
  },
  'extract-text': {
    singular: 'Extracting text…',
    plural: 'Extracting text from {count} PDFs…',
    description: 'Reading selectable text across document pages.',
  },
};

export function getLoadingOperationDescriptor(
  toolId: string,
  count = 1,
): LoadingOperationDescriptor {
  const entry = TOOL_LOADING_MAP[toolId];
  if (!entry) {
    return {
      id: toolId,
      message: 'Processing PDF…',
      description: 'Working privately on your device.',
    };
  }
  const message =
    count > 1 && entry.plural
      ? entry.plural.replace('{count}', String(count))
      : entry.singular;
  return {
    id: toolId,
    message,
    description: entry.description,
  };
}

export function getImportLoadingDescriptor(
  isImageTool: boolean,
  count: number,
): LoadingOperationDescriptor {
  if (isImageTool) {
    return {
      id: 'import-images',
      message: count > 1 ? 'Importing photos…' : 'Preparing image…',
      description: 'Reading local media on your device.',
    };
  }
  return {
    id: 'import-pdf',
    message: count > 1 ? 'Importing files…' : 'Preparing your document…',
    description: 'Loading files locally without uploading anywhere.',
  };
}

export function normalizeLoadingDescriptor(
  input: string | LoadingOperationDescriptor,
): LoadingOperationDescriptor {
  if (typeof input === 'string') {
    return { message: input };
  }
  return {
    id: input.id,
    immediate: input.immediate,
    message: input.message || 'Processing PDF…',
    description: input.description,
  };
}

export function normalizeLoadingProgress(
  progress?: LoadingProgress | null,
): NormalizedLoadingProgress | null {
  if (!progress) return null;
  if (!Number.isFinite(progress.total) || progress.total <= 0) return null;
  if (!Number.isFinite(progress.current) || progress.current < 0) return null;

  const clampedCurrent = Math.min(progress.total, progress.current);
  const rawPercent =
    typeof progress.percent === 'number' && Number.isFinite(progress.percent)
      ? progress.percent
      : (clampedCurrent / progress.total) * 100;
  const percent = Math.max(0, Math.min(100, Math.round(rawPercent)));

  return {
    current: clampedCurrent,
    total: progress.total,
    percent,
    label: progress.label,
  };
}
