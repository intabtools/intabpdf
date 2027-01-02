// UI preflight wrapper delegating directly to the shared composition policy.
import type { CompositionFeatures } from '../../../core/composition/fidelity';
import type { CompositionPlan } from '../../../core/composition/plan';
import {
  evaluateCompositionPolicy,
  REMOVAL_DETAILS,
  type PolicyEvaluation,
} from '../../../core/composition/policy';

export { REMOVAL_DETAILS };
export type { PolicyEvaluation };

export function preflight(
  features: CompositionFeatures | undefined,
  plan: CompositionPlan,
): PolicyEvaluation {
  return evaluateCompositionPolicy(features, plan);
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
  if (/accessibility conformance|document metadata after removing/i.test(reason))
    return 'This PDF has metadata that cannot be updated safely after removing accessibility structure. Keep the original pages intact.';
  if (/consent/i.test(reason))
    return 'Confirm the required document changes before exporting.';
  if (/reference|destination/i.test(reason))
    return 'A bookmark or link needs its original target. Keep the destination page unchanged.';
  if (/annotation|link/i.test(reason))
    return 'A link, note or form field cannot move safely. Leave its page unchanged and combine other pages.';
  if (/optional content/i.test(reason))
    return (number ? 'Page ' + number + '. ' : '') + 'Layers cannot be combined safely. Keep this page unchanged.';
  if (/transparency/i.test(reason))
    return (number ? 'Page ' + number + '. ' : '') + 'Unsupported transparency settings prevent combining this page. Keep it as a standalone page.';
  if (/actualtext|replacement text/i.test(reason))
    return (number ? 'Page ' + number + '. ' : '') + 'Crop would split replacement text. Move the crop edge or keep the whole page.';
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
