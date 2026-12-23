import { useEffect, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import ModalDialog from '../../../components/ModalDialog';
import type { PdfDocument } from '../../../viewer/renderPage';
import type { ImageResult } from './batchCompress';

function Preview({ bytes, name, close }: { bytes: Uint8Array; name: string; close: () => void }) {
  const [doc, setDoc] = useState<PdfDocument>();
  const [number, setNumber] = useState(1);
  const [zoom, setZoom] = useState(false);
  const [failed, setFailed] = useState(false);
  const [painted, setPainted] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let closed = false;
    let release: (() => Promise<void>) | undefined;
    void import('../../../viewer/renderPage')
      .then(async ({ loadPdf, destroyPdf }) => {
        if (closed) return;
        const pdf = await loadPdf(bytes, { isImageDecoderSupported: false });
        if (closed) return destroyPdf(pdf);
        release = () => destroyPdf(pdf);
        setDoc(pdf);
      })
      .catch(() => {
        if (!closed) setFailed(true);
      });
    return () => {
      closed = true;
      void release?.().catch(() => {});
    };
  }, [bytes]);

  useEffect(() => {
    const target = canvas.current;
    if (!doc || !target) return;
    let closed = false;
    let cancel: (() => void) | undefined;
    void doc
      .getPage(number)
      .then(async (page) => {
        if (closed) return;
        try {
          const size = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({
            scale: Math.min(2, 1800 / Math.max(size.width, size.height)),
          });
          target.width = Math.max(1, Math.ceil(viewport.width));
          target.height = Math.max(1, Math.ceil(viewport.height));
          const task = page.render({ canvas: target, viewport });
          cancel = () => task.cancel();
          await task.promise;
          if (!closed) setPainted(number);
        } finally {
          page.cleanup();
        }
      })
      .catch(() => {
        if (!closed) setFailed(true);
      });
    return () => {
      closed = true;
      cancel?.();
      target.width = target.height = 0;
    };
  }, [doc, number]);

  function move(next: number) {
    setPainted(0);
    setNumber(next);
  }

  return (
    <ModalDialog
      isOpen
      title="Image-only preview"
      description={name}
      closeLabel="Close preview"
      onClose={close}
      maxWidth="840px"
    >
      {failed ? (
        <p role="alert">Preview unavailable. Close and try again.</p>
      ) : (
        <>
          <div
            style={{
              display: 'flex',
              gap: 6,
              alignItems: 'center',
              flexWrap: 'wrap',
              marginBlock: 8,
            }}
          >
            <button
              type="button"
              className="preset-chip"
              disabled={number === 1}
              onClick={() => move(number - 1)}
            >
              Previous
            </button>
            <span role="status">
              {painted === number ? `Page ${number} of ${doc?.numPages}` : 'Loading page…'}
            </span>
            <button
              type="button"
              className="preset-chip"
              disabled={!doc || number >= doc.numPages}
              onClick={() => move(number + 1)}
            >
              Next
            </button>
            <button
              type="button"
              className="preset-chip"
              aria-pressed={zoom}
              onClick={() => setZoom(!zoom)}
            >
              {zoom ? 'Fit width' : 'Zoom in'}
            </button>
          </div>
          <div
            style={{ maxHeight: '62dvh', overflow: 'auto' }}
            tabIndex={0}
            role="region"
            aria-label="Preview page"
          >
            <canvas
              ref={canvas}
              hidden={painted !== number}
              aria-label={`Output page ${number}`}
              style={{ width: zoom ? '200%' : '100%', maxWidth: 'none', height: 'auto' }}
            />
          </div>
        </>
      )}
    </ModalDialog>
  );
}

export default function ImageOnlyResults({
  results,
  output,
  zip,
}: {
  results: ImageResult[];
  output: Uint8Array;
  zip: boolean;
}) {
  const [preview, setPreview] = useState<ImageResult>();
  return (
    <div
      style={{
        display: 'grid',
        gap: 10,
        fontSize: 13,
        lineHeight: 1.5,
        overflowWrap: 'anywhere',
        textAlign: 'left',
        marginTop: 10,
      }}
    >
      {zip && (
        <div>ZIP size: {output.length.toLocaleString()} bytes. Targets apply to each PDF.</div>
      )}
      <div>
        Image-only copies lose searchable text and interactive features. Preview small print before
        saving.
      </div>
      {results.map((result) => {
        const { name, actualBytes, originalBytes, targetBytes, targetMet, smallerThanOriginal } =
          result;
        const percent = (Math.abs(actualBytes - originalBytes) * 100) / originalBytes;
        return (
          <div
            key={name}
            style={{
              background: 'var(--surface-2)',
              padding: 12,
              borderRadius: 'var(--radius-sm)',
            }}
          >
            {zip && <strong>{name}</strong>}
            {targetBytes !== undefined && (
              <div>
                {targetMet ? 'Target met' : 'Target not reached'} · {targetBytes.toLocaleString()}{' '}
                bytes requested
              </div>
            )}
            <div>
              Original {originalBytes.toLocaleString()} → Output {actualBytes.toLocaleString()}{' '}
              bytes
            </div>
            <div>
              {percent.toFixed(1)}%{' '}
              {smallerThanOriginal
                ? 'reduction'
                : actualBytes === originalBytes
                  ? 'change'
                  : 'increase'}{' '}
              · {result.dpi} DPI ·{' '}
              {result.jpegQuality === undefined
                ? 'Black & white (1-bit) · Flate'
                : `JPEG ${Math.round(result.jpegQuality * 100)}%`}
            </div>
            {result.warnings.slice(1).map((message) => (
              <div key={message}>{message}</div>
            ))}
            <button
              type="button"
              className="btn btn-secondary sm"
              style={{ marginTop: 8 }}
              aria-label={zip ? `Preview ${name}` : 'Preview output'}
              onClick={() => setPreview(result)}
            >
              <Eye size={15} /> Preview output
            </button>
          </div>
        );
      })}
      {preview && (
        <Preview
          name={preview.name}
          bytes={output.subarray(preview.offset, preview.offset + preview.actualBytes)}
          close={() => setPreview(undefined)}
        />
      )}
    </div>
  );
}
