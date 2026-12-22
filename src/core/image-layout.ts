export type MarginPreset = 'none' | 'small' | 'standard';
export type ImagesPerPage = 1 | 2 | 4 | 6;
export type ImageOrder = 'horizontal' | 'vertical';

export interface ImageLayout {
  imagesPerPage?: ImagesPerPage;
  pageOverrides?: Record<number, ImagesPerPage>;
  order?: ImageOrder;
  spacing?: number;
}

// Standard A4 dimensions in PDF points (72 points per inch)
export const A4_WIDTH = 595.28;
export const A4_HEIGHT = 841.89;

export const PAPER_SIZES = {
  a4: { name: 'A4', width: A4_WIDTH, height: A4_HEIGHT },
  letter: { name: 'Letter', width: 612, height: 792 },
  legal: { name: 'Legal', width: 612, height: 1008 },
};

export function paperDimensions(size: keyof typeof PAPER_SIZES, landscape: boolean) {
  const { width, height } = PAPER_SIZES[size];
  return landscape ? { width: height, height: width } : { width, height };
}

export const MARGIN_POINTS: Record<MarginPreset, number> = {
  none: 0,
  small: 18, // 0.25 inch
  standard: 36, // 0.50 inch
};

// Reserved bottom margin when page numbering is enabled to prevent overlap
export const FOOTER_RESERVE_POINTS = 28;

export function imagePages(total: number, layout: ImageLayout) {
  const pages: { start: number; count: ImagesPerPage }[] = [];
  for (let start = 0; start < total;) {
    const count = layout.pageOverrides?.[pages.length] ?? layout.imagesPerPage ?? 1;
    if (![1, 2, 4, 6].includes(count)) throw new Error('Choose 1, 2, 4 or 6 images per page.');
    pages.push({ start, count });
    start += count;
  }
  return pages;
}

// Coordinates are measured from the top left for both preview and export.
export function imageCells(
  width: number,
  height: number,
  count: ImagesPerPage,
  margin: number,
  numbered: boolean,
  { order, spacing = 0 }: ImageLayout,
) {
  const vertical = order === 'vertical';
  const across = count === 6 ? 3 : count === 1 ? 1 : 2;
  const cols = vertical ? count / across : across;
  const rows = count / cols;
  const bottom = numbered ? Math.max(margin, FOOTER_RESERVE_POINTS) : margin;
  const w = (width - 2 * margin - spacing * (cols - 1)) / cols;
  const h = (height - margin - bottom - spacing * (rows - 1)) / rows;
  if (!Number.isFinite(spacing) || spacing < 0 || w <= 0 || h <= 0) {
    throw new Error('Choose a smaller gap between images.');
  }
  return Array.from({ length: count }, (_, i) => ({
    x: margin + (vertical ? Math.floor(i / rows) : i % cols) * (w + spacing),
    y: margin + (vertical ? i % rows : Math.floor(i / cols)) * (h + spacing),
    width: w,
    height: h,
  }));
}
