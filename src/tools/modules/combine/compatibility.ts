import type { CompositionFeatures } from '../../../core/composition/fidelity';
import type { CompositionPlan } from '../../../core/composition/plan';

// Cheap checks use only flags collected while opening the document. Leave
// content streams, link geometry and object graph validation to the worker.
export function preflight(features: CompositionFeatures | undefined, plan: CompositionPlan) {
  const omitted: number[] = [];
  if (!features) return { omitted };
  if (features.certified)
    return { omitted, issue: 'This PDF is certified. Open an unsigned copy that allows editing.' };
  if (features.form)
    return { omitted, issue: 'This interactive form needs to stay intact. Open a regular PDF copy.' };
  const retained = new Set<number>(),
    embedded = new Set<number>(),
    cropped = new Set<number>();
  const pages = new Map(plan.regions.map((r) => [r.id, r.page]));
  let structural = plan.sheets.length !== features.pages.length;
  plan.sheets.forEach((s, i) => {
    if (s.kind === 'original' || s.kind === 'crop') {
      const page = s.kind === 'original' ? s.page : pages.get(s.region)!;
      retained.add(page);
      if (s.kind === 'crop') cropped.add(page);
      if (page !== i) structural = true;
    } else {
      structural = true;
      if (s.kind === 'composed') for (const p of s.placements) embedded.add(pages.get(p.region)!);
    }
  });
  if (structural && features.printRange)
    return {
      omitted,
      issue:
        'Changing these pages would break the saved print range. Open a copy without a default print range.',
    };
  if (structural && features.structured)
    return {
      omitted,
      issue:
        'Changing the page order or count would break document structure. Keep the original pages in order or open a plain copy.',
    };
  for (const [i, f] of features.pages.entries()) {
    const removed = !retained.has(i),
      drawn = embedded.has(i);
    if (!removed && !drawn && !cropped.has(i)) continue;
    const page = 'Page ' + (i + 1);
    if (f.privateData || (drawn && f.transparency) || ((removed || drawn) && f.tabOrder))
      return {
        omitted,
        issue:
          page + ' needs to stay on its own. Keep it unchanged or choose Separate under Layout and position.',
      };
    if (removed && f.annotations && !drawn)
      return { omitted, issue: page + ' has links, notes or form fields. Include the original page.' };
    if (removed && (f.other || f.files === 'unsupported'))
      return {
        omitted,
        issue: page + ' contains extra information. Keep the original page and insert a copy instead.',
        keep: true,
      };
    if (removed && !drawn && f.files === 'embedded') omitted.push(i);
  }
  return { omitted };
}

export function exportIssue(error: unknown) {
  const reason = error instanceof Error ? error.message : '';
  if ((error instanceof Error && error.name === 'TimeoutError') || /timed out|worker|memory/i.test(reason))
    return;
  const number = /compose page (\d+)/i.exec(reason)?.[1];
  if (/signatur|certified|permission|encrypted/i.test(reason))
    return 'Open an unsigned PDF that allows editing.';
  if (/associated files/i.test(reason))
    return 'An omitted page contains attached files inside its artwork. Include that page as an original.';
  if (/reference|destination/i.test(reason))
    return 'A bookmark or link needs its original target. Keep the destination page unchanged.';
  if (/annotation|link/i.test(reason))
    return 'A link, note or form field cannot move safely. Leave its page unchanged and combine other pages.';
  if (/print boxes|baseline|crop|whitespace/i.test(reason))
    return (
      (number ? 'Page ' + number + '. ' : '') + 'Move the crop edges into blank space or keep the whole page.'
    );
  if (number)
    return (
      'Page ' +
      number +
      ' cannot be combined safely. Keep it as a standalone page or choose a different page.'
    );
  return 'This arrangement would lose information. Keep the original pages or open a plain copy.';
}
