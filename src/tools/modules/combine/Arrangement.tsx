import { ChevronDown, SlidersHorizontal, Columns2, Rows2, Grid2X2, Maximize } from 'lucide-react';
import SegmentedControl from '../../../components/SegmentedControl';
import type { Output, Layout } from './model';
import type { PlacementOptions, Proposal } from './selection';

type Props = {
  options: PlacementOptions;
  configure: (o: PlacementOptions) => void;
  proposal: Proposal;
  sheets: Output[];
};

export function Arrangement({ options, configure, proposal, sheets }: Props) {
  const { mode, action, position, replaced, cells, across } = proposal;
  const summary =
    action === 'append'
      ? 'Adds to page ' + (position + 1) + '. Extra content continues on the next page.'
      : action === 'insert'
        ? options.only || !sheets.length
          ? 'Only selected content will be included.'
          : 'Keeps existing pages. Inserts at position ' + (position + 1) + '.'
        : 'Replaces ' +
          (replaced.length > 8
            ? replaced.length + ' selected pages'
            : (replaced.length === 1 ? 'page ' : 'pages ') + replaced.join(', ')) +
          ' in the new PDF.';
  const preset =
    mode === 'Compact'
      ? 'fit'
      : mode === 'Separate'
        ? 'single'
        : cells === 2
          ? across
            ? 'across'
            : 'down'
          : String(cells);
  return (
    <div className="crop-group cp-arrange">
      {action !== 'append' && (
        <SegmentedControl<string>
          label="Layout"
          variant="cards"
          columns={4}
          value={preset}
          options={[
            { value: 'down', label: 'Stacked', icon: <Rows2 size={20} /> },
            { value: 'across', label: 'Side by side', icon: <Columns2 size={20} /> },
            { value: '4', label: '4 in 1', icon: <Grid2X2 size={20} /> },
            {
              value: 'fit',
              label: 'Compact',
              title: 'Fit crops at their original size when possible',
              icon: <Maximize size={20} />,
            },
          ]}
          onChange={(v) =>
            configure({
              ...options,
              mode: v === 'fit' ? 'Compact' : 'Grid',
              cells: v === '4' ? 4 : 2,
              across: v === 'across' || v === '4',
            })
          }
        />
      )}
      <small role="status">{summary}</small>
      <details className="cp-details">
        <summary>
          <SlidersHorizontal size={16} />
          Layout and position
          {(mode === 'Separate' || (mode === 'Grid' && cells === 6)) && action !== 'append' && (
            <small>{mode === 'Separate' ? 'Separate' : '6 in 1'}</small>
          )}
          <ChevronDown size={16} />
        </summary>
        <div className="crop-group">
          {proposal.action !== 'append' && (
            <>
              <SegmentedControl<NonNullable<PlacementOptions['mode']>>
                ariaLabel="Layout type"
                value={proposal.mode}
                options={(['Grid', 'Compact', 'Separate'] as const).map((value) => ({
                  value,
                  label: value,
                }))}
                onChange={(mode) => configure({ ...options, mode })}
              />
              {proposal.mode === 'Grid' ? (
                <SegmentedControl<Layout['cells']>
                  label="Pages per sheet"
                  value={proposal.cells ?? 2}
                  options={([2, 4, 6] as const).map((value) => ({ value, label: String(value) }))}
                  onChange={(cells) => configure({ ...options, mode: 'Grid', cells })}
                />
              ) : (
                <small>
                  {proposal.mode === 'Compact'
                    ? 'Stack at original size when possible. Extra content moves to the next page.'
                    : 'Put each page or crop on its own page.'}
                </small>
              )}
            </>
          )}
          {!!sheets.length && !options.only && (
            <>
              <label>
                Destination
                <select
                  value={proposal.action}
                  onChange={(e) =>
                    configure({
                      ...options,
                      action: e.target.value as PlacementOptions['action'],
                      position: undefined,
                    })
                  }
                >
                  {proposal.canReplace && <option value="replace">Replace selected pages</option>}
                  <option value="insert">Keep pages and insert copies</option>
                  <option value="append">Add to an existing page</option>
                </select>
              </label>
              {proposal.action === 'append' ? (
                <label>
                  Add to page
                  <select
                    value={proposal.position}
                    onChange={(e) => configure({ ...options, target: Number(e.target.value) })}
                  >
                    {sheets.map((_, i) => (
                      <option key={i} value={i}>
                        Page {i + 1}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label>
                  Insert at position
                  <select
                    value={proposal.position}
                    onChange={(e) => configure({ ...options, position: Number(e.target.value) })}
                  >
                    {Array.from({ length: proposal.remaining + 1 }, (_, i) => (
                      <option key={i} value={i}>
                        {i + 1}
                        {i === 0 ? ' · Start' : i === proposal.remaining ? ' · End' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
        </div>
      </details>
    </div>
  );
}
