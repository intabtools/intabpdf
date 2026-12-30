import { PDFDocument } from 'pdf-lib';
import { afterEach, expect, it, vi } from 'vitest';
import type { CompositionRequest } from '../composition/export';
import { pdfProcessingService as service } from './service';

async function fixture(): Promise<CompositionRequest> {
  const doc = await PDFDocument.create();
  doc.addPage([200, 400]).drawText('Original', { x: 20, y: 330 });
  const regions = [0, 1, 2, 3].map((i) => ({
    page: 0,
    id: String(i),
    box: { left: 0, bottom: i * 100, right: 200, top: (i + 1) * 100 },
  }));
  const placements = regions.map(({ id }, i) => ({
    region: id,
    x: 0,
    y: i * 100,
    scale: 1,
    rotation: 0 as const,
  }));
  return {
    buffer: await doc.save(),
    sourceId: 'input',
    plan: {
      sourceId: 'input',
      regions,
      sheets: [{ id: 's', kind: 'composed', width: 200, height: 400, placements }],
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('yields during fallback embedding and aborts before processing the next region', async () => {
  vi.stubGlobal('Worker', undefined);
  const request = await fixture();
  const original = structuredClone(request);
  const controller = new AbortController();
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  const embed = PDFDocument.prototype.embedPage;
  const draws = vi.spyOn(PDFDocument.prototype, 'embedPage').mockImplementationOnce(function (
    this: PDFDocument,
    ...args
  ) {
    setTimeout(() => controller.abort(), 0);
    now.mockReturnValue(20);
    return embed.apply(this, args);
  });
  await expect(service.execute('compose', request, { signal: controller.signal })).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(draws).toHaveBeenCalledTimes(1);
  expect(request).toEqual(original);
  now.mockRestore();
  const retry = await service.execute('compose', request);
  expect(draws).toHaveBeenCalledTimes(5);
  expect((await PDFDocument.load(retry)).getPageCount()).toBe(1);
});

it('settles a fallback timeout before the queued retry and propagates actionable failures', async () => {
  vi.stubGlobal('Worker', undefined);
  const request = await fixture();
  const original = structuredClone(request);
  const embed = PDFDocument.prototype.embedPage;
  vi.spyOn(performance, 'now').mockReturnValue(0);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const draws = vi.spyOn(PDFDocument.prototype, 'embedPage').mockImplementationOnce(function (
    this: PDFDocument,
    ...args
  ) {
    vi.advanceTimersByTime(10);
    vi.useRealTimers();
    return embed.apply(this, args);
  });
  const timed = service.execute('compose', request, { timeoutMs: 10 });
  const retry = service.execute('compose', request);
  await expect(timed).rejects.toMatchObject({ name: 'TimeoutError' });
  expect((await PDFDocument.load(await retry)).getPageCount()).toBe(1);
  expect(draws).toHaveBeenCalledTimes(5);
  await expect(service.execute('compose', { ...request, buffer: new Uint8Array() })).rejects.toThrow(
    /non-empty PDF/,
  );
  await expect(service.execute('compose', { ...request, sourceId: 'other' })).rejects.toThrow(
    /source does not match/,
  );
  expect(request).toEqual(original);
});

it('services cancellation timers even when scheduler continuations always run first', async () => {
  vi.stubGlobal('Worker', undefined);
  const request = await fixture();
  await service.execute('compose', request);
  const controller = new AbortController();
  let time = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => (time += 10));
  vi.stubGlobal('scheduler', { yield: vi.fn().mockResolvedValue(undefined) });
  const draws = vi.spyOn(PDFDocument.prototype, 'embedPage');
  setTimeout(() => controller.abort(), 0);
  await expect(service.execute('compose', request, { signal: controller.signal })).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(draws.mock.calls.length).toBeLessThan(4);
});
