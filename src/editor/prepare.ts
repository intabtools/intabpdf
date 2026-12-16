import type { OpenedFile } from '../platform';
import { destroyPdf, loadPdf, type PdfDocument } from '../viewer/renderPage';
import { pdfProcessingService as service } from '../core/worker/service';
import { editorEligibility } from '../core/editor/limits';
import type { Geometry, Scene } from '../core/editor/scene';
import { newId } from './history';

export type Session = {
  file: OpenedFile;
  pdf: PdfDocument;
  pages: Geometry[];
  initial: Scene;
  restored: boolean;
  readonlyPages: number[];
  fromViewer: boolean;
  initialPage: number;
};

export async function prepareEditor(file: OpenedFile, signal: AbortSignal, initialPage?: number): Promise<Session> {
  signal.throwIfAborted();
  const problem = editorEligibility(file.bytes);
  if (problem) throw new Error(problem);
  const { pages, scene, background, readonlyPages = [] } = await service.execute(
    'editor-open',
    { buffer: file.bytes },
    { signal },
  );
  signal.throwIfAborted();
  const pdf = await loadPdf(background ?? file.bytes, {
    stopAtErrors: true,
    onLoadingTask: (task) => {
      signal.addEventListener('abort', () => void task.destroy().catch(() => {}), { once: true });
    },
  });
  if (signal.aborted || pdf.numPages !== pages.length) {
    await destroyPdf(pdf);
    throw new Error('The reader and editor disagree about page count.');
  }
  const targetPage = Math.max(
    0,
    Math.min(pages.length - 1, initialPage ?? scene?.pages[0]?.page ?? 0),
  );

  return {
    file, pdf, pages, initial: scene ?? { id: newId(), pages: [] },
    restored: !!scene, readonlyPages, fromViewer: initialPage !== undefined, initialPage: targetPage,
  };
}
