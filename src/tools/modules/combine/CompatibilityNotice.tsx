// Keep consent on the sheet. Reviewing consequences never changes the export plan.
import { useState } from 'react';
import ModalDialog from '../../../components/ModalDialog';
import NoticeBanner from '../../../components/NoticeBanner';
import { REMOVAL_DETAILS, type PolicyEvaluation } from './compatibility';

type Props = Pick<PolicyEvaluation, 'removals' | 'omitted'> & {
  protectedFiles: boolean;
  problem?: string;
  keepOriginals?: () => void;
  allowRemoval: boolean;
  toggleRemoval: () => void;
  excludeFiles: boolean;
  toggleFiles: () => void;
};

const list = new Intl.ListFormat('en', { style: 'short' });

export function CompatibilityNotice({
  protectedFiles,
  problem,
  keepOriginals,
  removals,
  omitted,
  allowRemoval,
  toggleRemoval,
  excludeFiles,
  toggleFiles,
}: Props) {
  const [reviewing, review] = useState(false);
  const structures = !problem && removals.length > 0;
  const attachments = !problem && omitted.length > 0;
  if (!protectedFiles && !problem && !structures && !attachments) return null;

  const bothMetadata = removals.includes('pageMetadata') && removals.includes('pieceInfo');
  const labels = removals.flatMap((key) => {
    if (bothMetadata && key === 'pageMetadata') return 'page and editing metadata';
    if (bothMetadata && key === 'pieceInfo') return [];
    if (key === 'tags') return 'accessibility tags';
    return REMOVAL_DETAILS[key].label.toLowerCase();
  });
  return (
    <NoticeBanner variant="warning" role={problem ? 'alert' : 'status'} className="cp-notice">
      {problem && (
        <div>
          {problem}{' '}
          {keepOriginals && (
            <button className="cp-link" onClick={keepOriginals}>
              Keep originals
            </button>
          )}
        </div>
      )}
      {(protectedFiles || structures) && (
        <div className="cp-notice-row">
          <div className="cp-notice-copy">
            {protectedFiles && <strong>Output will be unencrypted</strong>}
            {structures && <span id="cp-structure-note">Allow removal of {list.format(labels)}.</span>}
            <button className="cp-review" aria-haspopup="dialog" onClick={() => review(true)}>
              Review details
            </button>
          </div>
          {structures && (
            <button
              role="switch"
              aria-label="Allow removing affected document structures"
              aria-describedby="cp-structure-note"
              aria-checked={allowRemoval}
              className={allowRemoval ? 'tg on' : 'tg'}
              onClick={toggleRemoval}
            />
          )}
        </div>
      )}
      {attachments && (
        <div className="cp-notice-row">
          <div id="cp-attachment-note">
            Exclude attached files from {omitted.length} omitted {omitted.length === 1 ? 'page' : 'pages'}.
            <span> Shared files may remain attached elsewhere in the PDF.</span>
          </div>
          <button
            role="switch"
            aria-label="Exclude attached files"
            aria-describedby="cp-attachment-note"
            aria-checked={excludeFiles}
            className={excludeFiles ? 'tg on' : 'tg'}
            onClick={toggleFiles}
          />
        </div>
      )}
      <ModalDialog isOpen={reviewing} title="Review details" onClose={() => review(false)}>
        <div className="cp-consequences">
          {protectedFiles && (
            <p>
              <strong>Output will be unencrypted</strong>
              Anyone can open the saved copy without a password. The original stays protected.
            </p>
          )}
          {structures &&
            removals.map((key) => (
              <p key={key}>
                <strong>{REMOVAL_DETAILS[key].label}</strong>
                {REMOVAL_DETAILS[key].consequence}
              </p>
            ))}
        </div>
      </ModalDialog>
    </NoticeBanner>
  );
}
