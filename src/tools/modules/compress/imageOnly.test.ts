import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { destroyPdf, loadPdf, type PdfDocument } from '../../../viewer/renderPage';
import { compressImageOnly } from './imageOnly';

vi.mock('../../../viewer/renderPage', () => ({ loadPdf: vi.fn(), destroyPdf: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function setup(size = 1000) {
  const doc = await PDFDocument.create();
  doc.addPage([size, 1000]);
  const bytes = await doc.save();
  const render = vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() }));
  const cleanup = vi.fn();
  const page = {
    rotate: 0,
    userUnit: 1,
    view: [0, 0, size, 1000],
    render,
    cleanup,
    getViewport: () => ({ width: size * 2, height: 2000 }),
  };
  vi.mocked(loadPdf).mockResolvedValue({
    numPages: 1,
    getPage: async () => page,
  } as unknown as PdfDocument);
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ fillRect: vi.fn() }),
    toBlob: vi.fn((cb: BlobCallback) => cb(null)),
    toDataURL: vi.fn(),
  };
  vi.stubGlobal('document', { createElement: () => canvas });
  return { bytes, canvas, cleanup, render };
}

describe('image-only lifecycle', () => {
  it('rejects invalid parameters before allocating resources', async () => {
    for (const options of [
      { dpi: Infinity },
      { dpi: 0 },
      { jpegQuality: NaN },
      { jpegQuality: 1.1 },
    ]) {
      await expect(compressImageOnly(new Uint8Array(), options)).rejects.toThrow(
        /Invalid image-only/
      );
    }
    expect(loadPdf).not.toHaveBeenCalled();
  });

  it('rejects excess encoded data before embedding', async () => {
    const { bytes, canvas } = await setup();
    canvas.toBlob.mockImplementation((cb) =>
      cb({
        type: 'image/jpeg',
        arrayBuffer: async () => new ArrayBuffer(48 * 1024 * 1024 + 1),
      } as Blob)
    );
    await expect(compressImageOnly(bytes)).rejects.toThrow(/48 MiB/);
    expect(canvas.height).toBe(0);
    expect(destroyPdf).toHaveBeenCalledOnce();
  });

  it('permits exactly 4 MP but never falls back to base64', async () => {
    const { bytes, canvas, cleanup, render } = await setup();
    await expect(compressImageOnly(bytes)).rejects.toThrow(/Canvas export/);
    expect(render).toHaveBeenCalledOnce();
    expect(canvas.toDataURL).not.toHaveBeenCalled();
    expect(canvas.width).toBe(0);
    expect(cleanup).toHaveBeenCalledOnce();
    expect(destroyPdf).toHaveBeenCalledOnce();
  });

  it('rejects excess pixels before rendering and cleans up', async () => {
    const { bytes, cleanup, render } = await setup(1001);
    await expect(compressImageOnly(bytes)).rejects.toThrow(/canvas limit/);
    expect(render).not.toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledOnce();
    expect(destroyPdf).toHaveBeenCalledOnce();
  });

  it('cancels the active render and releases its resources', async () => {
    const { bytes, canvas, cleanup, render } = await setup();
    const controller = new AbortController();
    const cancel = vi.fn();
    render.mockImplementationOnce(() => ({
      promise: Promise.resolve().then(() => controller.abort()),
      cancel,
    }));
    await expect(compressImageOnly(bytes, { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(cancel).toHaveBeenCalledOnce();
    expect(canvas.toBlob).not.toHaveBeenCalled();
    expect(canvas.height).toBe(0);
    expect(cleanup).toHaveBeenCalledOnce();
    expect(destroyPdf).toHaveBeenCalledOnce();
  });

  it('does not publish a result if cancelled during serialization', async () => {
    const { bytes, canvas } = await setup();
    const controller = new AbortController();
    canvas.toBlob.mockImplementation((cb) => cb(new Blob(['encoded'], { type: 'image/jpeg' })));
    const core = await import('../../../core/image-only');
    vi.spyOn(core, 'appendImageOnlyPage').mockResolvedValue(undefined);
    vi.spyOn(PDFDocument.prototype, 'save').mockImplementation(async () => {
      controller.abort();
      return new Uint8Array([1]);
    });
    await expect(compressImageOnly(bytes, { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(destroyPdf).toHaveBeenCalledOnce();
  });
});
