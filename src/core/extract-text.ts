// Pure core operation for extracting text content from PDF documents using PDF.js infrastructure.
import { analyzePdfDocument } from './document-analysis';

export interface ExtractTextOptions {
  /**
   * If true, preserves individual line breaks as formatted in the PDF.
   * If false, joins continuous lines within the same paragraph into sentences.
   * Defaults to true.
   */
  keepLineBreaks?: boolean;
}

export interface ExtractTextResult {
  text: string;
  pageCount: number;
  wordCount: number;
  charCount: number;
  hasImages?: boolean;
}

/**
 * Formats raw PDF.js text content items into human-readable text,
 * handling line breaks, paragraph gaps, and horizontal word spacing.
 */
export function formatPageTextContent(
  items: unknown[],
  keepLineBreaks = true
): string {
  if (!items || items.length === 0) return '';

  // Keep PDF.js reading order. A global coordinate sort would interleave
  // columns and reverse some right-to-left runs.
  let out = '';
  let line = '';
  let pendingBreak = false;
  let previous: { x: number; y: number; width: number; ux: number; uy: number } | undefined;

  for (const raw of items) {
    if (!raw || typeof raw !== 'object' || !('str' in raw) || typeof raw.str !== 'string') continue;
    const item = raw as { str: string; transform?: number[]; width?: number; height?: number; hasEOL?: boolean };
    if (!item.str.trim()) {
      // Empty EOL markers can have unrelated coordinates. Keep the last
      // visible glyph as the reference for the next paragraph gap.
      if (item.str && line && !pendingBreak) line += item.str;
      pendingBreak ||= Boolean(item.hasEOL);
      continue;
    }

    const [a = 1, b = 0, , , x = 0, y = 0] = item.transform ?? [];
    const length = Math.hypot(a, b);
    const ux = length ? a / length : 1;
    const uy = length ? b / length : 0;
    const size = item.height || length || 12;
    if (previous) {
      // Project the offset onto and across the writing direction. On a
      // rotated line a change in Y can be an ordinary word space.
      const dx = x - previous.x;
      const dy = y - previous.y;
      const across = dy * ux - dx * uy;
      const along = dx * ux + dy * uy;
      const separated = along > previous.width + 2 || along + (item.width ?? 0) < -2;
      const turned = previous.ux * ux + previous.uy * uy < 0.99;
      const paragraph = Math.abs(across) > size * 1.8 || turned ||
        (across > 2 && along - previous.width > size * 4);
      if (pendingBreak || paragraph || Math.abs(across) >= 3) {
        out += line.trimEnd() + (paragraph ? '\n\n' : keepLineBreaks ? '\n' : ' ');
        line = '';
      } else if (separated && !/\s$/.test(line) && !/^\s/.test(item.str)) {
        line += ' ';
      }
    }
    line += line ? item.str : item.str.trimStart();
    previous = { x, y, width: item.width ?? 0, ux, uy };
    // hasEOL describes the end of this item, not the start.
    pendingBreak = Boolean(item.hasEOL);
  }
  return out + line.trimEnd();
}

/**
 * Extracts plain text from a PDF buffer across all pages.
 */
export async function extractTextFromPdf(
  pdfBytes: Uint8Array,
  options: ExtractTextOptions = {},
  signal?: AbortSignal
): Promise<ExtractTextResult> {
  if (!pdfBytes || pdfBytes.byteLength === 0) {
    throw new Error('No PDF file provided for text extraction.');
  }
  if (signal?.aborted) {
    throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
  }

  const { destroyPdf, loadPdf } = await import('../viewer/renderPage');
  if (signal?.aborted) {
    throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
  }

  const doc = await loadPdf(pdfBytes);
  try {
    const keepLineBreaks = options.keepLineBreaks !== false;
    const totalPages = doc.numPages;
    const pageTexts: string[] = [];

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      if (signal?.aborted) {
        throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
      }
      // Micro-yield between pages for cancel responsiveness
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (signal?.aborted) {
        throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
      }

      const page = await doc.getPage(pageNum);
      const content = await page.getTextContent({ disableNormalization: true });
      const pageStr = formatPageTextContent(content.items, keepLineBreaks);
      pageTexts.push(pageStr.trim());
    }

    const fullText = pageTexts.some(Boolean) ? pageTexts.join('\n\n') : '';
    const trimmed = fullText.trim();
    const wordCount = trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;

    let hasImages = false;
    if (wordCount === 0) {
      try {
        const analysis = await analyzePdfDocument(pdfBytes);
        hasImages = analysis.imageCount > 0;
      } catch {
        hasImages = false;
      }
    }

    return {
      text: fullText,
      pageCount: totalPages,
      wordCount,
      charCount: fullText.length,
      hasImages,
    };
  } finally {
    await destroyPdf(doc);
  }
}
