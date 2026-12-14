import { PDFContext } from 'pdf-lib';

// The caller owns this temporary canvas readback. Reuse its prefix for luminance.
// The PDF uses DeviceGray's default polarity (0 black, 1 white), MSB first per row.
export async function packMonochrome(
  { data, width, height }: Pick<ImageData, 'data' | 'width' | 'height'>,
  dpi: number,
  signal?: AbortSignal
): Promise<Uint8Array> {
  signal?.throwIfAborted();
  const stride = Math.ceil(width / 8);
  const packed = new Uint8Array(stride * height);
  const columns = new Uint32Array(width);
  // A quarter-inch window tracks broad shadows without following individual strokes.
  const radius = Math.max(1, Math.round(dpi / 8));
  let nextYield = performance.now() + 8;
  let bottom = 0;
  for (let y = 0; y < height; y++) {
    if (y % 32 === 0 && performance.now() >= nextYield) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      signal?.throwIfAborted();
      nextYield = performance.now() + 8;
    }
    if (y > radius) {
      const expired = (y - radius - 1) * width;
      for (let x = 0; x < width; x++) columns[x] -= data[expired + x];
    }
    while (bottom < Math.min(height, y + radius + 1)) {
      const start = bottom++ * width;
      for (let x = 0; x < width; x++) {
        const i = (start + x) * 4;
        const gray = (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2] + 128) >> 8;
        const alpha = data[i + 3];
        const value = alpha === 255 ? gray : 255 - Math.round(((255 - gray) * alpha) / 255);
        data[start + x] = value;
        columns[x] += value;
      }
    }
    const rows = bottom - Math.max(0, y - radius);
    let sum = 0;
    for (let x = 0; x < Math.min(width, radius); x++) sum += columns[x];
    for (let x = 0; x < width; x++) {
      if (x + radius < width) sum += columns[x + radius];
      if (x > radius) sum -= columns[x - radius - 1];
      const count = rows * (Math.min(width, x + radius + 1) - Math.max(0, x - radius));
      const value = data[y * width + x];
      // Keep solid dark interiors. Suppress small background variations elsewhere.
      if (value >= 110 && (value + 16) * count >= sum)
        packed[y * stride + (x >> 3)] |= 128 >> (x & 7);
    }
  }
  return packed;
}

export async function encodeMonochrome(
  pixels: ImageData,
  dpi: number,
  signal?: AbortSignal
): Promise<Uint8Array> {
  const packed = await packMonochrome(pixels, dpi, signal);
  signal?.throwIfAborted();
  const bytes = PDFContext.create().flateStream(packed).getContents();
  // The synchronous deflater cannot be interrupted. Drain pending cancel events
  // before embedding, including when a page came from the sampling pass.
  await new Promise((resolve) => setTimeout(resolve, 0));
  signal?.throwIfAborted();
  return bytes;
}
