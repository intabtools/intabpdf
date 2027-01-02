// Shared compatibility policy used by both Combine Pages UI preflight and worker export.
import type { PdfBox } from '../pageGeometry';
import type { CompositionFeatures } from './fidelity';
import type { CompositionPlan } from './plan';
import {
  canPreserveStructTree,
  canPreserveThreads,
  computeRemappedPrintRange,
  type StructuralRemoval,
} from './structures';

export type PolicyBlockCode =
  | 'certified'
  | 'xfa'
  | 'unknownCatalog'
  | 'privateData'
  | 'transparency'
  | 'tabOrder'
  | 'annotations'
  | 'unsupportedFiles'
  | 'other';

export interface PolicyEvaluation {
  omitted: number[];
  removals: StructuralRemoval[];
  issue?: string;
  code?: PolicyBlockCode;
  page?: number;
  keep?: boolean;
  planKey: string;
  consentKey: string;
}

export const REMOVAL_DETAILS: Record<
  StructuralRemoval,
  { label: string; consequence: string }
> = {
  tags: {
    label: 'Accessibility tags & reading structure',
    consequence:
      'Screen-reader navigation, logical reading order, headings, table structure and alternative descriptions may be removed. Output may no longer meet accessibility standards.',
  },
  pieceInfo: {
    label: 'Document editing metadata',
    consequence:
      'Application-private metadata attached to the document (such as original editor settings or timestamps) will be removed.',
  },
  threads: {
    label: 'Article reading threads',
    consequence:
      'Linked article bead chains that span replaced or cropped pages cannot be remapped and will be removed.',
  },
  printRange: {
    label: 'Default print range',
    consequence:
      'The saved default print range cannot map unambiguously to the new page layout and will be cleared.',
  },
  pageMetadata: {
    label: 'Page-level metadata',
    consequence:
      'Embedded XMP metadata attached to replaced or omitted pages will be removed (retained pages keep theirs).',
  },
};

function stablePlanKey(plan: CompositionPlan): string {
  const regions = [...plan.regions]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((r) => [r.id, r.page, r.box.left, r.box.bottom, r.box.right, r.box.top]);
  const sheets = plan.sheets.map((s) => {
    if (s.kind === 'original') return ['o', s.page];
    if (s.kind === 'crop') return ['c', s.region];
    if (s.kind === 'blank') return ['b', s.width, s.height];
    return [
      'm',
      s.width,
      s.height,
      s.placements.map((p) => [p.region, p.x, p.y, p.scale, p.rotation]),
    ];
  });
  return JSON.stringify([plan.sourceId, regions, sheets]);
}

export function consentKeyFor(
  planKey: string,
  omitted: readonly number[],
  removals: readonly StructuralRemoval[],
): string {
  const sortedOmitted = [...omitted].sort((a, b) => a - b);
  const sortedRemovals = [...removals].sort();
  return JSON.stringify([planKey, sortedOmitted, sortedRemovals]);
}

// Single source of truth for composition compatibility. Never duplicate these checks in UI code.
export function evaluateCompositionPolicy(
  features: CompositionFeatures | undefined,
  plan: CompositionPlan,
): PolicyEvaluation {
  const planKey = stablePlanKey(plan);
  const omitted: number[] = [];
  const removals = new Set<StructuralRemoval>();
  const finish = (
    issue?: string,
    keep?: boolean,
    code?: PolicyBlockCode,
    page?: number,
  ): PolicyEvaluation => {
    const sortedRemovals = [...removals].sort();
    return {
      omitted,
      removals: sortedRemovals,
      issue,
      code,
      page,
      keep,
      planKey,
      consentKey: consentKeyFor(planKey, omitted, sortedRemovals),
    };
  };
  if (!features) return finish();
  if (features.certified) {
    return finish(
      'This PDF is certified. Open an unsigned copy that allows editing.',
      false,
      'certified',
    );
  }
  if (features.form) {
    return finish(
      'This interactive form needs to stay intact. Open a regular PDF copy.',
      false,
      'xfa',
    );
  }

  const regions = new Map(plan.regions.map((r) => [r.id, r]));
  const retained = new Set<number>();
  const embedded = new Set<number>();
  const crops = new Map<number, PdfBox>();
  const resolvedSheets: ({ page: number } | { items: { region: { page: number } }[] })[] = [];
  let structural = plan.sheets.length !== features.pages.length;

  plan.sheets.forEach((s, i) => {
    if (s.kind === 'original' || s.kind === 'crop') {
      const region = s.kind === 'crop' ? regions.get(s.region) : undefined;
      const page = s.kind === 'original' ? s.page : region?.page;
      if (page === undefined) return;
      retained.add(page);
      if (s.kind === 'crop' && region) crops.set(page, region.box);
      if (page !== i) structural = true;
      resolvedSheets.push({ page });
    } else {
      structural = true;
      const items: { region: { page: number } }[] = [];
      if (s.kind === 'composed') {
        for (const p of s.placements) {
          const r = regions.get(p.region);
          if (!r) continue;
          embedded.add(r.page);
          items.push({ region: r });
        }
      }
      resolvedSheets.push({ items });
    }
  });

  if (structural && features.unknownCatalog.length) {
    return finish(
      'This PDF contains unsupported document structure. Keep the original pages in order or open a plain copy.',
      false,
      'unknownCatalog',
    );
  }

  if (structural) {
    if (features.catalogPieceInfo) removals.add('pieceInfo');
    if (
      features.printRange &&
      !computeRemappedPrintRange(features.printRanges, features.pages.length, { sheets: resolvedSheets })
    ) {
      removals.add('printRange');
    }
  }

  if (!canPreserveThreads(features.threadBeads, retained, crops)) {
    removals.add('threads');
  }

  if (
    !canPreserveStructTree(
      features.tagReadingPages,
      features.pages.length,
      structural,
      resolvedSheets,
      retained,
      embedded,
    )
  ) {
    removals.add('tags');
  }

  for (const [i, f] of features.pages.entries()) {
    const removed = !retained.has(i);
    const drawn = embedded.has(i);
    const cropped = crops.has(i);
    if (!removed && !drawn && !cropped) continue;
    const page = 'Page ' + (i + 1);
    if (f.privateData) {
      return finish(
        drawn || removed
          ? page + ' contains private editing data. Keep it unchanged or choose Separate under Layout and position.'
          : page + ' contains private editing data and cannot be cropped in place. Keep it unchanged.',
        false,
        'privateData',
        i,
      );
    }
    if (drawn && f.transparency) {
      return finish(
        page + ' uses unsupported transparency settings and cannot be placed onto a combined sheet. Keep it as a standalone page.',
        false,
        'transparency',
        i,
      );
    }
    if ((removed || drawn) && f.tabOrder) {
      return finish(
        page + ' uses an unsupported tab order and must stay unchanged. Keep it as a standalone page.',
        false,
        'tabOrder',
        i,
      );
    }
    if (removed && f.annotations && !drawn) {
      return finish(
        page + ' has links, notes or form fields. Include the original page.',
        false,
        'annotations',
        i,
      );
    }
    if (removed && f.files === 'unsupported') {
      return finish(
        page + ' contains extra information. Keep the original page and insert a copy instead.',
        true,
        'unsupportedFiles',
        i,
      );
    }
    if (removed && f.other) {
      return finish(
        page + ' contains extra information. Keep the original page and insert a copy instead.',
        true,
        'other',
        i,
      );
    }
    if (removed && f.pageMetadata) {
      removals.add('pageMetadata');
    }
    if (removed && !drawn && f.files === 'embedded') omitted.push(i);
  }

  return finish();
}

export function missingConsent(
  required: readonly StructuralRemoval[],
  granted: readonly StructuralRemoval[] | undefined,
): StructuralRemoval[] {
  const grantedSet = new Set(granted ?? []);
  return required.filter((item) => !grantedSet.has(item));
}
