import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  paperDimensions,
  imageCells,
  MARGIN_POINTS,
  type ImagesPerPage,
} from '../../../core/image-layout';
import type { ImagesToPdfOptions } from '../../../core/images-to-pdf';
import type { StagedFile } from '../../types';
import type { DocumentFilter, NormalizedRect } from './imageFilters';
import './layout-preview.css';

type Edits = Record<string, { rotation?: number; crop?: NormalizedRect }>;

function Photo({
  file,
  edit,
  filter,
  fit,
}: {
  file: StagedFile;
  edit?: Edits[string];
  filter: DocumentFilter;
  fit: 'contain' | 'cover';
}) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = ref.current!;
    let disposed = false;
    let url: string | undefined;
    async function render() {
      const { processImageWithEdits } = await import('./imageFilters');
      if (disposed) return;
      const bytes = await processImageWithEdits(file.bytes, file.name, {
        ...edit,
        filter,
        shrink: true,
        maxDimension: 420,
      });
      if (disposed) return;
      url = URL.createObjectURL(new Blob([bytes as BlobPart]));
      img.alt = file.name;
      img.src = url;
    }
    void render().catch(() => {
      if (!disposed) img.alt = 'Preview unavailable for ' + file.name;
    });
    return () => {
      disposed = true;
      img.removeAttribute('src');
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, edit, filter]);
  return <img ref={ref} alt={file.name} style={{ objectFit: fit }} />;
}

interface Props {
  files: StagedFile[];
  edits: Edits;
  filter: DocumentFilter;
  layout: ImagesToPdfOptions;
  pages: { start: number; count: ImagesPerPage }[];
  onOverride: (index: number, count: ImagesPerPage) => void;
}

export default function LayoutPreview({ files, edits, filter, layout, pages, onOverride }: Props) {
  const [current, setCurrent] = useState(0);
  const index = Math.min(current, pages.length - 1);
  const { start, count } = pages[index];
  const landscape = layout.orientation === 'landscape';
  const { width, height } = paperDimensions(
    layout.pageSize === 'fit' ? 'a4' : (layout.pageSize ?? 'a4'),
    landscape,
  );
  const cells = imageCells(
    width,
    height,
    count,
    MARGIN_POINTS[layout.margin ?? 'none'],
    !!layout.addPageNumbers,
    layout,
  );
  return (
    <section className="images-layout" aria-label="Layout preview">
      <div
        className="images-sheet"
        style={{
          aspectRatio: width / height,
          background: layout.backgroundColor === 'black' ? 'black' : 'white',
          width: landscape ? 208 : 144,
        }}
      >
        {files.slice(start, start + count).map((file, i) => {
          const cell = cells[i];
          return (
            <div
              key={file.id}
              style={{
                left: (cell.x / width) * 100 + '%',
                top: (cell.y / height) * 100 + '%',
                width: (cell.width / width) * 100 + '%',
                height: (cell.height / height) * 100 + '%',
              }}
            >
              <Photo
                file={file}
                edit={edits[file.id]}
                filter={filter}
                fit={layout.imageFit ?? 'contain'}
              />
            </div>
          );
        })}
        {layout.addPageNumbers && (
          <small style={{ color: layout.backgroundColor === 'black' ? 'white' : 'black' }}>
            {index + 1} / {pages.length}
          </small>
        )}
      </div>
      <div className="images-pager">
        <button
          type="button"
          className="ib"
          disabled={!index}
          aria-label="Previous preview page"
          title="Previous preview page"
          onClick={() => setCurrent(index - 1)}
        >
          <ChevronLeft size={16} />
        </button>
        <span aria-live="polite">
          Page {index + 1} of {pages.length}
        </span>
        <button
          type="button"
          className="ib"
          disabled={index + 1 >= pages.length}
          aria-label="Next preview page"
          title="Next preview page"
          onClick={() => setCurrent(index + 1)}
        >
          <ChevronRight size={16} />
        </button>
      </div>
      <label>
        This page
        <select
          value={count}
          onChange={(e) => onOverride(index, Number(e.target.value) as ImagesPerPage)}
        >
          {[1, 2, 4, 6].map((n) => (
            <option key={n} value={n}>
              {n} {n === 1 ? 'slot' : 'slots'}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}
