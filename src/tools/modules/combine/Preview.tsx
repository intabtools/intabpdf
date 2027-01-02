import { useEffect, useRef, useState } from 'react';
import { Minus, Plus, Maximize } from 'lucide-react';
import type { WorkspaceProps } from '../CompositionSource';
import { Action } from '../crop/CropPreview';
import { rect } from '../crop/model';
import { sizeLabel, type Output, type Piece } from './model';

type Source = Pick<WorkspaceProps, 'pdf' | 'pages'>;
// Paint one clipped region at a time. Memory is bounded by the visible paper,
// even for very small cutouts or a long sequence of items on a sheet.
export function PaperCanvas({
  pdf,
  pages,
  sheet,
  onPreparationChange,
  thumb = false,
  previewPage,
}: Source & Pick<WorkspaceProps, 'onPreparationChange'> & { sheet: Output; thumb?: boolean; previewPage?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const node = canvas.current!;
    let stopped = false;
    let job: { cancel(): void } | undefined;
    const temp = document.createElement('canvas');
    async function paint() {
      if (previewPage !== undefined) {
        const page = await pdf.getPage(previewPage + 1);
        if (stopped) return;
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: 2048 / Math.max(size.width, size.height) });
        node.width = Math.ceil(viewport.width);
        node.height = Math.ceil(viewport.height);
        const task = page.render({ canvas: node, viewport });
        job = task;
        await task.promise;
        if (!stopped) node.hidden = false;
        return;
      }
      const { width, height } = sheet;
      const factor = (thumb ? 176 : 2048) / Math.max(width, height);
      node.width = Math.max(1, Math.round(width * factor));
      node.height = Math.max(1, Math.round(height * factor));
      const ctx = node.getContext('2d')!;
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, node.width, node.height);
      for (const item of sheet.items) {
        const { piece, scale, x, y } = item;
        const page = await pdf.getPage(piece.page + 1);
        if (stopped) return;
        const region = rect(pages[piece.page], piece.margins);
        const k = factor * scale;
        temp.width = Math.max(1, Math.ceil(region.width * k));
        temp.height = Math.max(1, Math.ceil(region.height * k));
        const viewport = page.getViewport({ scale: k, offsetX: -region.x * k, offsetY: -region.y * k });
        const task = page.render({ canvas: temp, viewport });
        job = task;
        await task.promise;
        if (stopped) return;
        const angle = piece.rotation ?? 0;
        ctx.save();
        ctx.translate(
          (x + (angle === 90 || angle === 180 ? item.width : 0)) * factor,
          (y + (angle === 180 || angle === 270 ? item.height : 0)) * factor,
        );
        ctx.rotate((angle * Math.PI) / 180);
        ctx.drawImage(
          temp,
          0,
          0,
          region.width * k,
          region.height * k,
          0,
          0,
          region.width * k,
          region.height * k,
        );
        ctx.restore();
      }
      node.hidden = false;
    }
    node.hidden = true;
    const timer = setTimeout(
      () =>
        void paint()
          .catch(() => {
            if (!stopped) fail(true);
          })
          .finally(() => {
            temp.width = temp.height = 0;
            if (!stopped) onPreparationChange?.(false);
          }),
      35,
    );
    return () => {
      stopped = true;
      clearTimeout(timer);
      job?.cancel();
      node.width = node.height = 0;
    };
  }, [pdf, pages, sheet, thumb, attempt, previewPage, onPreparationChange]);
  return (
    <>
      <canvas ref={canvas} aria-label={thumb ? 'Source preview' : 'Output preview'} />
      {failed &&
        (thumb ? (
          <small>Unavailable</small>
        ) : (
          <button
            className="btn btn-secondary"
            onClick={() => {
              fail(false);
              retry(attempt + 1);
            }}
          >
            Retry failed preview
          </button>
        ))}
    </>
  );
}
export function Thumbnail({ piece, pages, pdf }: Source & { piece: Piece }) {
  const { width, height } = rect(pages[piece.page], piece.margins);
  return (
    <span className="cp-thumb">
      <PaperCanvas
        pdf={pdf}
        pages={pages}
        thumb
        sheet={{
          width,
          height,
          group: 0,
          offset: 0,
          layout: null,
          items: [{ piece, x: 0, y: 0, width, height, scale: 1 }],
        }}
      />
    </span>
  );
}
export function Preview({ sheet, ...source }: Source & { sheet: Output }) {
  const [zoom, set] = useState(1);
  const ratio = sheet.width / sheet.height;
  return (
    <>
      <div className="cp-stage" tabIndex={0} aria-label="Scrollable page preview">
        <div style={{ width: zoom * 100 + '%', height: zoom * 100 + '%' }}>
          <div
            className="cp-paper"
            style={{ width: 'min(100%, ' + 100 * ratio + 'cqh)', aspectRatio: String(ratio) }}
          >
            <PaperCanvas {...source} sheet={sheet} />
          </div>
        </div>
      </div>
      <div className="crop-row crop-view">
        <Action label="Zoom out" disabled={zoom <= 1} run={() => set(zoom - 0.5)}>
          <Minus size={16} />
        </Action>
        <Action label="Fit page" run={() => set(1)}>
          <Maximize size={14} />
          {zoom * 100}%
        </Action>
        <Action label="Zoom in" disabled={zoom >= 4} run={() => set(zoom + 0.5)}>
          <Plus size={16} />
        </Action>
        <span className="crop-space" />
        <span>{sizeLabel(sheet)}</span>
      </div>
    </>
  );
}
