import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compressPdf } from './compress';

async function createTextPdf(pageCount: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let index = 0; index < pageCount; index++) {
    doc.addPage().drawText(`Synthetic scheduling sample page ${index + 1}`);
  }
  return doc.save();
}

describe('compression object-loop scheduling', () => {
  afterEach(() => vi.restoreAllMocks());

  it('avoids scheduling a timer per indirect object on the signal-free worker path', async () => {
    const input = await createTextPdf(60);
    const timer = vi.spyOn(globalThis, 'setTimeout');

    const output = await compressPdf(input, { preset: 'balanced' });

    // pdf-lib can still schedule its own parse/save yields.
    expect(timer.mock.calls.length).toBeLessThan(60);
    expect((await PDFDocument.load(output)).getPageCount()).toBe(60);
  });

  it('delivers a timer-triggered abort in the fallback object loop before saving', async () => {
    const input = await createTextPdf(60);
    const controller = new AbortController();
    const reason = new DOMException('Cancel from the event loop', 'AbortError');
    const load = PDFDocument.load.bind(PDFDocument);
    let loads = 0;
    let objectsVisited = 0;
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    let cancelTimer: ReturnType<typeof setTimeout> | undefined;

    vi.spyOn(PDFDocument, 'load').mockImplementation(async (...args) => {
      const doc = await load(...args);
      // Validation and analysis load first. Instrument only the compression pass.
      if (++loads === 3) {
        const enumerate = doc.context.enumerateIndirectObjects.bind(doc.context);
        let enumerations = 0;
        vi.spyOn(doc.context, 'enumerateIndirectObjects').mockImplementation(() => {
          const objects = enumerate();
          if (++enumerations === 2) {
            const iterate = objects[Symbol.iterator].bind(objects);
            vi.spyOn(objects, Symbol.iterator).mockImplementation(function* () {
              for (const object of { [Symbol.iterator]: iterate }) {
                if (++objectsVisited === 10) {
                  cancelTimer = setTimeout(() => controller.abort(reason), 0);
                  now = 9;
                }
                yield object;
              }
              return undefined;
            });
          }
          return objects;
        });
      }
      return doc;
    });
    const save = vi.spyOn(PDFDocument.prototype, 'save');

    try {
      await expect(compressPdf(input, { preset: 'balanced' }, controller.signal)).rejects.toBe(reason);
      expect(objectsVisited).toBe(10);
      expect(save).not.toHaveBeenCalled();
    } finally {
      clearTimeout(cancelTimer);
    }
  });
});
