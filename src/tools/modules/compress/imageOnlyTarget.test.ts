import { afterEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { destroyPdf, loadPdf, type PdfDocument } from '../../../viewer/renderPage';
import * as core from '../../../core/image-only';
import * as renderer from '../pdfToImages/renderer';
import { compressImageOnlyToTarget as solve } from './imageOnlyTarget';

vi.mock('../../../viewer/renderPage', () => ({ loadPdf: vi.fn(), destroyPdf: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

async function setup(lengths: number[], count = 1, side = 400) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i++) doc.addPage([side, side]);
  const input = await doc.save();
  vi.mocked(loadPdf).mockResolvedValue({ numPages: count } as PdfDocument);
  const render = vi
    .spyOn(renderer, 'renderPageImage')
    .mockImplementation(async (_doc, pageNumber) => ({
      width: side,
      height: side,
      bytes: new Uint8Array(10000 * pageNumber),
    }));
  vi.spyOn(core, 'appendImageOnlyPage').mockResolvedValue(undefined);
  let i = 0;
  const save = vi.spyOn(PDFDocument.prototype, 'save').mockImplementation(async () => {
    if (i >= lengths.length) throw Error('Unexpected extra serialization');
    return new Uint8Array(lengths[i++]).fill(i);
  });
  return { input, render, save };
}

describe('adaptive image-only', () => {
  it.each([0, -1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid byte target %s',
    async (targetBytes) => {
      await expect(solve(new Uint8Array(), { targetBytes })).rejects.toThrow(/integer/);
      expect(loadPdf).not.toHaveBeenCalled();
    }
  );

  it('uses measured one-bit sizes for the last attempt without a JPEG quality setting', async () => {
    const { input, render } = await setup([208717, 55494, 100000]);
    const result = await solve(input, { targetBytes: 100000, color: 'monochrome' });
    expect(result).toMatchObject({ attempts: 3, actualBytes: 100000, targetMet: true });
    expect(result.jpegQuality).toBeUndefined();
    expect(result.dpi).toBeGreaterThan(90);
    expect(result.dpi).toBeLessThan(144);
    expect(render.mock.calls.every((call) => typeof call[3]?.encode === 'function')).toBe(true);
  });

  it('rejects malformed input before opening a renderer', async () => {
    await expect(solve(new Uint8Array([1, 2, 3]), { targetBytes: 50000 })).rejects.toThrow(
      /invalid/
    );
    expect(loadPdf).not.toHaveBeenCalled();
  });

  it.each([50000, 51200, 12345])('uses exactly %i bytes, inclusive', async (targetBytes) => {
    const { input } = await setup([targetBytes]);
    const result = await solve(input, { targetBytes });
    expect(result).toMatchObject({
      originalBytes: input.length,
      actualBytes: targetBytes,
      targetBytes,
      targetMet: true,
      smallerThanOriginal: false,
      dpi: 144,
      jpegQuality: 0.72,
      attempts: 1,
      stopReason: 'highest-quality',
    });
    expect(result.warnings.join(' ')).toMatch(/already meets.*No size reduction/);
  });

  it('keeps the highest quality fit when higher quality unexpectedly costs fewer bytes', async () => {
    const { input, render } = await setup([11001, 9000, 8500]);
    const result = await solve(input, { targetBytes: 11000 });
    expect(result.targetMet).toBe(true);
    expect(result.attempts).toBe(3);
    expect(result.outputBytes[0]).toBe(3);
    expect(render.mock.calls[2][2].scale).toBeGreaterThan(render.mock.calls[1][2].scale);
    expect(result.actualBytes).toBe(result.outputBytes.length);
    expect(loadPdf).toHaveBeenCalledOnce();
    expect(destroyPdf).toHaveBeenCalledOnce();
  });

  it('retains the prior fit after an overshoot', async () => {
    const { input } = await setup([12000, 8500, 11001]);
    const result = await solve(input, { targetBytes: 11000 });
    expect(result.outputBytes[0]).toBe(2);
    expect(result.actualBytes).toBe(8500);
  });

  it('keeps the smallest miss if a lower setting produces a larger file', async () => {
    const { input, render } = await setup([13000, 11001, 12000]);
    const result = await solve(input, { targetBytes: 11000 });
    expect(result).toMatchObject({
      actualBytes: 11001,
      targetMet: false,
      attempts: 3,
      smallerThanOriginal: false,
    });
    expect(result.excessBytes).toBe(1);
    expect(render.mock.calls[2][2].scale).toBeLessThan(render.mock.calls[1][2].scale);
    expect(result.warnings.join(' ')).toContain('Target missed');
  });

  it.each([true, false, 'true'])(
    'requires explicit boolean consent for extreme settings (%s)',
    async (allowExtreme) => {
      const { input } = await setup([11000, 8000]);
      const result = await solve(input, { targetBytes: 1, allowExtreme: allowExtreme as boolean });
      expect(result).toMatchObject({
        dpi: allowExtreme === true ? 72 : 90,
        jpegQuality: allowExtreme === true ? 0.3 : 0.35,
        targetMet: false,
        stopReason: 'quality-floor',
      });
      expect(result.outputBytes).not.toBe(input);
    }
  );

  it('samples only the first, middle and last pages and reuses one document', async () => {
    const { input, render } = await setup([300000], 7);
    const result = await solve(input, { targetBytes: 500000 });
    expect(result.sampledPages).toEqual([1, 4, 7]);
    expect(render.mock.calls.map((c) => c[1])).toEqual([1, 4, 7, 2, 3, 5, 6]);
    expect(loadPdf).toHaveBeenCalledOnce();
    expect(destroyPdf).toHaveBeenCalledOnce();
  });

  it('reuses matching floor samples but samples mixed page sizes at full detail', async () => {
    const { input, render } = await setup([110000], 4);
    const result = await solve(input, { targetBytes: 1000 });
    expect(result.dpi).toBe(90);
    expect(render).toHaveBeenCalledTimes(4);
    const pages = await core.inspectImageOnlySource(input);
    pages[1].crop[2] /= 2;
    vi.spyOn(core, 'inspectImageOnlySource').mockResolvedValue(pages);
    vi.mocked(PDFDocument.prototype.save).mockResolvedValue(new Uint8Array(110000));
    render.mockClear();
    await solve(input, { targetBytes: 1000 });
    expect(render.mock.calls[0][2].scale).toBe(2);
    expect(render).toHaveBeenCalledTimes(7);
  });

  it('bounds cumulative pixels and fails safely before a first complete result', async () => {
    const { input, save } = await setup([], 50, 1000);
    await expect(solve(input, { targetBytes: 100000000 })).rejects.toThrow(/budget/);
    expect(save).not.toHaveBeenCalled();
    expect(destroyPdf).toHaveBeenCalledOnce();
  });

  it('never retries below the minimum renderable viewport', async () => {
    const { input, render } = await setup([13000], 1, 0.5);
    const result = await solve(input, { targetBytes: 1 });
    expect(result).toMatchObject({ dpi: 144, targetMet: false, stopReason: 'quality-floor' });
    expect(render).toHaveBeenCalledOnce();
  });

  it('subtracts measured overhead before predicting the next JPEG budget', async () => {
    const { input, render } = await setup([20000, 14999]);
    const result = await solve(input, { targetBytes: 15000 });
    // 10,000 bytes of JPEG and 10,000 of overhead leave 5,000 for the next JPEG.
    expect(result.stopReason).toBe('close-fit');
    expect(render.mock.calls[1][2].scale * 72).toBeLessThan(115);
  });

  it('rejects pages that exceed the canvas limit at every allowed DPI', async () => {
    const { input, render } = await setup([], 1, 2000);
    await expect(solve(input, { targetBytes: 50000 })).rejects.toThrow(/canvas/);
    expect(render).not.toHaveBeenCalled();
  });

  it('discards a late result if aborted during the final save', async () => {
    const { input, save } = await setup([]);
    const controller = new AbortController();
    save.mockImplementationOnce(async () => {
      controller.abort();
      return new Uint8Array(20);
    });
    await expect(
      solve(input, { targetBytes: 50000, signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(destroyPdf).toHaveBeenCalledOnce();
  });

  it('uses measured container bytes and preserves detail after two misses', async () => {
    const { input, render } = await setup([264565, 205000, 193744]);
    for (const length of [263601, 204036, 192780]) {
      render.mockResolvedValueOnce({ width: 800, height: 800, bytes: new Uint8Array(length) });
    }
    const result = await solve(input, { targetBytes: 200000 });
    expect(result).toMatchObject({
      targetMet: true,
      actualBytes: 193744,
      excessBytes: 0,
      attempts: 3,
    });
    expect(result.dpi).toBeGreaterThan(120);
    expect(result.jpegQuality).toBeGreaterThan(0.55);
    expect(result.dpi).toBeLessThan(render.mock.calls[1][2].scale * 72);
  });

  it('stops between adjacent tested settings and keeps the fit', async () => {
    const { input } = await setup([11001, 9000], 1, 1570);
    const result = await solve(input, { targetBytes: 11000 });
    expect(result).toMatchObject({ attempts: 2, actualBytes: 9000, stopReason: 'stalled' });
  });

  it('honors a one-byte margin without rounding the target', async () => {
    const { input } = await setup([49999]);
    expect(await solve(input, { targetBytes: 50000 })).toMatchObject({
      targetMet: true,
      excessBytes: 0,
      attempts: 1,
    });
  });

  it('returns only the completed candidate if the next pass exceeds memory', async () => {
    const { input, render, save } = await setup([13000]);
    render
      .mockResolvedValueOnce({ width: 800, height: 800, bytes: new Uint8Array(12000) })
      .mockResolvedValueOnce({ width: 800, height: 800, bytes: new Uint8Array(48 * 1024 * 1024) });
    const result = await solve(input, { targetBytes: 11000 });
    expect(result).toMatchObject({
      attempts: 1,
      stopReason: 'resource-limit',
      actualBytes: 13000,
      targetMet: false,
    });
    expect(result.warnings.join(' ')).toContain('memory budget');
    expect(save).toHaveBeenCalledOnce();
    expect(destroyPdf).toHaveBeenCalledOnce();
  });

  it('applies a shared deadline to sampling and passes', async () => {
    const { input, save } = await setup([], 4);
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    await expect(
      solve(input, {
        targetBytes: 50000,
        onProgress({ stage }) {
          if (stage === 'sampling') clock.mockReturnValue(180000);
        },
      })
    ).rejects.toThrow(/budget/);
    expect(save).not.toHaveBeenCalled();
    expect(destroyPdf).toHaveBeenCalledOnce();
  });

  it('propagates page failures on retry instead of returning a previous output', async () => {
    const { input, render } = await setup([13000]);
    render
      .mockResolvedValueOnce({ width: 800, height: 800, bytes: new Uint8Array(12000) })
      .mockRejectedValueOnce(new Error('page failed'));
    await expect(solve(input, { targetBytes: 11000 })).rejects.toThrow('page failed');
    expect(destroyPdf).toHaveBeenCalledOnce();
  });
});
