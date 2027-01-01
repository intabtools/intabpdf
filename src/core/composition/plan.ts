// One immutable source per plan. Page indices always address the original PDF.
import { pageGeometry, pdfBoxToDisplay, type PdfBox } from '../pageGeometry';
import type { PDFPage } from 'pdf-lib';

export type Region = { id: string; page: number; box: PdfBox };
// Resolved physical points from sheet top left. Rotation is additional clockwise rotation.
export type Placement = {
  region: string;
  x: number;
  y: number;
  scale: number;
  rotation: 0 | 90 | 180 | 270;
};
type Paper = { width: number; height: number };
export type Sheet = { id: string } & (
  | { kind: 'original'; page: number }
  | { kind: 'crop'; region: string }
  | ({ kind: 'blank' } & Paper)
  | ({ kind: 'composed'; placements: Placement[] } & Paper)
);
export type CompositionPlan = { disjoint?: boolean; sourceId: string; regions: Region[]; sheets: Sheet[] };

function valid(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error('Invalid composition: ' + reason);
}

export type Draw = {
  region: Region;
  // Output bounds in bottom-left PDF points after both rotations.
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
  angle: number;
};
export type ResolvedPlan = {
  sheets: ({ page: number } | (Paper & { items: Draw[] }))[];
  retained: Set<number>;
  embedded: Set<number>;
  crops: Map<number, PdfBox>;
  structural: boolean;
};

export function resolvePlan(pages: PDFPage[], plan: CompositionPlan): ResolvedPlan {
  const source = (index: number) => {
    valid(Number.isInteger(index) && pages[index], 'unknown source page.');
    return pages[index];
  };
  const regions = new Map<string, Region>();
  for (const region of plan.regions) {
    valid(
      typeof region.id === 'string' && region.id && !regions.has(region.id),
      'missing or duplicate region ID.',
    );
    pdfBoxToDisplay(pageGeometry(source(region.page)), region.box);
    regions.set(region.id, region);
  }
  const lookup = (id: string) => {
    const region = regions.get(id);
    valid(region, 'unknown region.');
    return region;
  };
  valid(plan.sheets.length, 'empty output.');
  const ids = new Set<string>();
  const retained = new Set<number>();
  const embedded = new Set<number>();
  const crops = new Map<number, PdfBox>();
  const sheets = plan.sheets.map((sheet) => {
    valid(typeof sheet.id === 'string' && sheet.id && !ids.has(sheet.id), 'missing or duplicate sheet ID.');
    ids.add(sheet.id);
    if (sheet.kind === 'original' || sheet.kind === 'crop') {
      const page = sheet.kind === 'original' ? sheet.page : lookup(sheet.region).page;
      valid(!retained.has(page), 'use placements for repeated page content.');
      retained.add(page);
      if (sheet.kind === 'crop') crops.set(page, lookup(sheet.region).box);
      source(page);
      return { page };
    }
    valid(sheet.kind === 'blank' || sheet.kind === 'composed', 'unknown sheet type.');
    const { width, height } = sheet;
    // New sheets use default UserUnit. Larger physical sizes need a separate output strategy.
    valid(
      [width, height].every((n) => Number.isFinite(n) && n > 0 && n <= 14400),
      'unsupported paper size.',
    );
    const placements = sheet.kind === 'blank' ? [] : sheet.placements;
    valid(sheet.kind === 'blank' || placements.length, 'empty composed sheet.');
    const items = placements.map((p) => {
      const region = lookup(p.region);
      const page = source(region.page);
      const g = pageGeometry(page);
      const rect = pdfBoxToDisplay(g, region.box);
      valid([0, 90, 180, 270].includes(p.rotation), 'unsupported rotation.');
      valid(
        [p.x, p.y, p.scale].every(Number.isFinite) && p.x >= 0 && p.y >= 0 && p.scale > 0,
        'invalid placement.',
      );
      const sideways = p.rotation % 180 !== 0;
      const w = (sideways ? rect.height : rect.width) * p.scale;
      const h = (sideways ? rect.width : rect.height) * p.scale;
      valid(
        Number.isFinite(p.scale * g.unit) &&
          w > 0 &&
          h > 0 &&
          p.x + w <= width + 1e-8 &&
          p.y + h <= height + 1e-8,
        'placement exceeds paper.',
      );
      embedded.add(region.page);
      return {
        region,
        x: p.x,
        y: height - p.y - h,
        w,
        h,
        scale: p.scale * g.unit,
        angle: (g.rotation + p.rotation) % 360,
      };
    });
    if (plan.disjoint) {
      // Combine permits shared edges. Compare transformed bounds in paper points.
      const sorted = [...items].sort((a, b) => a.y - b.y);
      for (const [i, a] of sorted.entries()) {
        for (let j = i + 1; j < sorted.length && sorted[j].y < a.y + a.h - 1e-8; j++) {
          const b = sorted[j];
          valid(b.x + b.w <= a.x + 1e-8 || b.x >= a.x + a.w - 1e-8, 'placements overlap.');
        }
      }
    }
    return { width, height, items };
  });
  const structural = sheets.length !== pages.length || sheets.some((s, i) => s.page !== i);
  return { sheets, retained, embedded, crops, structural };
}
