import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { destroyPdf, loadPdf, type PdfDocument } from '../../../viewer/renderPage';
import { canvasToBytes, renderPdfToImages } from './renderer';

vi.mock('../../../viewer/renderPage', () => ({ loadPdf: vi.fn(), destroyPdf: vi.fn() }));

const input = new Uint8Array([1]);
const options = { format: 'png', scale: 1, pages: [1] } as const;
const blob = new Blob([new Uint8Array([1, 2])]);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('PDF-to-images raster lifecycle', () => {
  const cleanup = vi.fn();
  const render = vi.fn();
  const toBlob = vi.fn();
  let canvases: { width: number; height: number }[];
  const run = (signal?: AbortSignal) => renderPdfToImages(input, { ...options, pages: [1], signal });

  beforeEach(() => {
    vi.resetAllMocks();
    canvases = [];
    toBlob.mockImplementation((callback: BlobCallback) => callback(blob));
    render.mockImplementation(() => ({ promise: Promise.resolve(), cancel: vi.fn() }));
    const page = { getViewport: () => ({ width: 30, height: 40 }), render, cleanup };
    vi.mocked(loadPdf).mockResolvedValue({ getPage: async () => page } as unknown as PdfDocument);
    vi.stubGlobal('document', {
      createElement: () => {
        const canvas = { width: 0, height: 0, getContext: () => ({ fillRect: vi.fn() }), toBlob };
        canvases.push(canvas);
        return canvas;
      },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  function expectDisposed() {
    expect(canvases[0]).toMatchObject({ width: 0, height: 0 });
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(destroyPdf).toHaveBeenCalledTimes(1);
  }

  it('keeps an actively rendering canvas until cancellation settles, then releases it', async () => {
    const controller = new AbortController();
    const started = deferred<void>();
    const task = deferred<void>();
    const cancel = vi.fn();
    render.mockImplementationOnce(() => {
      started.resolve();
      return { promise: task.promise, cancel };
    });

    const result = run(controller.signal);
    await started.promise;
    controller.abort();
    expect(cancel).toHaveBeenCalledOnce();
    expect(canvases[0]).toMatchObject({ width: 30, height: 40 });
    task.reject(new Error('render interrupted'));
    await expect(result).rejects.toThrow('Conversion cancelled');
    expectDisposed();
    await expect(run()).resolves.toMatchObject({ isZip: false, pageCount: 1 });
  });

  it('discards the final encoded Blob when abort was delivered during toBlob', async () => {
    const controller = new AbortController();
    const encoder = deferred<BlobCallback>();
    toBlob.mockImplementationOnce((callback: BlobCallback) => encoder.resolve(callback));
    const read = vi.spyOn(blob, 'arrayBuffer');
    try {
      const result = run(controller.signal);
      const callback = await encoder.promise;
      controller.abort();
      expect(canvases[0]).toMatchObject({ width: 30, height: 40 });
      callback(blob);
      await expect(result).rejects.toThrow('Conversion cancelled');
      expect(read).not.toHaveBeenCalled();
      expectDisposed();
    } finally {
      read.mockRestore();
    }
  });

  it('discards bytes when cancelled during the final Blob read', async () => {
    const controller = new AbortController();
    const started = deferred<void>();
    const read = deferred<ArrayBuffer>();
    const reader = vi.spyOn(blob, 'arrayBuffer').mockImplementationOnce(() => {
      started.resolve();
      return read.promise;
    });
    try {
      const result = run(controller.signal);
      await started.promise;
      controller.abort();
      read.resolve(new ArrayBuffer(2));
      await expect(result).rejects.toThrow('Conversion cancelled');
      expectDisposed();
    } finally {
      reader.mockRestore();
    }
  });

  it.each(['render', 'encode', 'cap'] as const)('cleans up after a %s failure and can retry', async (stage) => {
    if (stage === 'render') render.mockImplementationOnce(() => ({ promise: Promise.reject(new Error('render error')) }));
    if (stage === 'encode') toBlob.mockImplementationOnce(() => { throw new Error('encode error'); });
    const result = renderPdfToImages(input, {
      ...options, pages: [1], maxCumulativeBytes: stage === 'cap' ? 1 : undefined,
    });
    await expect(result).rejects.toThrow(stage === 'cap' ? /memory safety threshold/ : stage + ' error');
    expectDisposed();
    await expect(run()).resolves.toMatchObject({ isZip: false, pageCount: 1 });
  });

  it('rejects cancellation delivered during document destruction before packaging', async () => {
    const controller = new AbortController();
    vi.mocked(destroyPdf).mockImplementationOnce(async () => {
      controller.abort();
      throw new Error('document cleanup error');
    });
    await expect(run(controller.signal)).rejects.toThrow('Conversion cancelled');
    expectDisposed();
  });

  it('does not encode an already cancelled canvas, including the Base64 fallback', async () => {
    const toDataURL = vi.fn();
    const signal = AbortSignal.abort();
    await expect(canvasToBytes({ toDataURL } as unknown as HTMLCanvasElement, 'image/png', undefined, signal))
      .rejects.toThrow('Conversion cancelled');
    expect(toDataURL).not.toHaveBeenCalled();
  });

  it('does not report page progress if cancellation arrives during the page yield', async () => {
    const controller = new AbortController();
    const onProgress = vi.fn();
    toBlob.mockImplementationOnce((callback: BlobCallback) => {
      callback(blob);
      setTimeout(() => controller.abort(), 0);
    });
    await expect(renderPdfToImages(input, {
      ...options, pages: [1], signal: controller.signal, onProgress,
    })).rejects.toThrow('Conversion cancelled');
    expect(onProgress).not.toHaveBeenCalled();
    expectDisposed();
  });

  it('keeps the processing error when page and document teardown also fail', async () => {
    toBlob.mockImplementationOnce(() => { throw new Error('encode error'); });
    cleanup.mockImplementationOnce(() => { throw new Error('page cleanup error'); });
    vi.mocked(destroyPdf).mockRejectedValueOnce(new Error('document cleanup error'));
    await expect(run()).rejects.toThrow('encode error');
    expectDisposed();
  });
});
