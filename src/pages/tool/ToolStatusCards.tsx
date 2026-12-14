// Status cards displaying processing indicators and error states with retry actions for ToolPage.
import type { ReactNode } from 'react';
import { AlertCircle, RotateCcw } from 'lucide-react';

export interface ToolStatusCardsProps {
  status: 'idle' | 'busy' | 'done';
  errorMessage: string | null;
  onClearError: () => void;
}

export default function ToolStatusCards({
  status,
  errorMessage,
  onClearError,
}: ToolStatusCardsProps): ReactNode {
  return (
    <>
      {status === 'busy' && (
        <div className="card busy" role="status" aria-live="polite">
          <div className="spin" />
          <b style={{ marginTop: '14px', fontSize: '16px' }}>Processing document...</b>
          <p className="lede" style={{ margin: '4px 0 0' }}>
            All operations run privately on your local device.
          </p>
        </div>
      )}

      {errorMessage && (
        <div
          className="card busy"
          style={{
            borderColor: 'var(--danger)',
            background: 'var(--danger-soft)',
            marginBottom: '16px',
            width: '100%',
            minWidth: 0,
            boxSizing: 'border-box',
          }}
          role="alert"
        >
          <AlertCircle size={28} color="var(--danger)" style={{ flexShrink: 0 }} />
          <b style={{ marginTop: '8px', color: 'var(--danger)' }}>Operation failed</b>
          <p className="lede" style={{ margin: '4px 0 14px', wordBreak: 'break-word', minWidth: 0, maxWidth: '100%' }}>
            {errorMessage}
          </p>
          <button
            type="button"
            className="cta"
            autoFocus
            onClick={onClearError}
            style={{ background: 'var(--text)', color: 'var(--background)' }}
          >
            <RotateCcw size={16} style={{ flexShrink: 0 }} />
            <span style={{ minWidth: 0, textAlign: 'center' }}>Try again</span>
          </button>
        </div>
      )}
    </>
  );
}
