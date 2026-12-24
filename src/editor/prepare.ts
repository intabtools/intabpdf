import { ensureFamilyLoaded } from '../core/editor/bundledFonts';
import { isEmbeddedFontFamily, type EmbeddedFontFamily } from '../core/editor/textLayout';
import type { OpenedFile } from '../platform';
import { destroyPdf, loadPdf, type PdfDocument } from '../viewer/renderPage';
import { pdfProcessingService as service } from '../core/worker/service';
import { editorEligibility } from '../core/editor/limits';
import type { Geometry, Scene } from '../core/editor/scene';
import { newId } from './history';

export type Session = {
  images?: import('../core/editor/assets').ImageAsset[];
  file: OpenedFile;
  pdf: PdfDocument;
  pages: Geometry[];
  initial: Scene;
  restored: boolean;
  readonlyPages: number[];
  fromViewer: boolean;
  borrowed: boolean;
  initialPage: number;
};

export async function prepareEditor(file: OpenedFile, signal: AbortSignal, viewer?: { page: number; pdf: PdfDocument }): Promise<Session> {
  signal.throwIfAborted();
  const problem = editorEligibility(file.bytes);
  if (problem) throw new Error(problem);
  const { pages, scene, background, assets, readonlyPages = [] } =
    await service.execute('editor-open', { buffer: file.bytes }, { signal });
  signal.throwIfAborted();
  // Lazy-load only embedded font families actually referenced by this document (zero bloat for Standard 14 PDFs).
  const families = new Set<EmbeddedFontFamily>();
  for (const page of scene?.pages ?? []) {
    for (const obj of page.objects) {
      if (obj.type === 'text' && isEmbeddedFontFamily(obj.fontFamily)) {
        families.add(obj.fontFamily);
      }
    }
  }
  if (families.size) {
    await Promise.all([...families].map(ensureFamilyLoaded));
  }
  signal.throwIfAborted();
  // A restored scene requires a stripped PDF to avoid painting its artwork twice.
  // Only ViewerProvider owns and destroys the original reader proxy.
  const borrowed = !!viewer && !background;
  const pdf = borrowed ? viewer.pdf : await loadPdf(background ?? file.bytes, {
    stopAtErrors: true,
    onLoadingTask: (task) => {
      signal.addEventListener('abort', () => void task.destroy().catch(() => {}), { once: true });
    },
  });
  if (signal.aborted || pdf.numPages !== pages.length) {
    if (!borrowed) await destroyPdf(pdf);
    throw new Error('The reader and editor disagree about page count.');
  }
  const targetPage = Math.max(
    0,
    Math.min(pages.length - 1, viewer?.page ?? scene?.pages[0]?.page ?? 0),
  );

  return {
    images: assets, file, pdf, pages, initial: scene ?? { id: newId(), pages: [] },
    restored: !!scene, readonlyPages, borrowed, fromViewer: !!viewer, initialPage: targetPage,
  };
}
