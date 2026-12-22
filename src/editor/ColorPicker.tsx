import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Pipette } from 'lucide-react';
import ModalDialog from '../components/ModalDialog';
import { positionPopup } from '../hooks/positionPopup';

interface Props {
  label: string;
  value: string;
  disabled: boolean;
  none?: { label: string; selected: boolean; apply: () => void };
  onPreview?: (color: string | null) => void;
  onApply: (color: string) => void;
}

export default function ColorPicker({ label, value, disabled, none, onPreview, onApply }: Props) {
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const open = draft !== null;
  const valid = draft !== null && /^#[0-9a-f]{6}$/i.test(draft);
  const color = valid ? draft.toLowerCase() : value;

  useLayoutEffect(() => {
    const panel = input.current?.closest<HTMLElement>('[role=dialog]');
    if (open && panel && button.current) return positionPopup(panel, button.current);
  }, [open]);

  const close = () => {
    onPreview?.(null);
    setDraft(null);
  };
  const change = (next: string) => {
    setDraft(next);
    onPreview?.(/^#[0-9a-f]{6}$/i.test(next) ? next.toLowerCase() : null);
  };
  const apply = () => {
    if (!valid) return;
    close();
    onApply(color);
  };
  const description = none?.selected ? `None · last color ${value}` : value;
  return <>
    {none && (
      <button type="button" className={`ed-swatch ed-no-paint ${none.selected ? 'is-active' : ''}`}
        title={none.label} aria-label={none.label} aria-pressed={none.selected}
        disabled={disabled} onClick={() => { if (!none.selected) none.apply(); }} />
    )}
    <button type="button" ref={button} className="ed-btn ed-color-input"
      aria-haspopup="dialog" aria-expanded={open} aria-label={label}
      aria-description={`Current color ${description}`}
      title={`${label} · ${description}`} disabled={disabled} onClick={() => setDraft(value)}>
      <span style={{ background: value }} />
      <Pipette size={15} aria-hidden="true" />
    </button>
    <ModalDialog isOpen={open} onClose={close} title={label} className="ed-picker"
      initialFocusRef={input} showCloseButton={false} maxWidth="292px">
      <label className="ed-field">
        <span>Hex color</span>
        <input ref={input} value={draft ?? ''} maxLength={7} spellCheck={false}
          aria-invalid={!valid}
          aria-description="Enter # followed by six hexadecimal digits"
          aria-describedby={!valid ? errorId : undefined}
          aria-errormessage={!valid ? errorId : undefined}
          onChange={e => change(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              apply();
            }
          }} />
      </label>
      <span id={errorId} aria-live="polite" hidden={valid}>
        {!valid ? 'Use six digits, for example #2556cb.' : ''}
      </span>
      <div className="ed-color-preview" style={{ background: color }} />
      {['Red', 'Green', 'Blue'].map((channel, i) => {
        const start = i * 2 + 1;
        const n = parseInt(color.slice(start, start + 2), 16);
        return <label key={channel}>
          {channel}
          <input type="range" min={0} max={255} aria-label={channel} value={n}
            onChange={e => change(color.slice(0, start) +
              e.target.valueAsNumber.toString(16).padStart(2, '0') + color.slice(start + 2))} />
          <span>{n}</span>
        </label>;
      })}
      {none && (
        <button type="button" className="ed-btn ed-color-input" onClick={() => {
          close();
          if (!none.selected) none.apply();
        }}>
          <span className="ed-no-paint" aria-hidden="true" /> {none.label}
        </button>
      )}
      <div className="ed-dialog-actions">
        <button type="button" className="btn btn-secondary" onClick={close}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={!valid} onClick={apply}>Apply color</button>
      </div>
    </ModalDialog>
  </>;
}
