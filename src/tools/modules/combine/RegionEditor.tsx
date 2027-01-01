import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { WorkspaceProps } from '../CompositionSource';
import { CropPreview } from '../crop/CropPreview';
import { edges, full, rect, valid, presets, points, type Margins, type Unit, type Edge } from '../crop/model';
import { sizeLabel, type Piece } from './model';

export function RegionEditor({
  piece,
  pdf,
  pages,
  save,
  cancel,
  editing,
  primary,
  decision,
}: Pick<WorkspaceProps, 'pdf' | 'pages'> & {
  piece: Piece;
  editing: boolean;
  primary?: string;
  decision?: ReactNode;
  save: (m: Margins) => void;
  cancel: () => void;
}) {
  const area = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    area.current?.focus({ preventScroll: true });
    if (!primary) area.current?.scrollIntoView({ behavior: 'instant', block: 'nearest' });
  }, [primary]);
  const [m, set] = useState(piece.margins);
  const [draft, drag] = useState<Margins | null>(null);
  const [unit, units] = useState<Unit>('mm');
  const [field, type] = useState<{ edge: Edge; value: string }>();
  const [error, fail] = useState('');
  const g = pages[piece.page];
  const extent = (edge: Edge) => (edge === 'left' || edge === 'right' ? g.width : g.height);
  const typed = field ? { ...m, [field.edge]: (Number(field.value) * points[unit]) / extent(field.edge) } : m;
  const invalid = !!field && (!field.value.trim() || !valid(typed));
  const live = draft ?? (invalid ? m : typed);
  function change(next: Margins) {
    set(next);
    type(undefined);
  }
  return (
    <>
      <section tabIndex={-1} ref={area} aria-label="Crop preview" className="card tp-work crop-work cp-crop">
        <div className="crop-row crop-nav">
          <strong>Crop · {piece.label}</strong>
          <span className="crop-space" />
          {sizeLabel(rect(g, live))}
        </div>
        {error ? (
          <div role="alert">
            {error}
            <button className="btn btn-secondary" onClick={() => fail('')}>
              Retry preview
            </button>
          </div>
        ) : (
          <CropPreview
            page={piece.page}
            geometry={g}
            margins={live}
            keepPaper={false}
            pdf={pdf}
            setDraft={drag}
            change={change}
            onError={fail}
            disabled={false}
          />
        )}
      </section>
      <section className="card opts crop-settings">
        <div className="crop-group">
          <strong>{editing ? 'Edit this copy' : 'Choose what to keep'}</strong>
          <small>
            {editing
              ? 'Other copies and saved crops stay the same.'
              : 'Drag the edges or keep half a page. You can reuse this crop.'}
          </small>
          <strong>Keep half</strong>
          <div className="crop-presets">
            {edges.map((edge) => (
              <button key={edge} onClick={() => change(presets[edge])}>
                <i aria-hidden className={'half-' + edge} />
                {edge[0].toUpperCase() + edge.slice(1)}
              </button>
            ))}
          </div>
        </div>
        <div className="crop-group">
          <details className="cp-details">
            <summary>
              Exact margins
              <ChevronDown size={16} />
            </summary>
            <div className="crop-row">
              <strong>Margins</strong>
              <span className="crop-space" />
              <select
                aria-label="Margin units"
                value={unit}
                onChange={(e) => {
                  units(e.target.value as Unit);
                  type(undefined);
                }}
              >
                {Object.keys(points).map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </select>
            </div>
            <div className="crop-fields">
              {edges.map((edge) => (
                <label key={edge}>
                  {edge[0].toUpperCase() + edge.slice(1)}
                  <input
                    type="number"
                    min={0}
                    step="any"
                    inputMode="decimal"
                    aria-label={edge + ' margin'}
                    aria-invalid={invalid && field?.edge === edge}
                    value={
                      field?.edge === edge
                        ? field.value
                        : Number(((live[edge] * extent(edge)) / points[unit]).toFixed(unit === 'in' ? 4 : 2))
                    }
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => type({ edge, value: e.target.value })}
                    onBlur={() => {
                      if (!invalid && field) change(typed);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur();
                      if (e.key === 'Escape') type(undefined);
                    }}
                  />
                </label>
              ))}
            </div>
          </details>
          {invalid && <span role="alert">Reduce the margins to keep part of the page.</span>}
          <button className="cp-link" onClick={() => change(full)}>
            {primary ? 'Reset crop' : 'Full page'}
          </button>
        </div>
        <small className="crop-note">
          Hidden content may be recoverable. Cropping is not secure redaction.
        </small>
        {decision}
        <button className="cta" disabled={!!draft || !!error || invalid} onClick={() => save(live)}>
          {primary ?? (editing ? 'Apply crop' : 'Use crop')}
        </button>
        <button className="btn btn-secondary" onClick={cancel}>
          Cancel
        </button>
      </section>
    </>
  );
}
