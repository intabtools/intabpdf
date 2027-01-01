import { useEffect, useRef, useState, memo } from 'react';
import { Crop, RotateCcw, ChevronLeft, ChevronRight } from 'lucide-react';
import type { WorkspaceProps } from '../CompositionSource';
import { Action } from '../crop/CropPreview';
import { Thumbnail } from './Preview';
import { original, type Piece, type Output } from './model';
import { originalIndex } from './placement';

type Props = Pick<WorkspaceProps, 'pdf' | 'pages'> & {
  saved: Piece[];
  sheets: Output[];
  start: number;
  pick: (p: Piece) => void;
  selected?: Piece;
  restore: (n: number) => void;
};
const SourceThumb = memo(function SourceThumb({
  pdf,
  pages,
  page,
}: Pick<Props, 'pdf' | 'pages'> & { page: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, set] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([e]) => set(e.isIntersecting), { rootMargin: '140px' });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <span ref={ref} className="desk-thumb">
      {seen && <Thumbnail pdf={pdf} pages={pages} piece={original(page)} />}
    </span>
  );
});

export function Library({ pages, pdf, saved, sheets, pick, start, selected, restore }: Props) {
  const [range, jump] = useState(Math.floor(start / 30));
  const begin = range * 30;
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = list.current!;
    const active = node.querySelector<HTMLElement>('[aria-pressed=true]');
    node.scrollTop = active ? Math.max(0, active.offsetTop - node.clientHeight / 3) : 0;
  }, [range]);
  return (
    <>
      {pages.length > 30 && (
        <div className="desk-bar desk-ranges">
          <Action label="Previous sources" run={() => jump(range - 1)} disabled={!range}>
            <ChevronLeft size={15} />
          </Action>
          <select aria-label="Source pages" value={range} onChange={(e) => jump(Number(e.target.value))}>
            {Array.from({ length: Math.ceil(pages.length / 30) }, (_, i) => (
              <option value={i} key={i}>
                {1 + i * 30}–{Math.min(pages.length, i * 30 + 30)}
              </option>
            ))}
          </select>
          <Action label="Next sources" run={() => jump(range + 1)} disabled={begin + 30 >= pages.length}>
            <ChevronRight size={15} />
          </Action>
        </div>
      )}
      <div className="desk-library" ref={list}>
        {pages.slice(begin, begin + 30).map((_, offset) => {
          const i = begin + offset;
          const p = original(i);
          const crops = saved.filter((c) => c.page === i);
          const absent = originalIndex(sheets, i) < 0;
          return (
            <div key={i}>
              <button
                className="desk-source"
                aria-pressed={selected?.id === p.id}
                aria-label={'Source ' + p.label}
                onClick={() => pick(p)}
              >
                <SourceThumb pdf={pdf} pages={pages} page={i} />
                {p.label}
              </button>
              {crops.map((c) => (
                <button
                  key={c.id}
                  aria-pressed={selected?.id === c.id}
                  aria-label={'Reuse ' + c.label}
                  title={c.label}
                  className="cp-link"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-intab-region', c.id);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => pick(c)}
                >
                  <Crop size={13} />
                  {c.label.split(' · ')[1]}
                </button>
              ))}
              {absent && (
                <button
                  className="cp-link"
                  aria-label={'Restore original Page ' + (i + 1)}
                  onClick={() => restore(i)}
                >
                  <RotateCcw size={13} />
                  Restore original
                </button>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
