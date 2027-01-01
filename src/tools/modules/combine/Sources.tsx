import { useState } from 'react';
import { Crop, ChevronLeft, ChevronRight, ChevronDown, X } from 'lucide-react';
import type { WorkspaceProps } from '../CompositionSource';
import { Action } from '../crop/CropPreview';
import { parseImagePageSelection } from '../pdfToImages/pageSelection';
import { original, type Piece } from './model';
import { Thumbnail } from './Preview';

type Picker = { start: number; library: boolean };

type Props = Pick<WorkspaceProps, 'pdf' | 'pages'> & {
  picker: Picker;
  browse: (next: Picker) => void;
  range: string;
  enter: (value: string) => void;
  saved: Piece[];
  selected: Piece[];
  select: (next: Piece[]) => void;
  crop: (p: Piece) => void;
};
export function Sources({ pages, pdf, picker, browse, saved, range, enter, selected, select, crop }: Props) {
  const { start, library } = picker;
  const [byNumber, setByNumber] = useState(false);
  const all = library && saved.length ? saved : null;
  const count = all?.length ?? pages.length;
  const offset = start >= count ? 0 : start;
  const visible = all
    ? all.slice(offset, offset + 6)
    : Array.from({ length: Math.min(6, count - offset) }, (_, i) => original(offset + i));
  const chosen = new Map(selected.map((x, i) => [x.id, i + 1]));
  const parsed = parseImagePageSelection(range, pages.length);
  function update(items: Piece[]) {
    select(items);
    enter('');
  }
  return (
    <div className="crop-group">
      <div className="crop-row cp-between">
        <strong className="cp-heading">{all ? 'Saved crops' : 'Select pages'}</strong>
        <span role="status" className="cp-count">
          {selected.length} selected
        </span>
        <span className="crop-space" />
        {selected.length > 0 && (
          <button className="cp-link" aria-label="Clear selection" onClick={() => update([])}>
            Clear
          </button>
        )}
      </div>
      <div className="crop-row cp-between">
        {saved.length > 0 && (
          <button
            className="cp-link"
            onClick={() => {
              browse({ start: 0, library: !all });
              setByNumber(false);
              enter('');
            }}
          >
            {all ? 'Original pages' : 'Saved crops (' + saved.length + ')'}
          </button>
        )}
        {!all ? (
          <>
            <button
              className="cp-link"
              onClick={() =>
                update([...selected, ...pages.map((_, i) => original(i)).filter((p) => !chosen.has(p.id))])
              }
            >
              Select all
            </button>
            <button
              className="cp-link"
              aria-expanded={byNumber}
              onClick={() => {
                setByNumber(!byNumber);
                enter('');
              }}
            >
              Page range <ChevronDown size={14} />
            </button>
          </>
        ) : (
          <small>Select a crop to reuse it.</small>
        )}
      </div>
      {byNumber && (
        <>
          <div className="cp-range">
            <input
              aria-label="Source page range"
              placeholder="Pages, e.g. 1, 3-5"
              value={range}
              maxLength={500}
              onChange={(e) => enter(e.target.value)}
            />
            <button
              className="btn btn-secondary"
              disabled={!range.trim() || !!parsed.error}
              onClick={() => {
                const add = parsed.pages.map((n) => original(n - 1)).filter((p) => !chosen.has(p.id));
                update([...selected, ...add]);
                setByNumber(false);
                if (add.length) {
                  browse({ start: Math.floor(add[0].page / 6) * 6, library: false });
                }
              }}
            >
              Select
            </button>
          </div>
          {parsed.error && <span role="alert">{parsed.error}</span>}
        </>
      )}
      <div
        key={String(!!all) + offset}
        className="cp-sources"
        aria-label={all ? 'Saved crops' : 'Original pages'}
      >
        {visible.map((piece) => (
          <div key={piece.id} className={chosen.has(piece.id) ? 'chosen' : ''}>
            <button
              aria-label={'Select ' + piece.label}
              aria-pressed={chosen.has(piece.id)}
              onClick={() =>
                update(
                  chosen.has(piece.id) ? selected.filter((x) => x.id !== piece.id) : [...selected, piece],
                )
              }
            >
              <Thumbnail piece={piece} pdf={pdf} pages={pages} />
              <span>{piece.label}</span>
              {chosen.has(piece.id) && <b>{chosen.get(piece.id)}</b>}
            </button>
            <button aria-label={'Crop ' + piece.label} onClick={() => crop(piece)}>
              <Crop size={14} /> Crop
            </button>
          </div>
        ))}
      </div>
      {count > 6 && (
        <div className="crop-row cp-between">
          <Action
            label="Previous sources"
            disabled={offset === 0}
            run={() => browse({ start: offset - 6, library })}
          >
            <ChevronLeft size={18} />
          </Action>
          <span>
            {offset + 1}–{Math.min(count, offset + 6)} of {count}
          </span>
          <Action
            label="Next sources"
            disabled={offset + 6 >= count}
            run={() => browse({ start: offset + 6, library })}
          >
            <ChevronRight size={18} />
          </Action>
        </div>
      )}
      {(saved.length > 0 || count > 6) && !!selected.length && (
        <div className="cp-selection" aria-label="Selected content">
          {selected.map((p) => (
            <button
              key={p.id}
              aria-label={'Deselect ' + p.label}
              onClick={() => update(selected.filter((x) => x !== p))}
            >
              {p.label}
              <X size={14} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
