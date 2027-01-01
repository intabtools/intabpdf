// Pure helper functions for generating, sanitizing, and validating tool output filenames.

/**
 * Extracts a clean base name from a file name by removing known extensions.
 */
export function getCleanBaseName(fileName: string): string {
  if (!fileName) return '';
  return fileName.replace(/\.(pdf|jpe?g|png|webp|gif|bmp|txt|zip)$/i, '').trim();
}

/**
 * Generates a sensible default output base name based on the tool operation and staged files.
 */
export function getDefaultOutputBaseName(
  toolId: string,
  stagedFiles: { name: string }[] = []
): string {
  const firstFile = stagedFiles[0]?.name ? getCleanBaseName(stagedFiles[0].name) : '';

  switch (toolId) {
    case 'rotate':
      if (stagedFiles.length > 1) return 'rotated-documents';
      return firstFile ? `rotated-${firstFile}` : 'rotated-document';

    case 'combine-pages':
      return firstFile ? `combined-${firstFile}` : 'combined-document';

    case 'crop':
      return firstFile ? `cropped-${firstFile}` : 'cropped-document';

    case 'remove-pages':
      return firstFile ? `edited-${firstFile}` : 'edited-document';

    case 'split':
      return firstFile ? `split-${firstFile}` : 'split-document';

    case 'compress':
      if (stagedFiles.length > 1) return 'compressed-documents';
      return firstFile ? `compressed-${firstFile}` : 'compressed-document';

    case 'merge':
      return firstFile ? `merged-${firstFile}` : 'merged-document';

    case 'extract-text':
      if (stagedFiles.length > 1) return 'extracted-texts';
      return firstFile ? `extracted-${firstFile}` : 'extracted-text';

    case 'images-to-pdf':
      return 'images-to-pdf';

    case 'pdf-to-images':
      if (stagedFiles.length > 1) return 'pdf-images';
      return firstFile ? `${firstFile}-images` : 'pdf-images';

    default:
      return firstFile ? `${toolId}-${firstFile}` : `${toolId}-document`;
  }
}

/**
 * Returns the expected output extension (e.g. '.pdf', '.zip', or '.txt') for a given tool.
 */
export function getOutputExtension(
  toolId: string,
  outputName = '',
  stagedCount = 1
): '.pdf' | '.zip' | '.txt' | string {
  if (
    stagedCount > 1 &&
    (toolId === 'rotate' || toolId === 'extract-text' || toolId === 'compress' || toolId === 'pdf-to-images')
  ) {
    return '.zip';
  }
  if (toolId === 'split' || outputName.toLowerCase().endsWith('.zip')) {
    return '.zip';
  }
  if (toolId === 'extract-text' || outputName.toLowerCase().endsWith('.txt')) {
    return '.txt';
  }
  if (toolId === 'pdf-to-images') {
    if (outputName.toLowerCase().endsWith('.png')) return '.png';
    if (outputName.toLowerCase().endsWith('.jpg') || outputName.toLowerCase().endsWith('.jpeg')) return '.jpg';
    return '.zip';
  }
  return '.pdf';
}

/**
 * Validates and sanitizes a user-edited base name for safe cross-platform saving.
 * 
 * Rules:
 * - Trims leading and trailing whitespace.
 * - Strips duplicate extensions if the user manually typed '.pdf', '.zip', or '.txt'.
 * - Replaces illegal filesystem characters across Windows, macOS, Linux, and Android with '-'.
 * - Collapses consecutive dashes and removes leading/trailing dots or dashes.
 * - Appends '-file' to Windows reserved device names (CON, PRN, AUX, NUL, COM1-9, LPT1-9).
 * - Falls back to a clean default name if empty or invalid.
 * - Appends the fixed output extension.
 */
export function sanitizeOutputFileName(
  input: string,
  fallbackBaseName: string,
  extension: '.pdf' | '.zip' | '.txt' | string = '.pdf'
): string {
  let base = (input || '').trim();

  // Strip duplicate extension if user typed it
  base = base.replace(new RegExp(`\\${extension}$`, 'i'), '');
  base = base.replace(/\.(pdf|zip|txt|png|jpe?g)$/i, '');

  // Replace illegal filesystem characters: / \ : * ? " < > | and control characters (0x00-0x1F)
  // eslint-disable-next-line no-control-regex
  base = base.replace(/[/\\:*?"<>|\x00-\x1F]/g, '-');

  // Collapse multiple dashes
  base = base.replace(/-+/g, '-');

  // Trim leading/trailing dots, dashes, or whitespace
  base = base.trim().replace(/^[.-]+|[.-]+$/g, '');

  // Check Windows reserved device names: CON, PRN, AUX, NUL, COM1-9, LPT1-9
  const isWindowsReserved = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(base);
  if (isWindowsReserved) {
    base = `${base}-file`;
  }

  // Fallback if empty after sanitization
  if (!base) {
    base = fallbackBaseName.replace(new RegExp(`\\${extension}$`, 'i'), '').trim() || 'document';
    base = base.replace(/\.(pdf|zip)$/i, '');
  }

  return `${base}${extension}`;
}
