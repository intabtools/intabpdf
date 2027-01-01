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
  const [doc, set] = useState<PdfDocument>();
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let stopped = false;
    let doc: PdfDocument | undefined;
    let cancel: (() => void) | undefined;
    void loadPdf(bytes, {
      stopAtErrors: true,
      onLoadingTask: (t) => {
        cancel = () => void t.destroy().catch(() => undefined);
      },
    })
      .then(async (result) => {
        if (stopped) {
          await destroyPdf(result);
          return;
        }
        doc = result;
        if (result.numPages !== sheets.length) throw Error('Unexpected page count');
        set(doc);
      })
      .catch(() => {
        if (!stopped) fail(true);
      });
    return () => {
      stopped = true;
      if (doc) void destroyPdf(doc).catch(() => undefined);
      else cancel?.();
    };
  }, [bytes, sheets.length, attempt]);
  if (failed)
    return (
      <div role="alert">
        Could not open the generated PDF.{' '}
        <button
          className="cp-link"
          onClick={() => {
            fail(false);
            retry(attempt + 1);
          }}
        >
          Retry preview
        </button>
      </div>
    );
  if (!doc) return <div role="status">Opening generated PDF…</div>;
  return (
    <Stage key={index} pdf={doc} pages={pages} sheet={sheets[index]} previewPage={index}>
      {children}
    </Stage>
  );
}
