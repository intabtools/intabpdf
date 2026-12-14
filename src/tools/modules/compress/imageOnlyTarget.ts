import {
  buildImageOnlyPdf,
  IMAGE_ONLY_LIMITS,
  ImageBudgetError,
  MAX_IMAGE_BYTES,
  withImageOnlySource,
  type Encoding,
  type ImageOnlyOptions,
} from './imageOnly';

type Progress = {
  stage: 'sampling' | 'attempt' | 'page' | 'saving';
  attempt: number;
  current: number;
  total: number;
};

export interface ImageOnlyTargetOptions extends Pick<ImageOnlyOptions, 'color' | 'signal'> {
  targetBytes: number;
  allowExtreme?: boolean;
  onProgress?: (progress: Progress) => void;
}

type StopReason =
  | 'highest-quality'
  | 'close-fit'
  | 'quality-floor'
  | 'attempt-limit'
  | 'resource-limit'
  | 'stalled';
type Candidate = Encoding & { outputBytes: Uint8Array };

export interface ImageOnlyTargetResult extends Candidate {
  originalBytes: number;
  targetBytes: number;
  actualBytes: number;
  excessBytes: number;
  targetMet: boolean;
  smallerThanOriginal: boolean;
  attempts: number;
  sampledPages: number[];
  stopReason: StopReason;
  warnings: string[];
}

const MAX_ATTEMPTS = 3;
const MAX_PIXELS = 180_000_000;
const MAX_MS = 180_000;

type PageSize = { crop: number[]; unit: number };

function pixels({ crop, unit }: PageSize, dpi: number) {
  // Match PDF.js viewport arithmetic even at half-pixel rounding boundaries.
  const scale = (dpi / 72) * unit;
  const width = (crop[2] - crop[0]) * scale;
  const height = (crop[3] - crop[1]) * scale;
  return [width < 1 ? 0 : Math.round(width), height < 1 ? 0 : Math.round(height)];
}

// Rank by resolution. JPEG quality increases with DPI for color and grayscale.
function levels(sizes: PageSize[], extreme: boolean, monochrome: boolean) {
  const min = extreme ? 72 : 90;
  const quality = extreme ? 30 : 35;
  const settings: Encoding[] = [];
  for (let dpi = min; dpi <= 144; dpi++) {
    const dimensions = sizes.map((size) => pixels(size, dpi));
    if (
      dimensions.some(
        ([w, h]) =>
          w * h > IMAGE_ONLY_LIMITS.maxPixels || Math.max(w, h) > IMAGE_ONLY_LIMITS.maxSide
      )
    )
      break;
    if (dimensions.some(([w, h]) => !w || !h)) continue;
    if (monochrome) settings.push({ dpi });
    else
      settings.push({
        dpi,
        jpegQuality: Math.round(quality + ((72 - quality) * (dpi - min)) / (144 - min)) / 100,
      });
  }
  if (!settings.length)
    throw new ImageBudgetError('No authorized DPI fits the image-only canvas limits.');
  return settings;
}

// A local size prediction, never a success test. Recalibrate after each real save.
function weight({ dpi, jpegQuality }: Encoding) {
  // The scan probes grew about threefold when doubling one-bit resolution.
  if (jpegQuality === undefined) return dpi ** 1.6;
  // JPEG size responds less than proportionally to the encoder quality knob.
  return dpi * dpi * Math.sqrt(jpegQuality);
}

function predict(settings: Encoding[], reference: number, imageBytes: number, budget: number) {
  const desired =
    (weight(settings[reference]) * Math.max(0, budget) * 0.97) / Math.max(1, imageBytes);
  return Math.max(
    0,
    settings.findLastIndex((s) => weight(s) <= desired)
  );
}

function prefer(next: Candidate, best: Candidate | undefined, target: number) {
  if (!best) return true;
  const a = next.outputBytes.length;
  const b = best.outputBytes.length;
  if (a > target || b > target) {
    if (a !== b) return a < b;
  }
  return (
    next.dpi > best.dpi ||
    (next.dpi === best.dpi && (next.jpegQuality ?? 0) > (best.jpegQuality ?? 0))
  );
}

export async function compressImageOnlyToTarget(
  input: Uint8Array,
  { targetBytes, allowExtreme, color, signal, onProgress }: ImageOnlyTargetOptions
): Promise<ImageOnlyTargetResult> {
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(targetBytes) || targetBytes <= 0)
    throw new Error('Target must be a positive safe integer in bytes.');
  const deadline = performance.now() + MAX_MS;
  let remaining = MAX_PIXELS;
  function checkBudget() {
    signal?.throwIfAborted();
    if (performance.now() >= deadline || remaining < 0)
      throw new ImageBudgetError('Image-only processing budget exceeded. Split the document.');
  }

  // Repeated native ImageDecoder passes retained large decoded buffers in Chromium.
  return withImageOnlySource(
    input,
    { color, signal, isImageDecoderSupported: false },
    async (source) => {
      const sizes = source.pages;
      const monochrome = color === 'monochrome';
      const settings = levels(sizes, allowExtreme === true, monochrome);
      const top = settings.length - 1;
      const count = sizes.length;
      const samples = [...new Set([0, Math.floor(count / 2), count - 1])];
      const warnings = [
        'Image-only output removes searchable text, interactivity, accessibility structure and signatures.',
      ];
      if (monochrome)
        warnings.push(
          'Check faint text, signatures, stamps and photographs in the black & white preview.'
        );
      if (settings[top].dpi < 144) warnings.push('Canvas limits reduced the maximum DPI.');
      if (input.length <= targetBytes) warnings.push('The original already meets the target.');

      // Phase 2A measured 964 bytes for one page and 5,968 for sixteen.
      let overhead = 640 + 350 * count;
      let level = top;
      const area = (index: number, dpi: number) => {
        const [w, h] = pixels(sizes[index], dpi);
        return w * h;
      };
      // Tight budgets often need the floor. Sample there to avoid decoding the
      // same pages twice. Keep only matching streams for the first pass, never canvases.
      const cached = new Map<number, Awaited<ReturnType<typeof source.render>>>();
      // For short documents the first complete pass doubles as the sample.
      if (count > samples.length) {
        // Mixed crops need the original high-detail estimate. On uniform scans,
        // budgets below 0.05 bytes per floor pixel frequently land at the floor.
        const firstArea = area(0, settings[0].dpi);
        const uniform = sizes.every((_, i) => area(i, settings[0].dpi) === firstArea);
        const sampleLevel =
          !monochrome && uniform && targetBytes - overhead <= firstArea * count * 0.05 ? 0 : top;
        let cacheBytes = 0;
        let estimate = 0;
        for (const [i, index] of samples.entries()) {
          const encoding = settings[sampleLevel];
          const samplePixels = area(index, encoding.dpi);
          remaining -= samplePixels;
          checkBudget();
          const image = await source.render(index, encoding);
          if (cacheBytes + image.bytes.length <= 4 * 1024 * 1024) {
            cached.set(index, image);
            cacheBytes += image.bytes.length;
          }
          // Assign each page the nearest sample's encoded density, scaled to its physical area.
          const from = i === 0 ? 0 : Math.ceil((samples[i - 1] + index) / 2);
          const to = i === samples.length - 1 ? count : Math.ceil((index + samples[i + 1]) / 2);
          for (let j = from; j < to; j++)
            estimate += (image.bytes.length * area(j, encoding.dpi)) / samplePixels;
          onProgress?.({
            stage: 'sampling',
            attempt: 0,
            current: i + 1,
            total: samples.length,
          });
          checkBudget();
        }
        level = predict(settings, sampleLevel, estimate, targetBytes - overhead);
        if (level !== sampleLevel) cached.clear();
      }

      let attempts = 0;
      let best: Candidate | undefined;
      let stopReason: StopReason = 'attempt-limit';
      let lower = 0;
      let upper = top;
      let miss: { level: number; size: number } | undefined;
      while (attempts < MAX_ATTEMPTS) {
        const encoding = settings[level];
        try {
          remaining -= sizes.reduce(
            (sum, _, i) => sum + (cached.has(i) ? 0 : area(i, encoding.dpi)),
            0
          );
          checkBudget();
          const attempt = attempts + 1;
          onProgress?.({ stage: 'attempt', attempt, current: 0, total: count });
          checkBudget();
          // Keep just one incumbent. Reserve space for both the image streams and the new PDF.
          const maxBytes = MAX_IMAGE_BYTES - Math.ceil((best?.outputBytes.length ?? 0) / 2);
          const { output, imageBytes } = await buildImageOnlyPdf(
            {
              ...source,
              render(index, settings) {
                const image = cached.get(index);
                if (!image) return source.render(index, settings);
                cached.delete(index);
                signal?.throwIfAborted();
                return Promise.resolve(image);
              },
            },
            encoding,
            (progress) => {
              onProgress?.({ ...progress, attempt });
              checkBudget();
            },
            maxBytes
          );
          onProgress?.({
            stage: 'saving',
            attempt,
            current: count,
            total: count,
          });
          checkBudget();
          const outputBytes = await output.save({
            updateFieldAppearances: false,
          });
          checkBudget();
          attempts++;

          const candidate = { ...encoding, outputBytes };
          if (prefer(candidate, best, targetBytes)) best = candidate;
          const size = outputBytes.length;
          overhead = size - imageBytes;
          const fit = size <= targetBytes;
          if (fit && level === top) {
            stopReason = 'highest-quality';
            break;
          }
          if (fit && size >= targetBytes * 0.97) {
            stopReason = 'close-fit';
            break;
          }
          if (!fit && level === 0) {
            stopReason = 'quality-floor';
            break;
          }
          if (attempts === MAX_ATTEMPTS) break;

          // Search only untried settings between the best fit and the nearest miss.
          if (fit) lower = level + 1;
          else {
            upper = level - 1;
            miss = { level, size };
          }
          if (lower > upper) {
            stopReason = 'stalled';
            break;
          }
          // Photo detail can make one-bit size grow much faster than text.
          // Interpolate inside a measured bracket instead of overshooting again.
          const next =
            monochrome && fit && miss
              ? level +
                Math.floor(
                  ((miss.level - level) * (0.97 * targetBytes - size)) / (miss.size - size)
                )
              : predict(settings, level, imageBytes, targetBytes - overhead);
          level = Math.min(upper, Math.max(lower, next));
        } catch (error) {
          signal?.throwIfAborted();
          if (!(error instanceof ImageBudgetError) || !best) throw error;
          warnings.push(error.message);
          stopReason = 'resource-limit';
          break;
        }
      }
      signal?.throwIfAborted();
      if (!best) throw new Error('No complete image-only PDF was generated.');
      const actualBytes = best.outputBytes.length;
      if (actualBytes > targetBytes)
        warnings.push('Target missed. Returning the smallest complete PDF tested.');
      if (actualBytes >= input.length)
        warnings.push('No size reduction achieved for the selected image-only PDF.');
      if (best.dpi < 90 || (best.jpegQuality ?? 1) < 0.35)
        warnings.push('Extreme compression can obscure fine print.');
      else if (best.dpi < 110 || (best.jpegQuality ?? 1) < 0.5)
        warnings.push('Check small text and fine lines for readability.');
      return {
        ...best,
        originalBytes: input.length,
        targetBytes,
        actualBytes,
        excessBytes: Math.max(0, actualBytes - targetBytes),
        targetMet: actualBytes <= targetBytes,
        smallerThanOriginal: actualBytes < input.length,
        attempts,
        sampledPages: samples.map((i) => i + 1),
        stopReason,
        warnings,
      };
    }
  );
}
