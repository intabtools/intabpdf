import { useContext, useEffect, useReducer, useRef, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Hand,
  Layers,
  Magnet,
  MoreVertical,
  MousePointer2,
  PanelLeft,
  PanelRight,
  Plus,
  Redo2,
  Save,
  SlidersHorizontal,
  SquareDashedMousePointer,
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
  alignSelection,
  buildClipboard,
  cleanupGroups,
  distributeSelection,
  expandSelectionToRoots,
  groupSelection,
  pasteClipboard,
  reorderSelection,
  rotateSelectionObjects,
  ungroupSelection,
  type AlignMode,
  type ClipboardData,
  type DistributeAxis,
  type LayerOrderOp,
} from '../core/editor/actions';
import {
  MAX_STROKE_WIDTH,
  MIN_OBJECT_SIZE,
  normalizeAngle,
  resizeBoxTopLeft,
} from '../core/editor/geometry';
import {
  colors,
  createRect,
  fits,
  height,
  inputLimit,
  MAX_OBJECTS_PER_PAGE,
  normalizeOpacity,
  validHexColor,
  width,
  type Geometry,
  type PageScene,
  type RectObject,
  type Scene,
} from '../core/editor/scene';
import { changedPageBetween, history, newId } from './history';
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
        initial: scene ?? { id: newId(), pages: [] },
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
      <p>Add, resize, rotate and style rectangles locally. Reopen a saved PDF here to keep editing.</p>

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
  const [selectionByPage, setSelectionByPage] = useState<Record<number, string[]>>(() =>
    initial.pages[0]?.objects[0] ? { [initial.pages[0].page]: [initial.pages[0].objects[0].id] } : {},
  );
  const [page, setPage] = useState(initial.pages[0]?.page ?? 0);
  const [zoom, setZoom] = useState(0);
  const [mode, setMode] = useState<EditorToolMode>('select');
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [clipboard, setClipboard] = useState<ClipboardData | null>(null);
  const [preview, setPreview] = useState<RectObject | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(restored ? 'Editable objects restored.' : '');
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
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [keyboardOffset, setKeyboardOffset] = useState(0);

  const current = useRef<AbortController | null>(null);
  const wsRef = useRef<HTMLElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const stayButtonRef = useRef<HTMLButtonElement>(null);
  const dismissHistoryPrompt = useRef(false);
  const dirty = scene !== saved;
  const g = pages[page];
  const pageReadonly = readonlyPages.includes(page);
  const currentPageScene: PageScene = scene.pages.find((p) => p.page === page) ?? {
    page,
    objects: [],
    groups: [],
  };
  const objects = currentPageScene.objects;
  const selectedIds = expandSelectionToRoots(currentPageScene, selectionByPage[page] ?? []);
  const editCounts = new Map(scene.pages.map((p) => [p.page, p.objects.length] as const));

  const blocker = useBlocker(({ historyAction }) => {
    if (busy === 'saving') return true;
    if (!dirty && !busy) return false;
    if (historyAction === 'POP' && confirmCloseOpen) {
      dismissHistoryPrompt.current = true;
    }
    return true;
  });

  useEffect(() => {
    if (blocker.state === 'blocked' && dismissHistoryPrompt.current) {
      dismissHistoryPrompt.current = false;
      blocker.reset();
      setConfirmCloseOpen(false);
    }
  }, [blocker]);

  const stayHere = () => {
    setConfirmCloseOpen(false);
    blocker.reset?.();
  };

  const confirmLeave = () => {
    if (busy === 'saving') return;
    setConfirmCloseOpen(false);
    current.current?.abort();
    current.current = null;
    if (blocker.state === 'blocked') {
      blocker.proceed();
    } else {
      close();
    }
  };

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

  // Dismiss mobile sheets/menus on Escape, and guard Android hardware Back before navigation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (mobileSheet || moreOpen || showFullName) {
        e.preventDefault();
        setMobileSheet(null);
        setMoreOpen(false);
        setShowFullName(false);
        return;
      }
      if (e.code === 'BrowserBack' && !confirmCloseOpen && (dirty || !!busy)) {
        e.preventDefault();
        setConfirmCloseOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileSheet, moreOpen, showFullName, confirmCloseOpen, dirty, busy]);

  // Dismiss mobile popovers when tapping outside them
  useEffect(() => {
    if (!moreOpen && !showFullName) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (moreOpen && !target?.closest('.ed-more-wrap')) setMoreOpen(false);
      if (showFullName && !target?.closest('.ed-doc-title-wrap')) setShowFullName(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [moreOpen, showFullName]);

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

  const selectionKey = selectedIds.join(',');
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
  }, [mobileSheet, selectionKey, zoom, page]);

  function setPageSelection(ids: string[], targetPage = page) {
    setSelectionByPage((prev) => ({ ...prev, [targetPage]: ids }));
  }

  function handleSelectIds(ids: string[], selectMode: 'replace' | 'toggle' | 'add' = 'replace') {
    const incoming = expandSelectionToRoots(currentPageScene, ids);
    if (selectMode === 'replace') {
      setPageSelection(incoming);
      return;
    }
    if (selectMode === 'add') {
      const combined = new Set([...selectedIds, ...incoming]);
      setPageSelection(objects.filter((o) => combined.has(o.id)).map((o) => o.id));
      return;
    }
    const next = new Set(selectedIds);
    const allPresent = incoming.length > 0 && incoming.every((id) => next.has(id));
    for (const id of incoming) {
      if (allPresent) next.delete(id);
      else next.add(id);
    }
    setPageSelection(objects.filter((o) => next.has(o.id)).map((o) => o.id));
  }

  function commitPageScene(nextPageScene: PageScene, targetPage = page): boolean {
    if (!nextPageScene.objects.every((o) => fits(pages[targetPage], o))) {
      setError('Stay inside the page and clear of links, annotations and fields.');
      return false;
    }
    const normalized = cleanupGroups(nextPageScene);
    setError('');
    setNotice('');
    setPreview(null);
    const remaining = scene.pages.filter((p) => p.page !== targetPage);
    const nextPages =
      normalized.objects.length > 0
        ? [...remaining, normalized].sort((a, b) => a.page - b.page)
        : remaining;
    dispatch({ id: scene.id, pages: nextPages });
    return true;
  }

  function add() {
    if (objects.length >= MAX_OBJECTS_PER_PAGE) return;
    const fillColor = objects.some((o) => o.fillColor === colors.blue) ? colors.orange : colors.blue;
    for (let y = 16; y + height <= g.height; y += height + 12) {
      for (let x = 16; x + width <= g.width; x += width + 12) {
        const candidate = createRect(newId(), x, y, fillColor);
        if (
          !fits(g, candidate) ||
          objects.some((o) => Math.abs(o.x - x) < width && Math.abs(o.y - y) < height)
        ) {
          continue;
        }
        commitPageScene({ ...currentPageScene, objects: [...objects, candidate] });
        setPageSelection([candidate.id]);
        setMode('select');
        return;
      }
    }
    setError('No clear space for a rectangle on this page.');
  }

  function commitProps(
    id: string,
    patch: {
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      changedAxis?: 'width' | 'height';
      rotation?: number;
      aspectLocked?: boolean;
      fillEnabled?: boolean;
      fillColor?: string;
      strokeEnabled?: boolean;
      strokeColor?: string;
      strokeWidth?: number;
      opacity?: number;
    },
  ) {
    const prev = objects.find((o) => o.id === id);
    if (!prev) return;
    let updated: RectObject = { ...prev };

    if (patch.aspectLocked !== undefined) updated.aspectLocked = patch.aspectLocked;
    if (patch.fillEnabled !== undefined) updated.fillEnabled = patch.fillEnabled;
    if (patch.fillColor !== undefined && validHexColor(patch.fillColor)) {
      updated.fillColor = patch.fillColor;
    }
    if (patch.strokeEnabled !== undefined) updated.strokeEnabled = patch.strokeEnabled;
    if (patch.strokeColor !== undefined && validHexColor(patch.strokeColor)) {
      updated.strokeColor = patch.strokeColor;
    }
    if (!updated.fillEnabled && !updated.strokeEnabled) updated.fillEnabled = true;

    if (patch.strokeWidth !== undefined && Number.isFinite(patch.strokeWidth)) {
      updated.strokeWidth = Math.min(MAX_STROKE_WIDTH, Math.max(0.5, patch.strokeWidth));
    }
    if (patch.opacity !== undefined) {
      updated.opacity = normalizeOpacity(patch.opacity);
    }

    if (patch.width !== undefined && patch.height !== undefined) {
      const sized = resizeBoxTopLeft(
        updated,
        patch.width,
        patch.height,
        updated.aspectLocked,
        patch.changedAxis ?? 'width',
        MIN_OBJECT_SIZE,
      );
      updated = { ...updated, ...sized };
    }
    if (patch.x !== undefined && Number.isFinite(patch.x)) updated.x = patch.x;
    if (patch.y !== undefined && Number.isFinite(patch.y)) updated.y = patch.y;
    if (patch.rotation !== undefined && Number.isFinite(patch.rotation)) {
      updated.rotation = normalizeAngle(patch.rotation);
    }

    if (JSON.stringify(updated) === JSON.stringify(prev)) return;
    commitPageScene({
      ...currentPageScene,
      objects: objects.map((o) => (o.id === id ? updated : o)),
    });
  }

  function duplicateSelected() {
    const snap = buildClipboard(currentPageScene, selectedIds);
    if (!snap) return;
    const pasted = pasteClipboard(g, currentPageScene, snap, newId);
    if (!pasted) {
      setError('No clear space to duplicate the selection.');
      return;
    }
    if (commitPageScene(pasted.nextPageScene)) {
      setPageSelection(pasted.pastedIds);
      setMode('select');
    }
  }

  function copySelected() {
    const snap = buildClipboard(currentPageScene, selectedIds);
    if (!snap) return;
    setClipboard(snap);
    setNotice(
      `Copied ${snap.objects.length} ${snap.objects.length === 1 ? 'object' : 'objects'}.`,
    );
  }

  function cutSelected() {
    const snap = buildClipboard(currentPageScene, selectedIds);
    if (!snap) return;
    setClipboard(snap);
    const removed = new Set(snap.objects.map((o) => o.id));
    const nextObjects = objects.filter((o) => !removed.has(o.id));
    commitPageScene({ ...currentPageScene, objects: nextObjects });
    setPageSelection(nextObjects[0] ? [nextObjects[0].id] : []);
  }

  function pasteSaved() {
    if (!clipboard) return;
    const pasted = pasteClipboard(g, currentPageScene, clipboard, newId);
    if (!pasted) {
      setError('No clear space to paste on this page.');
      return;
    }
    if (commitPageScene(pasted.nextPageScene)) {
      setPageSelection(pasted.pastedIds);
      setMode('select');
    }
  }

  function groupSelected() {
    const next = groupSelection(currentPageScene, selectedIds, newId);
    if (next) commitPageScene(next);
  }

  function ungroupSelected() {
    const next = ungroupSelection(currentPageScene, selectedIds);
    if (next) commitPageScene(next);
  }

  function orderSelected(op: LayerOrderOp) {
    const next = reorderSelection(currentPageScene, selectedIds, op);
    if (next) commitPageScene(next);
  }

  function alignSelected(alignMode: AlignMode) {
    const next = alignSelection(g, currentPageScene, selectedIds, alignMode);
    if (!next) {
      setError('Cannot align here while staying inside page and clear of annotations.');
      return;
    }
    commitPageScene(next);
  }

  function distributeSelected(axis: DistributeAxis) {
    const next = distributeSelection(g, currentPageScene, selectedIds, axis);
    if (!next) {
      setError('Cannot distribute here while staying inside page and clear of annotations.');
      return;
    }
    commitPageScene(next);
  }

  function rotateSelected(deltaDeg: number) {
    const next = rotateSelectionObjects(currentPageScene, selectedIds, deltaDeg);
    commitPageScene(next);
  }

  function remove() {
    if (!selectedIds.length) return;
    const del = new Set(selectedIds);
    const nextObjects = objects.filter((o) => !del.has(o.id));
    commitPageScene({ ...currentPageScene, objects: nextObjects });
    setPageSelection(nextObjects[0] ? [nextObjects[0].id] : []);
  }

  function step(action: 'undo' | 'redo') {
    const target = action === 'undo' ? state.past.at(-1) : state.future[0];
    if (!target) return;
    const diffPage = changedPageBetween(scene, target);
    const targetPage = diffPage ?? page;
    if (page !== targetPage) {
      setReady(false);
      setPage(targetPage);
    }
    dispatch(action);
    const nextPage = target.pages.find((p) => p.page === targetPage);
    const nextIds = new Set(nextPage?.objects.map((o) => o.id) ?? []);
    const existingSel = (selectionByPage[targetPage] ?? []).filter((id) => nextIds.has(id));
    setPageSelection(
      existingSel.length
        ? existingSel
        : nextPage?.objects[0]
          ? [nextPage.objects[0].id]
          : [],
      targetPage,
    );
    setPreview(null);
    setError('');
    setNotice('');
  }

  function goToPage(nextPage: number) {
    if (nextPage < 0 || nextPage >= pages.length || nextPage === page || busy) return;
    setReady(false);
    setPreview(null);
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

  const hasEditsOnAnyPage = scene.pages.some((p) => p.objects.length > 0);
  const editedReadonlyPage = scene.pages.some(
    (p) => p.objects.length > 0 && readonlyPages.includes(p.page),
  );
  const canSave = ready && !editedReadonlyPage && (hasEditsOnAnyPage || restored);
  const canPlain = ready && (hasEditsOnAnyPage || restored);

  const hasBottomSheet = mobileSheet === 'properties' || mobileSheet === 'layers';
  const effectiveKbOffset = hasBottomSheet ? keyboardOffset : 0;
  const kbOpen = effectiveKbOffset > 0;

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
          e.target instanceof HTMLTextAreaElement ||
          e.target instanceof HTMLSelectElement
        ) {
          return;
        }
        const k = e.key.toLowerCase();
        const mod = e.ctrlKey || e.metaKey;
        if (mod && (k === 'z' || k === 'y')) {
          e.preventDefault();
          step(k === 'y' || e.shiftKey ? 'redo' : 'undo');
        } else if (mod && k === 'd' && selectedIds.length && ready) {
          e.preventDefault();
          duplicateSelected();
        } else if (mod && k === 'c' && selectedIds.length) {
          e.preventDefault();
          copySelected();
        } else if (mod && k === 'x' && selectedIds.length && ready) {
          e.preventDefault();
          cutSelected();
        } else if (mod && k === 'v' && clipboard && ready) {
          e.preventDefault();
          pasteSaved();
        } else if (mod && k === 'g' && e.shiftKey && selectedIds.length && ready) {
          e.preventDefault();
          ungroupSelected();
        } else if (mod && k === 'g' && selectedIds.length >= 2 && ready) {
          e.preventDefault();
          groupSelected();
        } else if (mod && e.key === ']' && selectedIds.length && ready) {
          e.preventDefault();
          orderSelected(e.shiftKey ? 'front' : 'forward');
        } else if (mod && e.key === '[' && selectedIds.length && ready) {
          e.preventDefault();
          orderSelected(e.shiftKey ? 'back' : 'backward');
        } else if (!mod && !e.altKey && (k === 'v' || k === 'h')) {
          setMode(k === 'v' ? 'select' : 'pan');
        } else if (selectedIds.length && ready) {
          const delta = e.shiftKey ? 10 : 1;
          if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
            e.preventDefault();
            const dx = delta * (Number(k === 'arrowright') - Number(k === 'arrowleft'));
            const dy = delta * (Number(k === 'arrowdown') - Number(k === 'arrowup'));
            const selSet = new Set(selectedIds);
            commitPageScene({
              ...currentPageScene,
              objects: objects.map((o) => (selSet.has(o.id) ? { ...o, x: o.x + dx, y: o.y + dy } : o)),
            });
          }
          if (e.key === 'Delete' || e.key === 'Backspace') {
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
              if (!dirty && !busy) close();
              else setConfirmCloseOpen(true);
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
                      role="menuitemcheckbox"
                      aria-checked={snapEnabled}
                      onClick={() => {
                        setSnapEnabled((v) => !v);
                        setMoreOpen(false);
                      }}
                    >
                      <Magnet size={16} aria-hidden="true" />
                      <span>{snapEnabled ? 'Snapping: On' : 'Snapping: Off'}</span>
                    </button>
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
            disabled={!ready || objects.length >= MAX_OBJECTS_PER_PAGE}
            onClick={add}
          >
            <Plus size={16} aria-hidden="true" />
            <span>Add rectangle</span>
          </button>
          <span className="ed-tool-sep" aria-hidden="true" />
          <button
            type="button"
            className="ed-btn ed-icon-btn"
            aria-label="Toggle snapping"
            aria-pressed={snapEnabled}
            title={snapEnabled ? 'Snapping on' : 'Snapping off'}
            onClick={() => setSnapEnabled((v) => !v)}
          >
            <Magnet size={16} aria-hidden="true" />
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
          <button
            type="button"
            className="ed-btn ed-icon-btn ed-mobile-only"
            aria-label="Multi-select"
            aria-pressed={multiSelectMode}
            title="Tap multiple objects to select together"
            onClick={() => setMultiSelectMode((v) => !v)}
          >
            <SquareDashedMousePointer size={16} aria-hidden="true" />
          </button>

          <div className="ed-page-nav">
            <button
              type="button"
              className="ed-btn ed-icon-btn"
              aria-label="Previous page"
              disabled={!!busy || page <= 0}
              onClick={() => goToPage(page - 1)}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <select
              aria-label="Page"
              className="ed-select"
              value={page}
              disabled={!!busy}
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
              disabled={!!busy || page >= pages.length - 1}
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
              editCounts={editCounts}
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
            multiSelectMode={multiSelectMode}
            snapEnabled={snapEnabled}
            pageScene={currentPageScene}
            selectedIds={selectedIds}
            preview={preview}
            onSelectIds={handleSelectIds}
            onCommitPageScene={(next) => commitPageScene(next)}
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
              pageScene={currentPageScene}
              selectedIds={selectedIds}
              multiSelectMode={multiSelectMode}
              ready={ready}
              busy={!!busy}
              canPaste={!!clipboard}
              onSelectIds={handleSelectIds}
              onAdd={add}
              onDuplicate={duplicateSelected}
              onRemove={remove}
              onCopy={copySelected}
              onCut={cutSelected}
              onPaste={pasteSaved}
              onGroup={groupSelected}
              onUngroup={ungroupSelected}
              onOrder={orderSelected}
              onAlign={alignSelected}
              onDistribute={distributeSelected}
              onRotateSelection={rotateSelected}
              onPreview={setPreview}
              onCommitProps={commitProps}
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
          disabled={!ready || objects.length >= MAX_OBJECTS_PER_PAGE}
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
              editCounts={editCounts}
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
              pageScene={currentPageScene}
              selectedIds={selectedIds}
              multiSelectMode={multiSelectMode}
              ready={ready}
              busy={!!busy}
              canPaste={!!clipboard}
              section={mobileSheet}
              onSelectIds={handleSelectIds}
              onAdd={add}
              onDuplicate={duplicateSelected}
              onRemove={remove}
              onCopy={copySelected}
              onCut={cutSelected}
              onPaste={pasteSaved}
              onGroup={groupSelected}
              onUngroup={ungroupSelected}
              onOrder={orderSelected}
              onAlign={alignSelected}
              onDistribute={distributeSelected}
              onRotateSelection={rotateSelected}
              onPreview={setPreview}
              onCommitProps={commitProps}
            />
          </div>
        </section>
      )}

      <ModalDialog
        isOpen={confirmCloseOpen || blocker.state === 'blocked'}
        onClose={stayHere}
        title={busy === 'saving' ? 'Save in progress' : 'Close this session?'}
        description={
          busy === 'saving'
            ? 'Saving your PDF is still in progress. Stay here until it finishes.'
            : 'Check that you have saved your editable PDF first. Unsaved changes will be discarded.'
        }
        initialFocusRef={stayButtonRef}
        showCloseButton={false}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
          <button ref={stayButtonRef} type="button" className="btn btn-secondary" onClick={stayHere}>
            Stay here
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy === 'saving'}
            onClick={confirmLeave}
          >
            Close without saving
          </button>
        </div>
      </ModalDialog>
    </section>
  );
}
