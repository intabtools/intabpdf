import { describe, expect, it, vi } from 'vitest';
import { executeBatchCompression, type ImageResult } from './batchCompress';

const mockManualBytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]); // %PDF-1.7
const compressImageOnly = vi.fn(async () => mockManualBytes);
const compressImageOnlyToTarget = vi.fn(async () => ({
  outputBytes: mockManualBytes,
  actualBytes: mockManualBytes.length,
  originalBytes: 100,
  targetBytes: 50,
  targetMet: true,
  smallerThanOriginal: true,
  dpi: 150,
  jpegQuality: 0.72,
  warnings: ['warning'],
}));

vi.mock('./imageOnly', () => ({
  compressImageOnly: (...args: unknown[]) => compressImageOnly(...(args as [])),
}));
vi.mock('./imageOnlyTarget', () => ({
  compressImageOnlyToTarget: (...args: unknown[]) => compressImageOnlyToTarget(...(args as [])),
}));

describe('Manual image-only compression batch routing', () => {
  it('passes exact DPI and JPEG quality directly and bypasses target-size search', async () => {
    compressImageOnly.mockClear();
    compressImageOnlyToTarget.mockClear();
    const input = new Uint8Array([1, 2, 3, 4]);
    const snapshot = input.slice();
    let capturedResults: ImageResult[] | undefined;

    await executeBatchCompression(
      [{ id: '1', name: 'sample.pdf', size: 1000, bytes: input }],
      {
        mode: 'target',
        imageOnly: { manual: true, dpi: 200, jpegQuality: 0.65, color: 'color' },
      },
      {
        onExtraStateChange(key, value) {
          if (key === 'imageResults') capturedResults = value as ImageResult[];
        },
      }
    );

    expect(compressImageOnlyToTarget).not.toHaveBeenCalled();
    expect(compressImageOnly).toHaveBeenCalledTimes(1);
    expect(compressImageOnly).toHaveBeenCalledWith(
      input,
      expect.objectContaining({ dpi: 200, jpegQuality: 0.65, color: 'color' })
    );
    expect(capturedResults).toHaveLength(1);
    expect(capturedResults![0].targetBytes).toBeUndefined();
    expect(capturedResults![0].targetMet).toBeUndefined();
    expect(capturedResults![0].dpi).toBe(200);
    expect(capturedResults![0].jpegQuality).toBe(0.65);
    expect(capturedResults![0].actualBytes).toBe(mockManualBytes.length);
    expect(capturedResults![0].originalBytes).toBe(1000);
    expect(capturedResults![0].smallerThanOriginal).toBe(true);
    expect(input).toEqual(snapshot);
  });

  it('ignores JPEG quality in monochrome mode and warns when output grows larger', async () => {
    compressImageOnly.mockClear();
    compressImageOnlyToTarget.mockClear();
    let capturedResults: ImageResult[] | undefined;

    await executeBatchCompression(
      [{ id: '2', name: 'tiny.pdf', size: 4, bytes: new Uint8Array([1, 2, 3, 4]) }],
      {
        mode: 'target',
        imageOnly: { manual: true, dpi: 150, jpegQuality: 0.85, color: 'monochrome' },
      },
      {
        onExtraStateChange(key, value) {
          if (key === 'imageResults') capturedResults = value as ImageResult[];
        },
      }
    );

    expect(compressImageOnlyToTarget).not.toHaveBeenCalled();
    expect(compressImageOnly).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      expect.objectContaining({ dpi: 150, jpegQuality: undefined, color: 'monochrome' })
    );
    expect(capturedResults![0].jpegQuality).toBeUndefined();
    expect(capturedResults![0].smallerThanOriginal).toBe(false);
    expect(capturedResults![0].warnings.join(' ')).toMatch(/larger than the original/i);
  });
});
