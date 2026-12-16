import { bundledFaces, loadFace } from '../core/editor/bundledFonts';
import { FONT_FACE_META } from '../core/editor/textLayout';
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
  initialPage: number;
};

// Keep one verified set for the lifetime of this renderer. Register only
// after every face loads so a failed style cannot trigger browser synthesis.
let previewFonts: Promise<void> | undefined;
async function loadPreviewFonts() {
  const fonts = await Promise.all(bundledFaces.map(async face => {
    const { cssFamily, bold, italic } = FONT_FACE_META[face];
    return new FontFace(cssFamily, (await loadFace(face)).buffer, {
      weight: bold ? '700' : '400', style: italic ? 'italic' : 'normal',
    }).load();
  }));
  for (const font of fonts) document.fonts.add(font);
}

export async function prepareEditor(file: OpenedFile, signal: AbortSignal, initialPage?: number): Promise<Session> {
  signal.throwIfAborted();
  const problem = editorEligibility(file.bytes);
  if (problem) throw new Error(problem);
  const { pages, scene, background, assets, readonlyPages = [] } = await service.execute(
    'editor-open',
    { buffer: file.bytes },
    { signal },
  );
  signal.throwIfAborted();
  previewFonts ??= loadPreviewFonts().catch((cause) => {
    previewFonts = undefined;
    throw new Error('The local Liberation Sans fonts could not be loaded.', { cause });
  });
  await previewFonts;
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
    images: assets, file, pdf, pages, initial: scene ?? { id: newId(), pages: [] },
    restored: !!scene, readonlyPages, fromViewer: initialPage !== undefined, initialPage: targetPage,
  };
}
