import { describe, expect, it, vi } from 'vitest';
import { imageTargetBytes } from './imageTargetSize';
import { executeBatchCompression, type ImageResult } from './batchCompress';
import type { ImageOnlyTargetResult } from './imageOnlyTarget';

const solve = vi.hoisted(() => vi.fn());
vi.mock('./imageOnlyTarget', () => ({ compressImageOnlyToTarget: solve }));

describe('image-only targets', () => {
  it.each([
    ['50', 'KB', 50000],
    ['50', 'KiB', 51200],
    ['2', 'MB', 2000000],
    ['2', 'MiB', 2097152],
    ['50.001', 'KB', 50001],
    ['0.000099', 'MiB', 103],
    ['50001', 'bytes', 50001],
    ['0.1', 'bytes', null],
    ['', 'KB', null],
    ['-10', 'KB', null],
    ['1e9', 'KB', null],
    ['0', 'MB', null],
    ['67108865', 'bytes', null],
    ['0.0000001', 'MB', null],
    ['64', 'MiB', 67108864],
  ] as const)('converts %s %s exactly', (value, unit, expected) => {
    expect(imageTargetBytes(value, unit)).toBe(expected);
  });
});

const files = ['one.pdf', 'broken.pdf', 'ONE.pdf'].map((name, i) => ({
  name,
  id: String(i),
  size: 1,
  bytes: Uint8Array.of(i),
}));
const options = { mode: 'target', imageOnly: { targetBytes: 50000 } } as const;
describe('image-only batch', () => {
  it('runs sequentially and keeps ZIP offsets without holding member copies', async () => {
    const state: Record<string, unknown> = {};
    let active = 0;
    const seen: number[] = [];
    solve.mockImplementation(async (bytes: Uint8Array, { targetBytes }) => {
      expect(active++).toBe(0);
      await new Promise((resolve) => setTimeout(resolve, 1));
      seen.push(bytes[0]);
      active--;
      expect(targetBytes).toBe(50000);
      if (bytes[0] === 1) throw Error('Bad file');
      return { outputBytes: bytes, actualBytes: bytes.length, targetMet: true };
    });
    const zip = await executeBatchCompression(files, options, {
      onExtraStateChange: (k, v) => {
        state[k] = v;
      },
    });
    expect(seen).toEqual([0, 1, 2]);
    const rows = state.imageResults as ImageResult[];
    expect(rows.map((r) => r.name)).toEqual(['image-only-one.pdf', 'image-only-ONE-2.pdf']);
    expect(rows.map((r) => zip[r.offset])).toEqual([0, 2]);
    expect(rows[0]).not.toHaveProperty('outputBytes');
    expect(state.batchStats).toMatchObject({
      failureCount: 1,
      failures: [{ fileName: 'broken.pdf', reason: 'Bad file' }],
    });
  });

  it('publishes nothing after cancellation or an aggregate memory failure', async () => {
    const controller = new AbortController();
    const publish = vi.fn();
    solve.mockImplementationOnce(() => {
      controller.abort();
      return { outputBytes: Uint8Array.of(1) };
    });
    await expect(
      executeBatchCompression(files, options, {
        signal: controller.signal,
        onExtraStateChange: publish,
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    solve.mockResolvedValue({ outputBytes: { length: 33 * 1024 * 1024 } } as ImageOnlyTargetResult);
    await expect(
      executeBatchCompression(files, options, { onExtraStateChange: publish })
    ).rejects.toThrow(/64 MiB/);
    expect(publish).not.toHaveBeenCalled();
  });
});
