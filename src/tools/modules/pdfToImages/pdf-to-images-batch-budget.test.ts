import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createZip, crc32 } from '../../../core/zip';
import { destroyPdf, loadPdf, type PdfDocument } from '../../../viewer/renderPage';
import { BatchLimitError, executeBatchOperation } from '../../batchOperation';
import type { StagedFile } from '../../types';
import { convertPdfBatchToImages } from './batch';
import { renderPdfToImages } from './renderer';

vi.mock('../../../viewer/renderPage', () => ({
  loadPdf: vi.fn(),
  destroyPdf: vi.fn(),
}));

interface ParsedZipEntry {
  name: string;
  crc: number;
  bytes: Uint8Array;
}

function parseStoredZipEntries(zip: Uint8Array): ParsedZipEntry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const decoder = new TextDecoder();
  const entries: ParsedZipEntry[] = [];
  let offset = 0;

  while (view.getUint32(offset, true) === 0x04034b50) {
    const crc = view.getUint32(offset + 14, true);
    const size = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = decoder.decode(zip.subarray(nameStart, nameStart + nameLen));
    const bytes = zip.subarray(dataStart, dataStart + size);
    entries.push({ name, crc, bytes });
    offset = dataStart + size;
  }

  expect(view.getUint32(offset, true)).toBe(0x02014b50);
  return entries;
}

function stagedPdf(id: string, name: string, pageCount: number, bytePayloadSize: number): StagedFile {
  // Encode synthetic pageCount and per-page payload size in the first two bytes so mocks stay zero-overhead.
  return {
    id,
    name,
    size: 2,
    bytes: new Uint8Array([pageCount, bytePayloadSize]),
  };
}

describe('PDF-to-images aggregate batch memory and ZIP entry safeguards', () => {
  let canvases: { width: number; height: number }[];
  let pageCleanup: ReturnType<typeof vi.fn>;
  let renderedPages: { pdfIdx: number; pageNum: number }[];

  beforeEach(() => {
    vi.resetAllMocks();
    canvases = [];
    pageCleanup = vi.fn();
    renderedPages = [];
    vi.mocked(destroyPdf).mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function installSizedBlobs(sizesByPdfIndex: number[]) {
    let activePdfIdx = 0;
    let activePageNum = 0;
    vi.mocked(loadPdf).mockImplementation(async (bytes) => {
      if (bytes.byteLength > 2 && bytes[0] === 0x00) {
        throw new Error('Corrupt PDF input');
      }
      const pdfIdx = ++activePdfIdx;
      const pageCount = bytes[0];
      const isOversize = bytes[1] === 255;
      return {
        numPages: pageCount,
        getPage: async (pageNum: number) => ({
          getViewport: () => ({
            width: isOversize ? 6000 : 10,
            height: isOversize ? 6000 : 10,
          }),
          render: () => {
            activePageNum = pageNum;
            renderedPages.push({ pdfIdx, pageNum });
            return { promise: Promise.resolve(), cancel: vi.fn() };
          },
          cleanup: pageCleanup,
        }),
      } as unknown as PdfDocument;
    });

    vi.stubGlobal('document', {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({ fillRect: vi.fn() }),
          toBlob: (cb: BlobCallback) => {
            const size = sizesByPdfIndex[activePdfIdx - 1] ?? 10;
            const data = new Uint8Array(size).fill((activePdfIdx * 13 + activePageNum) & 0xff);
            cb(new Blob([data], { type: 'image/png' }));
          },
        };
        canvases.push(canvas);
        return canvas;
      },
    });
  }

  it('rejects multi-PDF batches where each PDF fits individually but combined output exceeds budget', async () => {
    // PDF 1 emits 2 * 35 = 70 bytes; PDF 2 emits 3 * 20 = 60 bytes (<= 100 each, 130 > 100 combined).
    installSizedBlobs([35, 20, 20]);

    const files = [
      stagedPdf('1', 'first.pdf', 2, 35),
      stagedPdf('2', 'second.pdf', 3, 20),
      stagedPdf('3', 'third.pdf', 2, 20),
    ];

    const promise = convertPdfBatchToImages({
      stagedFiles: files,
      format: 'png',
      scale: 1,
      pageSelectionMode: 'all',
      rangeInput: '',
      maxCumulativeBytes: 100,
      getPageCount: async (bytes) => bytes[0],
    });

    await expect(promise).rejects.toThrow(BatchLimitError);
    await expect(promise).rejects.toThrow(/100 bytes.*lower resolution.*JPEG.*smaller batches/i);

    // PDF 2 page 1 succeeds (70 + 20 = 90 <= 100), page 2 overflows (90 + 20 = 110 > 100); page 3 & PDF 3 never run.
    expect(renderedPages).toEqual([
      { pdfIdx: 1, pageNum: 1 },
      { pdfIdx: 1, pageNum: 2 },
      { pdfIdx: 2, pageNum: 1 },
      { pdfIdx: 2, pageNum: 2 },
    ]);
    expect(canvases.every((c) => c.width === 0 && c.height === 0)).toBe(true);
    expect(pageCleanup).toHaveBeenCalledTimes(4);
    expect(destroyPdf).toHaveBeenCalledTimes(2);
  });

  it('succeeds at the exact aggregate budget boundary and rejects immediately if another PDF remains', async () => {
    // Two PDFs totaling exactly 2 * 25 + 2 * 25 = 100 bytes === maxCumulativeBytes (100).
    installSizedBlobs([25, 25]);
    const exactFiles = [
      stagedPdf('1', 'part1.pdf', 2, 25),
      stagedPdf('2', 'part2.pdf', 2, 25),
    ];

    const exactResult = await convertPdfBatchToImages({
      stagedFiles: exactFiles,
      format: 'png',
      scale: 1,
      pageSelectionMode: 'all',
      rangeInput: '',
      maxCumulativeBytes: 100,
      getPageCount: async (bytes) => bytes[0],
    });

    expect(exactResult.imageCount).toBe(4);
    const parsed = parseStoredZipEntries(exactResult.zipBytes);
    expect(parsed.map((e) => e.name)).toEqual([
      'part1-page-001.png',
      'part1-page-002.png',
      'part2-page-001.png',
      'part2-page-002.png',
    ]);

    // Adding a third valid PDF when 100/100 bytes are already used halts before loadPdf on file 3.
    vi.mocked(loadPdf).mockClear();
    renderedPages = [];
    installSizedBlobs([25, 25, 25]);
    const overflowFiles = [
      stagedPdf('1', 'part1.pdf', 2, 25),
      stagedPdf('2', 'part2.pdf', 2, 25),
      stagedPdf('3', 'part3.pdf', 1, 25),
    ];

    await expect(
      convertPdfBatchToImages({
        stagedFiles: overflowFiles,
        format: 'png',
        scale: 1,
        pageSelectionMode: 'all',
        rangeInput: '',
        maxCumulativeBytes: 100,
        getPageCount: async (bytes) => bytes[0],
      })
    ).rejects.toThrow(BatchLimitError);
    expect(loadPdf).toHaveBeenCalledTimes(2);
  });

  it('enforces aggregate ZIP entry-count limit before rendering overflowing PDFs', async () => {
    installSizedBlobs([10, 10, 10]);

    // Single PDF exceeding maxZipEntries rejects before loading PDF.js
    await expect(
      renderPdfToImages(new Uint8Array([4, 10]), {
        format: 'png',
        scale: 1,
        pages: [1, 2, 3, 4],
        maxZipEntries: 3,
      })
    ).rejects.toThrow(/maximum ZIP entry count \(3 entries\)/i);
    expect(loadPdf).not.toHaveBeenCalled();

    // Multi-PDF batch: file 1 (2 pages) fits under limit 3, file 2 (2 pages) pushes to 4 > 3
    const files = [
      stagedPdf('1', 'a.pdf', 2, 10),
      stagedPdf('2', 'b.pdf', 2, 10),
      stagedPdf('3', 'c.pdf', 1, 10),
    ];

    await expect(
      convertPdfBatchToImages({
        stagedFiles: files,
        format: 'png',
        scale: 1,
        pageSelectionMode: 'all',
        rangeInput: '',
        maxZipEntries: 3,
        getPageCount: async (bytes) => bytes[0],
      })
    ).rejects.toThrow(/maximum ZIP entry count \(3 entries\)/i);

    // Only file 1 was loaded and rendered; file 2 was rejected on page count before loadPdf.
    expect(loadPdf).toHaveBeenCalledTimes(1);
    expect(renderedPages).toEqual([
      { pdfIdx: 1, pageNum: 1 },
      { pdfIdx: 1, pageNum: 2 },
    ]);
  });

  it('halts remaining work and cleans up resources on cancellation during a multi-PDF batch', async () => {
    installSizedBlobs([20, 20, 20]);
    const controller = new AbortController();
    const files = [
      stagedPdf('1', 'one.pdf', 2, 20),
      stagedPdf('2', 'two.pdf', 2, 20),
      stagedPdf('3', 'three.pdf', 2, 20),
    ];

    const promise = convertPdfBatchToImages({
      stagedFiles: files,
      format: 'png',
      scale: 1,
      pageSelectionMode: 'all',
      rangeInput: '',
      signal: controller.signal,
      getPageCount: async (bytes) => bytes[0],
      updateMessage: (msg) => {
        if (msg.includes('[2/3]') && msg.includes('page 1 of 2')) {
          controller.abort();
        }
      },
    });

    await expect(promise).rejects.toThrow(/cancel/i);
    expect(loadPdf).toHaveBeenCalledTimes(2);
    expect(canvases.every((c) => c.width === 0 && c.height === 0)).toBe(true);
    expect(destroyPdf).toHaveBeenCalledTimes(2);
  });

  it('preserves partial-failure isolation for corrupt or 25 MP PDFs while keeping valid ZIP bytes, order, and CRCs', async () => {
    installSizedBlobs([30, 30, 30]);
    const extraStates: Record<string, unknown> = {};

    const files: StagedFile[] = [
      stagedPdf('1', 'doc.pdf', 2, 30),
      { id: '2', name: 'corrupt.pdf', size: 3, bytes: new Uint8Array([0x00, 1, 2]) },
      stagedPdf('3', 'oversize.pdf', 1, 255),
      stagedPdf('4', 'Doc.pdf', 2, 30),
    ];

    const res = await convertPdfBatchToImages({
      stagedFiles: files,
      format: 'png',
      scale: 1,
      pageSelectionMode: 'all',
      rangeInput: '',
      maxCumulativeBytes: 200,
      getPageCount: async (bytes) => {
        if (bytes[0] === 0x00) throw new Error('Corrupt PDF header');
        return bytes[0];
      },
      onExtraStateChange: (k, v) => {
        extraStates[k] = v;
      },
    });

    expect(res.imageCount).toBe(4);
    expect(extraStates.batchStats).toMatchObject({
      total: 4,
      successCount: 2,
      failureCount: 2,
    });

    const parsed = parseStoredZipEntries(res.zipBytes);
    expect(parsed.map((e) => e.name)).toEqual([
      'doc-page-001.png',
      'doc-page-002.png',
      'Doc-page-001-2.png',
      'Doc-page-002-2.png',
    ]);
    for (const entry of parsed) {
      expect(entry.crc).toBe(crc32(entry.bytes));
    }

    // Verify exact byte-for-byte ZIP compatibility with createZip directly.
    const expectedZip = createZip(parsed.map((e) => ({ name: e.name, bytes: e.bytes })));
    expect(res.zipBytes).toEqual(expectedZip);
  });

  it('preserves single-file single-page PNG output and multi-page ZIP output', async () => {
    installSizedBlobs([24]);
    const singlePage = await renderPdfToImages(new Uint8Array([1, 24]), {
      format: 'png',
      scale: 1,
      pages: [1],
    });
    expect(singlePage.isZip).toBe(false);
    expect(singlePage.outputExtension).toBe('.png');
    expect(singlePage.outputBytes.byteLength).toBe(24);

    installSizedBlobs([24]);
    const multiPage = await renderPdfToImages(new Uint8Array([2, 24]), {
      format: 'png',
      scale: 1,
      pages: [1, 2],
    });
    expect(multiPage.isZip).toBe(true);
    expect(multiPage.outputExtension).toBe('.zip');
    const entries = parseStoredZipEntries(multiPage.outputBytes);
    expect(entries.map((e) => e.name)).toEqual(['page-001.png', 'page-002.png']);
    for (const entry of entries) {
      expect(entry.crc).toBe(crc32(entry.bytes));
    }
  });

  it('also rejects aggregate ZIP entry count inside executeBatchOperation before createZip', async () => {
    await expect(
      executeBatchOperation({
        actionVerb: 'Testing',
        stagedFiles: [stagedPdf('1', 'one.pdf', 1, 1)],
        processFile: async () =>
          Array.from({ length: 65536 }, (_, i) => ({
            name: `item-${i}.bin`,
            bytes: new Uint8Array(0),
          })),
      })
    ).rejects.toThrow(BatchLimitError);
  });
});
