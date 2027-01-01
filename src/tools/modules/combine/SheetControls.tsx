import { useState } from 'react';
import { ArrowUp, ArrowDown, Copy, Trash2, Crop, ChevronDown } from 'lucide-react';
import { Action } from '../crop/CropPreview';
import type { Output, Piece } from './model';

type Props = {
  sheet: Output;
  names: string[];
  current: number;
  moveItem: (item: number, to: number) => void;
  editItems: (items: Piece[]) => void;
  crop: (piece: Piece, index: number) => void;
};

export function SheetControls({ sheet, names, current, moveItem, editItems, crop }: Props) {
  const [moving, move] = useState<Output['items'][number]>();
  const items = sheet.items.map((x) => x.piece);
  return (
    <div className="crop-group">
      {!items.length && <small>This page is blank. Choose pages to add content.</small>}
      <div className="cp-contents">
        {sheet.items.map(({ piece, scale }, i) => (
          <details key={i} className="cp-details">
            <summary>
              <strong>
                {i + 1}. {piece.label}
              </strong>
              <span className="crop-space" />
              <span>{Number((scale * 100).toFixed(2))}%</span>
              <ChevronDown size={16} />
            </summary>
            <small>
              Changes affect only this copy. Duplicates follow it and may continue onto the next page.
            </small>
            <div className="crop-row cp-between">
              <Action
                label={'Move earlier ' + (i + 1)}
                disabled={!i}
                run={() => {
                  const a = items.slice();
                  a.splice(i - 1, 0, ...a.splice(i, 1));
                  editItems(a);
                }}
              >
                <ArrowUp size={16} />
              </Action>
              <Action
                label={'Move later ' + (i + 1)}
                disabled={i === items.length - 1}
                run={() => {
                  const a = items.slice();
                  a.splice(i + 1, 0, ...a.splice(i, 1));
                  editItems(a);
                }}
              >
                <ArrowDown size={16} />
              </Action>
              <Action
                label={'Crop item ' + (i + 1)}
                run={() => {
                  crop(piece, i);
                }}
              >
                <Crop size={16} />
              </Action>
              <Action
                label={'Duplicate item ' + (i + 1)}
                run={() => editItems([...items.slice(0, i + 1), piece, ...items.slice(i + 1)])}
              >
                <Copy size={16} />
              </Action>
              <Action label={'Remove item ' + (i + 1)} run={() => editItems(items.filter((_, n) => n !== i))}>
                <Trash2 size={16} />
              </Action>
            </div>
            {names.length > 1 &&
              (moving === sheet.items[i] ? (
                <select
                  aria-label="Move to page"
                  value=""
                  onChange={(e) => moveItem(i, Number(e.target.value))}
                >
                  <option disabled value="">
                    Choose a destination
                  </option>
                  {names.map(
                    (name, j) =>
                      j !== current && (
                        <option key={j} value={j}>
                          {name}
                        </option>
                      ),
                  )}
                </select>
              ) : (
                <button className="cp-link" onClick={() => move(sheet.items[i])}>
                  Move to page…
                </button>
              ))}
          </details>
        ))}
      </div>
    </div>
  );
}
