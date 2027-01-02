import { useEffect, useState, type ReactNode } from 'react';
import { destroyPdf, loadPdf, type PdfDocument } from '../../../viewer/renderPage';
import type { PageGeometry } from '../../../core/pageGeometry';
import { Stage } from './Stage';
import type { Output } from './model';

export function ResultPreview({
  bytes,
  pages,
  sheets,
  index,
  children,
}: {
  bytes: Uint8Array;
  pages: PageGeometry[];
  sheets: Output[];
  index: number;
  children: ReactNode;
}) {
  const [state, setState] = useState<{ bytes: Uint8Array; attempt: number; doc?: PdfDocument; failed?: boolean }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let stopped = false;
    let activeDoc: PdfDocument | undefined;
    let destroyed = false;
    let cancel: (() => void) | undefined;
    const dispose = async (target: PdfDocument) => {
      if (destroyed) return;
      destroyed = true;
      await destroyPdf(target).catch(() => undefined);
    };
    void loadPdf(bytes, {
      stopAtErrors: true,
      onLoadingTask: (t) => {
        cancel = () => void t.destroy().catch(() => undefined);
      },
    })
      .then(async (result) => {
        // destroyPdf owns this same task once loading completes, even on a
        // page-count mismatch. Retrying must not cancel it a second time.
        cancel = undefined;
        if (stopped) {
          await dispose(result);
          return;
        }
        if (result.numPages !== sheets.length) {
          await dispose(result);
          throw new Error('Unexpected page count');
        }
        activeDoc = result;
        setState({ bytes, attempt, doc: result });
      })
      .catch(() => {
        cancel = undefined;
        if (!stopped) setState({ bytes, attempt, failed: true });
      });
    return () => {
      stopped = true;
      if (activeDoc) void dispose(activeDoc);
      else cancel?.();
    };
  }, [bytes, sheets.length, attempt]);

  const current = state && state.bytes === bytes && state.attempt === attempt ? state : undefined;
  if (current?.failed)
    return (
      <div role="alert">
        Could not open the generated PDF.{' '}
        <button
          className="cp-link"
          onClick={() => retry((n) => n + 1)}
        >
          Retry preview
        </button>
      </div>
    );
  if (!current?.doc) return <div role="status">Opening generated PDF…</div>;
  return (
    <Stage key={index} pdf={current.doc} pages={pages} sheet={sheets[index]} previewPage={index}>
      {children}
    </Stage>
  );
}
