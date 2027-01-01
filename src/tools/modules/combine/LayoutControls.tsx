import { ChevronDown } from 'lucide-react';
import SegmentedControl from '../../../components/SegmentedControl';
import { check, mm, paperSizes, type Layout, type Paper } from './model';

export function LayoutControls({
  layout: l,
  source,
  apply,
  draft,
  setDraft,
  defer,
}: {
  draft?: Layout;
  defer?: boolean;
  setDraft: (value?: Layout) => void;
  layout: Layout;
  source: Paper;
  apply: (next: Layout) => void;
}) {
  const v = draft ?? l;
  const error = check(v);
  function change(patch: Partial<Layout>) {
    const next = { ...v, ...patch };
    if (defer || check(next)) setDraft(next);
    else {
      setDraft(undefined);
      apply(next);
    }
  }
  const landscape = v.width > v.height;
  const sizes: Record<string, number[]> = { Source: [source.width, source.height], ...paperSizes };
  const paper =
    Object.keys(sizes).find((key) => {
      const [w, h] = sizes[key];
      return (w === v.width && h === v.height) || (w === v.height && h === v.width);
    }) ?? 'Custom';
  function field(label: string, key: 'width' | 'height' | 'margin' | 'gap' | 'percent') {
    const unit = key === 'percent' ? 1 : mm;
    return (
      <label>
        {label}
        <input
          type="number"
          inputMode="decimal"
          step="any"
          min={0}
          value={Number.isNaN(v[key]) ? '' : Number((v[key] / unit).toFixed(3))}
          onFocus={(e) => e.target.select()}
          onChange={(e) => change({ [key]: e.target.valueAsNumber * unit })}
        />
      </label>
    );
  }
  return (
    <div className="crop-group">
      <SegmentedControl<Layout['mode']>
        ariaLabel="Layout mode"
        value={v.mode}
        options={[
          { label: 'Compact', value: 'Compact' },
          { label: 'Grid', value: 'Grid' },
        ]}
        onChange={(mode) => change({ mode })}
      />
      <small>
        {v.mode === 'Compact'
          ? 'Stack content at its original size. Large items shrink to fit.'
          : 'Fit pages into equal spaces without stretching them.'}
      </small>
      {v.mode === 'Grid' && (
        <SegmentedControl<Layout['cells']>
          label="Pages per sheet"
          value={v.cells}
          options={([2, 4, 6] as const).map((value) => ({ value, label: String(value) }))}
          onChange={(cells) => change({ cells })}
        />
      )}
      <SegmentedControl
        ariaLabel="Reading direction"
        value={v.across ? 'row' : 'column'}
        options={[
          { label: 'Vertical', value: 'column' },
          { label: 'Horizontal', value: 'row' },
        ]}
        onChange={(d) => change({ across: d === 'row' })}
      />
      <div className="crop-fields">
        <label>
          Paper
          <select
            value={paper}
            onChange={(e) => {
              const size = sizes[e.target.value];
              if (size) change({ width: size[0], height: size[1] });
            }}
          >
            {Object.keys(sizes).map((name) => (
              <option key={name}>{name}</option>
            ))}
            <option disabled>Custom</option>
          </select>
        </label>
        <label>
          Orientation
          <select
            value={landscape ? 'Landscape' : 'Portrait'}
            onChange={() => change({ width: v.height, height: v.width })}
          >
            <option>Portrait</option>
            <option>Landscape</option>
          </select>
        </label>
      </div>
      <details className="cp-details">
        <summary>
          Size, spacing and alignment
          <ChevronDown size={16} />
        </summary>
        <div className="crop-fields">
          {field('Width (mm)', 'width')}
          {field('Height (mm)', 'height')}
          {field('Margin (mm)', 'margin')}
          {field('Gap (mm)', 'gap')}
          <label>
            Align
            <select value={v.align} onChange={(e) => change({ align: e.target.value as Layout['align'] })}>
              {['Start', 'Center', 'End'].map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          {v.mode === 'Compact' && field('Max scale (%)', 'percent')}
        </div>
      </details>
      {error && (
        <span role="alert">
          {error} Changes have not been applied.{' '}
          <button className="cp-link" onClick={() => setDraft(undefined)}>
            Discard
          </button>
        </span>
      )}
    </div>
  );
}
