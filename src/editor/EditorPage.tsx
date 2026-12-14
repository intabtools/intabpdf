import { useContext, useEffect, useReducer, useRef, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Hand,
  Layers,
  MoreVertical,
  MousePointer2,
  PanelLeft,
  PanelRight,
  Plus,
  Redo2,
  Save,
  SlidersHorizontal,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import DropZone, { type ReadFailure } from '../components/DropZone';
import ModalDialog from '../components/ModalDialog';
import NoticeBanner from '../components/NoticeBanner';
import { getPlatformType, openPdfInNewTab, platform, type OpenedFile } from '../platform';
import { destroyPdf, loadPdf, type PdfDocument } from '../viewer/renderPage';
import { ViewerContext } from '../viewer/viewerContextDef';
import { pdfProcessingService as service } from '../core/worker/service';
import {
  fits,
  height,
  inputLimit,
  width,
  type Geometry,
  type Point,
  type Rectangle,
  type Scene,
} from '../core/editor/scene';
import { history, newId } from './history';
import PageSurface, { type EditorToolMode } from './PageSurface';
import PageThumbnails from './PageThumbnails';
import EditorInspector from './EditorInspector';
import './editor.css';

type Session = {
  file: OpenedFile;
  pdf: PdfDocument;
  pages: Geometry[];
  initial: Scene;
  restored: boolean;
  readonlyPages: number[];
};

type MobileSheet = 'pages' | 'properties' | 'layers' | null;

const ZOOM_STEPS = [0.25, 0.5, 1, 1.375, 2, 4];
const message = (e: unknown) => (e instanceof Error ? e.message : 'Unable to process this PDF.');
const confirmLoss = () =>
  window.confirm('Close this session? Check that you have saved your editable PDF first.');

export default function EditorPage() {
  // Unmount the state owner on Close. An alternate React tree can otherwise
  // retain the previous session's entire input buffer until another render.
  const [generation, reset] = useReducer((value: number) => value + 1, 0);
  return <EditorSession key={generation} close={reset} />;
}

function EditorSession({ close }: { close: () => void }) {
  const viewer = useContext(ViewerContext);
  const [session, setSession] = useState<Session | null>(null);
  const [failed, setFailed] = useState<OpenedFile | null>(null);
  const [readFailure, setReadFailure] = useState<ReadFailure | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const current = useRef<AbortController | null>(null);
  const seq = useRef(0);

  useEffect(() => () => {
    current.current?.abort();
    current.current = null;
  }, []);
  useEffect(() => () => {
    if (session) void destroyPdf(session.pdf);
  }, [session]);

  async function open(file: OpenedFile | undefined, request: number, failure?: ReadFailure) {
    const job = current.current;
    if (!job || seq.current !== request) return;
    const signal = job.signal;
    try {
      if (failure) {
        setReadFailure(failure);
        return;
      }
      if (!file) throw new Error('Could not read this file.');
      const { pages, scene, background, readonlyPages = [] } = await service.execute(
        'editor-open',
        { buffer: file.bytes },
        { signal },
      );
      signal.throwIfAborted();
      const pdf = await loadPdf(background ?? file.bytes, {
        stopAtErrors: true,
        onLoadingTask: (task) => {
          signal.addEventListener('abort', () => void task.destroy().catch(() => {}), { once: true });
        },
      });
      if (signal.aborted || pdf.numPages !== pages.length) {
        await destroyPdf(pdf);
        throw new Error('The reader and editor disagree about page count.');
      }
      setSession({
        file,
        pdf,
        pages,
        initial: scene ?? { page: 0, id: newId(), objects: [] },
        restored: !!scene,
        readonlyPages,
      });
    } catch (e) {
      if (!signal.aborted) {
        setError(message(e));
        setFailed(file ?? null);
      }
    } finally {
      if (current.current === job) {
        current.current = null;
        setBusy(false);
      }
    }
  }

  if (session) return <Workspace session={session} close={close} />;

  return (
    <section className="ed ed-start">
      <ModalDialog
        isOpen={!!readFailure}
        onClose={() => setReadFailure(null)}
        title="Could not add files"
        description={
          <>
            <p>No files from this selection were added. These files could not be read.</p>
            <ul style={{ overflowWrap: 'anywhere', maxHeight: '30vh', overflowY: 'auto', marginTop: '8px' }}>
              {readFailure?.names.map((name, i) => (
                <li key={i}>
                  <bdi>{name}</bdi>
                </li>
              ))}
            </ul>
          </>
        }
        dismissOnBackdrop={false}
        showCloseButton={false}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
          <button type="button" className="btn btn-secondary" onClick={() => setReadFailure(null)}>
            Cancel import
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setReadFailure(null);
              readFailure?.retry();
            }}
          >
            Try again
          </button>
        </div>
      </ModalDialog>

      <h1>PDF editor</h1>
      <p>Add up to two rectangles on one page. Reopen a saved PDF here to keep editing.</p>

      {busy ? (
        <div className="ed-row">
          <span role="status">Checking PDF…</span>
          <button
            type="button"
            onClick={() => {
              current.current?.abort();
              current.current = null;
              setBusy(false);
            }}
          >
            Cancel
          </button>
        </div>
      ) : (
        <DropZone
          title="Open a PDF"
          ctaText="Choose PDF"
          subtitle="Local files up to 16 MiB and 50 pages"
          onFilesSelectedStart={(files) => {
            setReadFailure(null);
            setFailed(null);
            setError('');
            if (files[0].size > inputLimit) {
              setError('Choose a PDF up to 16 MiB.');
              return false;
            }
            current.current?.abort();
            current.current = new AbortController();
            setBusy(true);
            return ++seq.current;
          }}
          onFilesSelected={(files, id, failure) => void open(files[0], id!, failure)}
          onFileRejected={setError}
          onMultipleRejected={() => setError('Choose one PDF at a time.')}
        />
      )}

      {error && (
        <NoticeBanner variant="danger" role="alert" title="This file could not be opened for editing">
          {error}
        </NoticeBanner>
      )}
      {failed && (
        <button
          type="button"
          className="ed-secondary-btn"
          onClick={() => {
            if (getPlatformType() === 'web') {
              if (!openPdfInNewTab(failed.bytes, failed.name)) {
                setError('Allow a new tab to view the original PDF.');
              }
            } else {
              viewer?.loadFile(failed);
            }
          }}
        >
          View original PDF
        </button>
      )}
    </section>
  );
}

function Workspace({ session, close }: { session: Session; close: () => void }) {
  const { file, pages, pdf, initial, restored, readonlyPages } = session;
  const [state, dispatch] = useReducer(history, { past: [], current: initial, future: [] });
  const { current: scene } = state;
  const [saved, setSaved] = useState(initial);
  const [selected, select] = useState(initial.objects[0]?.id ?? '');
  const [page, setPage] = useState(initial.page);
  const [zoom, setZoom] = useState(0);
  const [mode, setMode] = useState<EditorToolMode>('select');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(restored ? 'Editable rectangles restored.' : '');
  const [busy, setBusy] = useState<'checking' | 'saving' | null>(null);
  const [showPages, setShowPages] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1100 : true,
  );
  const [showInspector, setShowInspector] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 960 : true,
  );
  const [mobileSheet, setMobileSheet] = useState<MobileSheet>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [showFullName, setShowFullName] = useState(false);
  const [keyboardOffset, setKeyboardOffset] = useState(0);

  const current = useRef<AbortController | null>(null);
  const wsRef = useRef<HTMLElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const dirty = scene !== saved;
  const g = pages[page];
  const pageReadonly = readonlyPages.includes(page);
  const objects = scene.objects;
  const item = objects.find((o) => o.id === selected);
  const locked = restored || !!objects.length;

  useBlocker(() => busy === 'saving' || ((dirty || !!busy) && !confirmLoss()));

  useEffect(() => () => {
    current.current?.abort();
    current.current = null;
  }, []);

  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy]);

  // Dismiss mobile sheets/menus on Escape or Android hardware Back before navigation
  useEffect(() => {
    if (!mobileSheet && !moreOpen && !showFullName) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMobileSheet(null);
        setMoreOpen(false);
        setShowFullName(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileSheet, moreOpen, showFullName]);

  // Track software keyboard height via visualViewport while a mobile sheet is open
  useEffect(() => {
    if (mobileSheet !== 'properties' && mobileSheet !== 'layers') return;
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const offset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      setKeyboardOffset(offset > 80 ? offset : 0);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      setKeyboardOffset(0);
    };
  }, [mobileSheet]);

  // Ensure selected object is not obscured when mobile Properties/Layers sheet opens
  useEffect(() => {
    if (mobileSheet !== 'properties' && mobileSheet !== 'layers') return;
    const frame = requestAnimationFrame(() => {
      const ws = wsRef.current;
      const sheet = sheetRef.current;
      if (!ws || !sheet) return;
      const viewport = ws.querySelector<HTMLElement>('.ed-viewport');
      const target = ws.querySelector<Element>('[data-selected-object="true"]');
      if (!viewport || !target) return;
      const vp = viewport.getBoundingClientRect();
      const sb = sheet.getBoundingClientRect();
      const obj = target.getBoundingClientRect();
      const visibleTop = vp.top + 8;
      const visibleBottom = sb.top - 12;
      if (obj.bottom > visibleBottom) {
        viewport.scrollTop += obj.bottom - visibleBottom;
      } else if (obj.top < visibleTop) {
        viewport.scrollTop -= visibleTop - obj.top;
      }
      if (obj.right > vp.right - 12) {
        viewport.scrollLeft += obj.right - (vp.right - 12);
      } else if (obj.left < vp.left + 12) {
        viewport.scrollLeft -= vp.left + 12 - obj.left;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [mobileSheet, selected, zoom, page]);

  function commit(next: Rectangle[]) {
    setError('');
    setNotice('');
    dispatch({ ...scene, page, objects: next });
  }

  function add() {
    const fill = objects.some((o) => o.fill === 'blue') ? 'orange' : 'blue';
    for (let y = 16; y + height <= g.height; y += height + 12) {
      for (let x = 16; x + width <= g.width; x += width + 12) {
        if (!fits(g, { x, y }) || objects.some((o) => Math.abs(o.x - x) < width && Math.abs(o.y - y) < height)) {
          continue;
        }
        const id = newId();
        commit([...objects, { id, x, y, fill }]);
        select(id);
        setMode('select');
        return;
      }
    }
    setError('No clear space for a rectangle on this page.');
  }

  function move(id: string, p: Point) {
    const prev = objects.find((o) => o.id === id);
    if (!prev) return;
    const x = Math.round(p.x * 1000) / 1000;
    const y = Math.round(p.y * 1000) / 1000;
    if (x === prev.x && y === prev.y) return;
    if (!fits(g, { x, y })) {
      setError('Stay inside the page and clear of links, annotations and fields.');
      return;
    }
    commit(objects.map((o) => (o.id === id ? { ...o, x, y } : o)));
  }

  function remove() {
    const next = objects.filter((o) => o.id !== selected);
    commit(next);
    select(next[0]?.id ?? '');
  }

  function step(action: 'undo' | 'redo') {
    const target = action === 'undo' ? state.past.at(-1) : state.future[0];
    if (!target) return;
    if (page !== target.page) {
      setReady(false);
      setPage(target.page);
    }
    dispatch(action);
    select(target.objects.find((o) => o.id === selected)?.id ?? target.objects[0]?.id ?? '');
    setError('');
    setNotice('');
  }

  function goToPage(nextPage: number) {
    if (nextPage < 0 || nextPage >= pages.length || nextPage === page || locked || busy) return;
    setReady(false);
    setError('');
    setPage(nextPage);
    setMobileSheet(null);
  }

  function stepZoom(dir: -1 | 1) {
    const currentZoom = zoom || 1;
    const idx = ZOOM_STEPS.findIndex((z) => z >= currentZoom);
    const nextIdx =
      dir > 0
        ? Math.min(ZOOM_STEPS.length - 1, idx === -1 ? ZOOM_STEPS.length - 1 : ZOOM_STEPS[idx] === currentZoom ? idx + 1 : idx)
        : Math.max(0, idx <= 0 ? 0 : idx - 1);
    const next = ZOOM_STEPS[nextIdx];
    if (next !== zoom) {
      setReady(false);
      setZoom(next);
    }
  }

  async function save(plain: boolean) {
    if (current.current || !ready) return;
    setMoreOpen(false);
    const job = new AbortController();
    current.current = job;
    setBusy('checking');
    setError('');
    setNotice('');
    try {
      const bytes = await service.execute(
        'editor-save',
        { buffer: file.bytes, scene, plain },
        { signal: job.signal },
      );
      job.signal.throwIfAborted();
      if (!platform.saveFile) throw new Error('File saving is unavailable.');
      setBusy('saving');
      const result = await platform.saveFile(
        bytes,
        file.name.replace(/\.pdf$/i, '') + (plain ? '-plain.pdf' : '-edited.pdf'),
        'application/pdf',
      );
      if (job.signal.aborted) return;
      if (!result?.saved) {
        if (result?.outcome === 'cancelled') {
          setNotice('Save cancelled. You can try again.');
          return;
        }
        throw new Error(result?.message || 'Could not save. Try again.');
      }
      if (result.outcome === 'saved' || result.outcome === 'replaced') {
        if (!plain) setSaved(scene);
        setNotice(result.cleanupWarning?.message || 'PDF saved.');
      } else {
        setNotice('Download started. Check your downloads before closing.');
      }
    } catch (e) {
      if (!job.signal.aborted) setError(message(e));
    } finally {
      if (current.current === job) {
        setBusy(null);
        current.current = null;
      }
    }
  }

  const canSave = ready && !pageReadonly && (!!objects.length || restored);
  const canPlain = ready && (!!objects.length || restored);

  const hasBottomSheet = mobileSheet === 'properties' || mobileSheet === 'layers';
  const effectiveKbOffset = hasBottomSheet ? keyboardOffset : 0;
  const kbOpen = effectiveKbOffset > 0;
  const pageLockTitle = locked
    ? 'Only one page can be edited per session. Delete all rectangles to switch pages.'
    : undefined;

  return (
    <section
      ref={wsRef}
      className={`ed-ws${hasBottomSheet ? ' has-sheet' : ''}${kbOpen ? ' kb-open' : ''}`}
      style={kbOpen ? ({ '--ed-kb-offset': `${effectiveKbOffset}px` } as React.CSSProperties) : undefined}
      aria-label="PDF editor workspace"
      onKeyDown={(e) => {
        if (
          busy ||
          e.nativeEvent.isComposing ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLSelectElement
        ) {
          return;
        }
        const k = e.key.toLowerCase();
        if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y')) {
          e.preventDefault();
          step(k === 'y' || e.shiftKey ? 'redo' : 'undo');
        } else if (!e.ctrlKey && !e.metaKey && !e.altKey && (k === 'v' || k === 'h')) {
          setMode(k === 'v' ? 'select' : 'pan');
        } else if (item && ready) {
          const delta = e.shiftKey ? 10 : 1;
          if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
            e.preventDefault();
            move(item.id, {
              x: item.x + delta * (Number(k === 'arrowright') - Number(k === 'arrowleft')),
              y: item.y + delta * (Number(k === 'arrowdown') - Number(k === 'arrowup')),
            });
          }
          if (e.key === 'Delete') {
            e.preventDefault();
            remove();
          }
        }
      }}
    >
      {/* Top document bar */}
      <header className="ed-topbar">
        <div className="ed-topbar-left">
          <button
            type="button"
            className="ed-btn ed-close-btn"
            aria-label="Close"
            disabled={!!busy}
            onClick={() => {
              if (!dirty || confirmLoss()) close();
            }}
          >
            <ArrowLeft size={17} aria-hidden="true" />
            <span>Close</span>
          </button>
          <div className="ed-doc-title-wrap">
            <button
              type="button"
              className="ed-doc-title"
              title={file.name}
              aria-label={`Document filename: ${file.name}`}
              aria-expanded={showFullName}
              onClick={() => setShowFullName((v) => !v)}
            >
              {file.name}
            </button>
            {showFullName && (
              <div className="ed-filename-popover" role="status">
                <span>{file.name}</span>
                <button
                  type="button"
                  className="ed-panel-close"
                  aria-label="Dismiss filename"
                  onClick={() => setShowFullName(false)}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
          {dirty && (
            <span className="ed-dirty-pill" title="Unsaved changes">
              <span className="ed-dirty-dot" aria-hidden="true" />
              <span className="ed-dirty-label">Unsaved</span>
            </span>
          )}
        </div>

        <div className="ed-topbar-right">
          <button
            type="button"
            className="ed-btn ed-icon-btn"
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            disabled={!!busy || !state.past.length}
            onClick={() => step('undo')}
          >
            <Undo2 size={17} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ed-btn ed-icon-btn"
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
            disabled={!!busy || !state.future.length}
            onClick={() => step('redo')}
          >
            <Redo2 size={17} aria-hidden="true" />
          </button>

          {busy ? (
            <div className="ed-busy-group">
              <span className="ed-busy-text" role="status">
                {busy === 'checking' ? 'Checking output…' : 'Saving…'}
              </span>
              {busy === 'checking' && (
                <button
                  type="button"
                  className="ed-btn"
                  onClick={() => {
                    current.current?.abort();
                    current.current = null;
                    setBusy(null);
                    setNotice('Save cancelled.');
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
          ) : (
            <>
              <button
                type="button"
                className="ed-btn ed-desktop-only"
                disabled={!canPlain}
                onClick={() => void save(true)}
              >
                <Download size={16} aria-hidden="true" />
                <span>Export plain PDF</span>
              </button>
              <button
                type="button"
                className="ed-btn ed-primary"
                aria-label="Save PDF"
                disabled={!canSave}
                onClick={() => void save(false)}
              >
                <Save size={16} aria-hidden="true" />
                <span>Save PDF</span>
              </button>
              <div className="ed-more-wrap ed-mobile-only">
                <button
                  type="button"
                  className="ed-btn ed-icon-btn"
                  aria-label="More save options"
                  aria-expanded={moreOpen}
                  onClick={() => setMoreOpen((v) => !v)}
                >
                  <MoreVertical size={17} aria-hidden="true" />
                </button>
                {moreOpen && (
                  <div className="ed-more-menu" role="menu">
                    <div className="ed-more-filename" title={file.name}>
                      {file.name}
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!canPlain}
                      onClick={() => void save(true)}
                    >
                      <Download size={16} aria-hidden="true" />
                      <span>Export plain PDF</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </header>

      {/* Secondary editing & view toolbar */}
      <div className="ed-subbar" role="toolbar" aria-label="Editing tools">
        <div className="ed-tool-group ed-desktop-only">
          <button
            type="button"
            className="ed-btn ed-icon-btn"
            aria-label="Toggle pages panel"
            aria-pressed={showPages}
            title="Toggle pages panel"
            onClick={() => setShowPages((v) => !v)}
          >
            <PanelLeft size={16} aria-hidden="true" />
          </button>
          <span className="ed-tool-sep" aria-hidden="true" />
          <button
            type="button"
            className="ed-btn"
            aria-pressed={mode === 'select'}
            title="Select & move (V)"
            onClick={() => setMode('select')}
          >
            <MousePointer2 size={16} aria-hidden="true" />
            <span>Select</span>
          </button>
          <button
            type="button"
            className="ed-btn"
            aria-pressed={mode === 'pan'}
            title="Pan canvas (H)"
            onClick={() => setMode('pan')}
          >
            <Hand size={16} aria-hidden="true" />
            <span>Pan</span>
          </button>
          <button
            type="button"
            className="ed-btn"
            disabled={!ready || objects.length >= 2}
            onClick={add}
          >
            <Plus size={16} aria-hidden="true" />
            <span>Add rectangle</span>
          </button>
        </div>

        <div className="ed-view-group">
          <button
            type="button"
            className="ed-btn ed-icon-btn ed-mobile-only"
            aria-label="Page thumbnails"
            aria-pressed={mobileSheet === 'pages'}
            onClick={() => setMobileSheet((s) => (s === 'pages' ? null : 'pages'))}
          >
            <PanelLeft size={16} aria-hidden="true" />
          </button>

          <div className="ed-page-nav" title={pageLockTitle}>
            <button
              type="button"
              className="ed-btn ed-icon-btn"
              aria-label="Previous page"
              title={pageLockTitle}
              disabled={locked || !!busy || page <= 0}
              onClick={() => goToPage(page - 1)}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <select
              aria-label="Page"
              className="ed-select"
              title={pageLockTitle}
              value={page}
              disabled={locked || !!busy}
              onChange={(e) => goToPage(+e.target.value)}
            >
              {pages.map((_, i) => (
                <option value={i} key={i}>
                  Page {i + 1} of {pages.length}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ed-btn ed-icon-btn"
              aria-label="Next page"
              title={pageLockTitle}
              disabled={locked || !!busy || page >= pages.length - 1}
              onClick={() => goToPage(page + 1)}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="ed-zoom-group">
            <button
              type="button"
              className="ed-btn ed-icon-btn ed-desktop-only"
              aria-label="Zoom out"
              disabled={!!busy || zoom === ZOOM_STEPS[0]}
              onClick={() => stepZoom(-1)}
            >
              <ZoomOut size={16} aria-hidden="true" />
            </button>
            <select
              aria-label="Zoom"
              className="ed-select"
              value={zoom}
              disabled={!!busy}
              onChange={(e) => {
                setReady(false);
                setZoom(+e.target.value);
              }}
            >
              <option value="0">Fit width</option>
              {ZOOM_STEPS.map((z) => (
                <option key={z} value={z}>
                  {z * 100}%
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ed-btn ed-icon-btn ed-desktop-only"
              aria-label="Zoom in"
              disabled={!!busy || zoom === ZOOM_STEPS[ZOOM_STEPS.length - 1]}
              onClick={() => stepZoom(1)}
            >
              <ZoomIn size={16} aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            className="ed-btn ed-icon-btn ed-desktop-only"
            aria-label="Toggle properties panel"
            aria-pressed={showInspector}
            onClick={() => setShowInspector((v) => !v)}
          >
            <PanelRight size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Inline status/error alerts above canvas when relevant on mobile or collapsed desktop */}
      {(error || pageReadonly || notice) && (
        <div className="ed-alerts" aria-live="polite">
          {error && (
            <NoticeBanner role="alert" variant="danger" onDismiss={() => setError('')}>
              {error}
            </NoticeBanner>
          )}
          {pageReadonly && (
            <NoticeBanner role="status" variant="warning">
              This page has existing modification metadata. Editable saving is disabled; use Export plain PDF or choose another page.
            </NoticeBanner>
          )}
          {notice && (
            <div className="ed-status-pill" role="status">
              {notice}
            </div>
          )}
        </div>
      )}

      {/* Main 3-column desktop / central mobile workspace */}
      <div className="ed-main">
        {showPages && (
          <aside className="ed-left-panel ed-desktop-only" aria-label="Pages panel">
            <div className="ed-panel-head">
              <span>Pages ({pages.length})</span>
              <button
                type="button"
                className="ed-panel-close"
                aria-label="Collapse pages panel"
                onClick={() => setShowPages(false)}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            <PageThumbnails
              pdf={pdf}
              pages={pages}
              activePage={page}
              locked={locked}
              busy={!!busy}
              onSelectPage={goToPage}
            />
          </aside>
        )}

        <div className="ed-canvas-wrap" inert={!!busy || !ready}>
          <PageSurface
            key={`${page}-${zoom}`}
            pdf={pdf}
            page={page}
            g={g}
            zoom={zoom}
            mode={mode}
            objects={objects}
            selected={selected}
            select={select}
            move={move}
            ready={setReady}
            error={setError}
          />
        </div>

        {showInspector && (
          <aside className="ed-right-panel ed-desktop-only" aria-label="Properties and layers panel">
            <div className="ed-panel-head">
              <span>Properties &amp; Layers</span>
              <button
                type="button"
                className="ed-panel-close"
                aria-label="Collapse properties panel"
                onClick={() => setShowInspector(false)}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            <EditorInspector
              objects={objects}
              selected={selected}
              item={item}
              ready={ready}
              busy={!!busy}
              onSelect={select}
              onAdd={add}
              onMove={move}
              onRemove={remove}
            />
          </aside>
        )}
      </div>

      {/* Mobile / narrow bottom editing bar */}
      <nav className="ed-bottom-bar ed-mobile-only" aria-label="Mobile editing toolbar">
        <button
          type="button"
          className="ed-bottom-btn"
          aria-pressed={mode === 'select'}
          onClick={() => setMode('select')}
        >
          <MousePointer2 size={18} aria-hidden="true" />
          <span>Select</span>
        </button>
        <button
          type="button"
          className="ed-bottom-btn"
          aria-pressed={mode === 'pan'}
          onClick={() => setMode('pan')}
        >
          <Hand size={18} aria-hidden="true" />
          <span>Pan</span>
        </button>
        <button
          type="button"
          className="ed-bottom-btn"
          aria-label="Add rectangle"
          disabled={!ready || objects.length >= 2}
          onClick={add}
        >
          <Plus size={18} aria-hidden="true" />
          <span>Add</span>
        </button>
        <button
          type="button"
          className="ed-bottom-btn"
          aria-pressed={mobileSheet === 'properties'}
          onClick={() => setMobileSheet((s) => (s === 'properties' ? null : 'properties'))}
        >
          <SlidersHorizontal size={18} aria-hidden="true" />
          <span>Properties</span>
        </button>
        <button
          type="button"
          className="ed-bottom-btn"
          aria-pressed={mobileSheet === 'layers'}
          onClick={() => setMobileSheet((s) => (s === 'layers' ? null : 'layers'))}
        >
          <Layers size={18} aria-hidden="true" />
          <span>Layers</span>
        </button>
      </nav>

      {/* Mobile contextual sheets & page-navigation drawer */}
      {mobileSheet === 'pages' && (
        <div
          className="ed-drawer-backdrop ed-mobile-only"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileSheet(null);
          }}
        >
          <aside className="ed-mobile-drawer" aria-label="Page navigation">
            <div className="ed-panel-head">
              <span>Pages ({pages.length})</span>
              <button
                type="button"
                className="ed-panel-close"
                aria-label="Close pages"
                onClick={() => setMobileSheet(null)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <PageThumbnails
              pdf={pdf}
              pages={pages}
              activePage={page}
              locked={locked}
              busy={!!busy}
              onSelectPage={goToPage}
            />
          </aside>
        </div>
      )}

      {(mobileSheet === 'properties' || mobileSheet === 'layers') && (
        <section
          ref={sheetRef}
          className="ed-sheet ed-mobile-only"
          aria-label={mobileSheet === 'properties' ? 'Object properties' : 'Layers'}
          onFocusCapture={(e) => {
            if (e.target instanceof HTMLInputElement) {
              const target = e.target;
              requestAnimationFrame(() => target.scrollIntoView({ block: 'nearest' }));
            }
          }}
        >
          <div className="ed-sheet-handle" aria-hidden="true" />
          <div className="ed-sheet-head">
            <span>{mobileSheet === 'properties' ? 'Properties' : 'Layers'}</span>
            <button
              type="button"
              className="ed-btn ed-sheet-done"
              onClick={() => setMobileSheet(null)}
            >
              Done
            </button>
          </div>
          <div className="ed-sheet-scroll">
            <EditorInspector
              objects={objects}
              selected={selected}
              item={item}
              ready={ready}
              busy={!!busy}
              section={mobileSheet}
              onSelect={select}
              onAdd={add}
              onMove={move}
              onRemove={remove}
            />
          </div>
        </section>
      )}
    </section>
  );
}
