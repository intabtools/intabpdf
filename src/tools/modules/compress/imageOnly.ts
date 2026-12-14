// Explicit destructive conversion only. No call from the text-preserving compressor.
import { encodeMonochrome } from '../../../core/monochrome';
import { PDFDocument } from 'pdf-lib';
import {
  appendImageOnlyPage,
  inspectImageOnlySource,
  type EncodedPage,
} from '../../../core/image-only';
import { destroyPdf, loadPdf } from '../../../viewer/renderPage';
import { renderPageImage } from '../pdfToImages/renderer';
import { applyGrayscale } from '../imagesToPdf/imageFilters';

export interface ImageOnlyOptions {
  dpi?: number;
  jpegQuality?: number;
  color?: 'color' | 'grayscale' | 'monochrome';
  signal?: AbortSignal;
  onProgress?: (progress: { current: number; total: number; stage: 'page' | 'saving' }) => void;
}

// Allow room for the retained image streams and a second copy during serialization.
export const MAX_IMAGE_BYTES = 48 * 1024 * 1024;

export const IMAGE_ONLY_LIMITS = {
  maxPixels: 4_000_000,
  maxSide: 4096,
} as const;
export type Encoding = { dpi: number; jpegQuality?: number };
type Pages = Awaited<ReturnType<typeof inspectImageOnlySource>>;

export class ImageBudgetError extends Error {}

function grayscale(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const data = ctx.getImageData(0, 0, width, height);
  applyGrayscale(data);
  ctx.putImageData(data, 0, 0);
}

type Source = {
  pages: Pages;
  render: (index: number, encoding: Encoding) => Promise<EncodedPage>;
  signal?: AbortSignal;
};

// Source ownership stays inside this scope, including across adaptive passes.
export async function withImageOnlySource<T>(
  input: Uint8Array,
  {
    color = 'color',
    signal,
    isImageDecoderSupported,
  }: Pick<ImageOnlyOptions, 'color' | 'signal'> & {
    isImageDecoderSupported?: boolean;
  },
  processSource: (source: Source) => Promise<T>
): Promise<T> {
  signal?.throwIfAborted();
  if (color !== 'color' && color !== 'grayscale' && color !== 'monochrome')
    throw new Error('Invalid image-only color mode.');
  try {
    const pages = await inspectImageOnlySource(input);
    signal?.throwIfAborted();
    const doc = await loadPdf(input, {
      stopAtErrors: true,
      isImageDecoderSupported,
    });
    try {
      if (doc.numPages !== pages.length) throw new Error('Inconsistent PDF page count.');
      const render: Source['render'] = async (index, { dpi, jpegQuality }) => {
        signal?.throwIfAborted();
        const geometry = pages[index];
        const current = index + 1;
        const rendered = await renderPageImage(
          doc,
          current,
          {
            format: 'jpeg',
            scale: dpi / 72,
            jpegQuality,
            signal,
          },
          {
            ...IMAGE_ONLY_LIMITS,
            encode:
              color === 'monochrome'
                ? (pixels) => encodeMonochrome(pixels, dpi, signal)
                : undefined,
            filter: color === 'grayscale' ? grayscale : undefined,
            async validate(page) {
              if (
                page.rotate !== geometry.rotation ||
                page.userUnit !== geometry.unit ||
                geometry.crop.some((v, i) => v !== page.view[i])
              ) {
                throw new Error(`Page ${current} has ambiguous geometry.`);
              }
              if (geometry.widgets) {
                const widgets = (await page.getAnnotations()).filter((a) => a.subtype === 'Widget');
                if (widgets.length !== geometry.widgets || widgets.some((a) => !a.hasAppearance)) {
                  throw new Error(`Page ${current} has unreliable form appearances.`);
                }
              }
            },
          }
        );
        signal?.throwIfAborted();
        return { ...rendered, monochrome: color === 'monochrome' };
      };
      return await processSource({ pages, render, signal });
    } finally {
      await destroyPdf(doc);
      signal?.throwIfAborted();
    }
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  }
}

export async function buildImageOnlyPdf(
  { pages, render, signal }: Source,
  encoding: Encoding,
  onProgress?: ImageOnlyOptions['onProgress'],
  maxBytes = MAX_IMAGE_BYTES
) {
  const output = await PDFDocument.create();
  let imageBytes = 0;
  for (const [index, geometry] of pages.entries()) {
    const image = await render(index, encoding);
    imageBytes += image.bytes.length;
    if (imageBytes > maxBytes) {
      throw new ImageBudgetError(
        'Encoded pages exceed the available memory budget (maximum 48 MiB). Lower the DPI or split the document.'
      );
    }
    await appendImageOnlyPage(output, geometry, image);
    signal?.throwIfAborted();
    onProgress?.({ current: index + 1, total: pages.length, stage: 'page' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    signal?.throwIfAborted();
  }
  return { output, imageBytes };
}

export async function compressImageOnly(
  input: Uint8Array,
  { dpi = 144, jpegQuality = 0.72, color, signal, onProgress }: ImageOnlyOptions = {}
): Promise<Uint8Array> {
  signal?.throwIfAborted();
  if (
    !Number.isFinite(dpi) ||
    dpi <= 0 ||
    dpi > 600 ||
    !Number.isFinite(jpegQuality) ||
    jpegQuality <= 0 ||
    jpegQuality > 1
  ) {
    throw new Error('Invalid image-only DPI or JPEG quality.');
  }
  const { output } = await withImageOnlySource(input, { color, signal }, (source) =>
    buildImageOnlyPdf(source, { dpi, jpegQuality }, onProgress)
  );
  const total = output.getPageCount();
  try {
    onProgress?.({ current: total, total, stage: 'saving' });
    signal?.throwIfAborted();
    return await output.save({ updateFieldAppearances: false });
  } finally {
    signal?.throwIfAborted();
  }
}
