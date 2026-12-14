import { describe, expect, it, vi } from 'vitest';
import { encodeMonochrome, packMonochrome } from './monochrome';

function pixels(width: number, values: number[]) {
  return {
    width,
    height: values.length / width,
    data: new Uint8ClampedArray(values.flatMap((v) => [v, v, v, 255])),
  };
}

describe('one-bit DeviceGray', () => {
  it.each([1, 7, 8, 9, 15, 16, 17])(
    'packs white first, black second with zero padding at width %i',
    async (width) => {
      const page = pixels(width, [...Array(width).fill(255), ...Array(width).fill(0)]);
      const bytes = await packMonochrome(page, 144);
      const stride = Math.ceil(width / 8);
      expect(bytes).toHaveLength(2 * stride);
      for (let x = 0; x < stride * 8; x++) {
        expect(Boolean(bytes[x >> 3] & (128 >> (x % 8)))).toBe(x < width);
        expect(bytes[stride + (x >> 3)]).toBe(0);
      }
    }
  );

  it('composites transparent black on white and preserves dark interiors', async () => {
    const page = pixels(9, Array(9).fill(0));
    page.data[3] = 0;
    page.data[4 * 6 + 3] = 0;
    page.data[4 * 8 + 3] = 0;
    expect(await packMonochrome(page, 90)).toEqual(new Uint8Array([130, 128]));
  });

  it('matches a direct local mean at clipped edges and across a shadow with faint strokes', async () => {
    const width = 53,
      height = 61,
      radius = 9;
    const values = Array.from(
      { length: width * height },
      (_, i) => 138 + 2 * (i % width) - (i % width === 17 || Math.floor(i / width) === 30 ? 32 : 0)
    );
    const expected = new Uint8Array(7 * height);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        let sum = 0,
          count = 0;
        for (let row = Math.max(0, y - radius); row <= Math.min(height - 1, y + radius); row++) {
          for (let col = Math.max(0, x - radius); col <= Math.min(width - 1, x + radius); col++) {
            sum += values[row * width + col];
            count++;
          }
        }
        const value = values[y * width + x];
        if (value >= 110 && value + 16 >= sum / count) expected[7 * y + (x >> 3)] |= 128 >> (x % 8);
      }
    const actual = await packMonochrome(pixels(width, values), 72);
    expect(actual).toEqual(expected);
    expect(actual[7 * 30]).toBe(0);
    expect(actual[7 * 10 + 2]).toBe(0xbf);
  });

  it('honors cancellation during packing and after synchronous Flate', async () => {
    const clock = vi.spyOn(performance, 'now');
    try {
      for (const delay of [10, 0]) {
        clock.mockReturnValueOnce(0).mockReturnValue(delay);
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 0);
        const page = { ...pixels(8, Array(8).fill(255)), colorSpace: 'srgb' as const };
        await expect(encodeMonochrome(page, 144, controller.signal)).rejects.toMatchObject({
          name: 'AbortError',
        });
      }
    } finally {
      clock.mockRestore();
    }
  });
});
