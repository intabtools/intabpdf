import { symbolLabels, symbolSvg, type SymbolKind } from '../core/editor/symbols';
import { ImagePlus, Signature, Stamp } from 'lucide-react';
import ImageDialog from './ImageDialog';
import { ImageContext } from './imageContext';
import { imagePreview } from './imageImport';
import { checkAssetBudget, imageIds, type ImageAsset } from '../core/editor/assets';
import { commitImageCrop, effectiveCrop, resetImageCrop, ZERO_CROP } from '../core/editor/imageCrop';
import type { ImageCrop, ImageObject } from '../core/editor/scene';
import { useLoadingStage } from '../hooks/useLoadingStage';
import ProcessingLoadingScreen from '../components/ProcessingLoadingScreen';
import { useDrawerFocus } from '../hooks/useDrawerFocus';
import { createPortal } from 'react-dom';
import { useWorkspaceMenu } from '../hooks/useWorkspaceMenu';
import { checkPrintPermissions, printDocument } from '../viewer/printDocument';
import { useDocumentTitle } from '../platform/useDocumentTitle';
import { useCallback, useContext, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { useBlocker, useNavigate } from 'react-router-dom';
import {
  AlignLeft, AlignCenter, AlignRight, AlignStartHorizontal, AlignCenterHorizontal, AlignEndHorizontal,
  ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, ClipboardPaste, Copy, CopyPlus,
  Group, Ungroup, Scissors, Trash2, AlignHorizontalSpaceAround, AlignVerticalSpaceAround,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Download,
  Eye,
  Hand,
  Home,
  Layers,
  TriangleAlert,
  Magnet,
  Minus,
  Moon,
  MoreVertical,
  MousePointer2,
  MoveUpRight,
  PanelLeft,
  PanelRight,
  PenTool,
  Printer,
  Redo2,
  Save,
  SlidersHorizontal,
  Shapes,
  Square,
  SquareDashedMousePointer,
  Sun,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import PaperOrbit from '../components/PaperOrbit';
import DropZone, { type ReadFailure } from '../components/DropZone';
import ModalDialog from '../components/ModalDialog';
import NoticeBanner from '../components/NoticeBanner';
import ToolIcon from '../components/ToolIcon';
import ToolWebLayout from '../pages/tool/ToolWebLayout';
import { useShell } from '../hooks/useShell';
import { useToast } from '../hooks/useToast';
import { TOOLS } from '../tools/registry';
import { allowOpenRetry, getPlatformType, openPdfInNewTab, platform, type OpenedFile } from '../platform';
import { outputLimit } from '../core/editor/limits';
import { prepareEditor, type Session } from './prepare';
import { destroyPdf } from '../viewer/renderPage';
import { ViewerContext } from '../viewer/viewerContextDef';
import { pdfProcessingService as service } from '../core/worker/service';
import {
  alignSelection,
  buildClipboard,
  clampTextResize,
  cleanupGroups,
  distributeSelection,
  expandSelectionToRoots,
  groupSelection,
  getSelectedUnits,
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
  createArrow,
  createEllipse,
  createFreehand,
  createLine,
  createRect,
  createTextBox,
  fits,
  objectAabb, textFits, textFitMessage, textBoxIssue,
  MAX_OBJECTS_PER_PAGE,
  normalizeOpacity,
  validHexColor,
  type PageScene,
  type Scene,
  type SceneObject,
  type TextObject,
} from '../core/editor/scene';
import { ensureFamilyLoaded, isFamilyMetricsReady } from '../core/editor/bundledFonts';
import {
  findUnsupportedTextChars,
  getFontEmbedder,
  isEmbeddedFontFamily,
  TEXT_BOX_PAD,
  layoutTextBox,
  MAX_FONT_SIZE,
  MAX_LINE_HEIGHT,
  MIN_FONT_SIZE,
  MIN_LINE_HEIGHT,
  minTextBoxHeight,
  normalizeTextContent,
  STANDARD_FONT_FAMILIES,
  TEXT_ALIGNS,
} from '../core/editor/textLayout';
import { changedPageBetween, history, newId } from './history';
import PageSurface, { type EditorToolMode } from './PageSurface';
import PageThumbnails from './PageThumbnails';
import EditorInspector, { type DrawStyle, type InsertionColors, type ObjectPropsPatch } from './EditorInspector';
import './editor.css';

const shapes = [
  ['rect', 'Rectangle', Square], ['ellipse', 'Ellipse', Circle],
  ['line', 'Line', Minus], ['arrow', 'Arrow', MoveUpRight],
] as const;

type MobileSheet = 'pages' | 'properties' | 'layers' | null;

const compactEditor = () =>
  getPlatformType() !== 'electron' &&
  window.matchMedia('(max-width: 799.98px), (max-width: 899.98px) and (pointer: coarse)').matches;
const ZOOM_STEPS = [0.25, 0.5, 1, 1.375, 2, 4];
const message = (e: unknown) => (e instanceof Error ? e.message : 'Unable to process this PDF.');

type EntryProps = { prepared?: Session | null; onPreviewFailure?: (message: string) => void };

export default function EditorPage({ prepared, onPreviewFailure }: EntryProps) {
  // Unmount the state owner on Close. An alternate React tree can otherwise
  // retain the previous session's entire input buffer until another render.
  const [generation, reset] = useReducer((value: number) => value + 1, 0);
  if (prepared) return <Workspace session={prepared} close={reset} onPreviewFailure={onPreviewFailure} />;
  return <EditorSession key={generation} close={reset} />;
}

function EditorSession({ close }: { close: () => void }) {
  const viewer = useContext(ViewerContext);
  const { shell, setActiveWorkspace } = useShell();
  const { showToast } = useToast();
  const [session, setSession] = useState<Session | null>(null);
  const [failed, setFailed] = useState<OpenedFile | null>(null);
  const entryRef = useRef<HTMLElement>(null);
  const [readFailure, setReadFailure] = useState<ReadFailure | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const preparing = useLoadingStage(busy);
  const current = useRef<AbortController | null>(null);
  const seq = useRef(0);

  useLayoutEffect(() => {
    setActiveWorkspace?.('none');
    return () => setActiveWorkspace?.('none');
  }, [setActiveWorkspace]);

  useEffect(() => () => {
    current.current?.abort();
    current.current = null;
  }, []);
  useEffect(() => () => {
    if (session) void destroyPdf(session.pdf);
  }, [session]);

  const cancelPreparation = useCallback(() => {
    current.current?.abort();
    current.current = null;
    setBusy(false);
  }, []);

  const open = useCallback(
    async (
      file: OpenedFile | undefined,
      request: number,
      failure?: ReadFailure,
    ) => {
      const job = current.current;
      if (!job || seq.current !== request) return;
      const signal = job.signal;
      try {
        if (failure) {
          setReadFailure(failure);
          return;
        }
        if (!file) throw new Error('Could not read this file.');
        const prepared = await prepareEditor(file, signal);
        if (signal.aborted) void destroyPdf(prepared.pdf);
        else setSession(prepared);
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
    },
    [],
  );

  useEffect(() => {
    if (!busy && !session && (seq.current || error)) {
      entryRef.current?.querySelector<HTMLButtonElement>('.dz')?.focus({ preventScroll: true });
    }
  }, [busy, session, error]);
  if (session) return <Workspace session={session} close={close} />;

  const startBody = (
    <>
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
        <div className="ed-dialog-actions">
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

      {shell !== 'web' && <h1 className="ed-sr-only">PDF Editor</h1>}

      {busy && preparing !== 'pending' && (
        <ProcessingLoadingScreen
          message="Preparing PDF…"
          description="Verifying document compatibility and structure locally."
          onCancel={cancelPreparation}
        />
      )}

      <DropZone
        className="tool-file-picker"
        describedBy={error ? 'ed-open-error' : undefined}
        title="PDF Editor"
        ctaText="Choose PDF"
        artwork={<ToolIcon name="pen" size={56} />}
        showDropHint
        subtitle="Add text, shapes and drawings locally"
        onFilesSelectedStart={(files) => {
          setReadFailure(null);
          setFailed(null);
          setError('');
          if (files[0].size > outputLimit) {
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

      {error && (
        <NoticeBanner variant="danger" role="alert" title="This file could not be opened for editing">
          <span id="ed-open-error">{error}</span>
          {failed && (
            <div className="ed-start-actions">
              <button type="button" className="btn btn-secondary" onClick={() => {
                current.current = new AbortController();
                setError('');
                setFailed(null);
                setBusy(true);
                void open(failed, ++seq.current);
              }}>Retry</button>
              <button
                type="button"
                className="btn btn-secondary"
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
                <Eye size={16} aria-hidden="true" />
                <span>View original PDF</span>
              </button>
            </div>
          )}
        </NoticeBanner>
      )}
    </>
  );

  if (shell === 'web') {
    return (
      <ToolWebLayout
        toolName="PDF Editor"
        otherTools={TOOLS.slice(0, 8)}
        onComingSoonClick={(e) => {
          e.preventDefault();
          showToast('Coming soon');
        }}
      >
        <section ref={entryRef} inert={(busy && preparing === 'pending') || undefined} className="ed ed-start ed-start-web" aria-label="Open a PDF for editing">
          {startBody}
        </section>
      </ToolWebLayout>
    );
  }

  return (
    <section ref={entryRef} inert={(busy && preparing === 'pending') || undefined} className="cnt ed ed-start" aria-label="Open a PDF for editing">
      {startBody}
    </section>
  );
}

type ExportedCopy = OpenedFile & { plain: boolean; confirmed: boolean; scene: Scene };

type PendingLeaveAction =
  | { kind: 'updated'; copy: ExportedCopy }
  | { kind: 'close' }
  | { kind: 'home' }
  | { kind: 'viewer' }
  | { kind: 'external'; file?: OpenedFile; onProceed: () => void };

function Workspace({ session, close, onPreviewFailure }: EntryProps & { session: Session; close: () => void }) {
  const { file, pages, pdf, initial, restored, readonlyPages, fromViewer, initialPage } = session;
  const viewer = useContext(ViewerContext);
  const navigate = useNavigate();
  const { setActiveWorkspace, isDark = false, toggleTheme } = useShell();
  const [state, dispatch] = useReducer(history, { past: [], current: initial, future: [] });
  const { past, current: committedScene, future, adjustment } = state;
  const scene = adjustment ?? committedScene;
  const [saved, setSaved] = useState(initial);
  const [selectionByPage, setSelectionByPage] = useState<Record<number, string[]>>(() =>
    initial.pages[0]?.objects[0] ? { [initial.pages[0].page]: [initial.pages[0].objects[0].id] } : {},
  );
  const [page, setPage] = useState(initialPage);
  const [zoom, setZoom] = useState(0);
  const [mode, setMode] = useState<EditorToolMode>('select');
  const [insertion, setInsertion] = useState<InsertionColors>({ fillEnabled: true, strokeEnabled: false });
  const [drawStyle, setDrawStyle] = useState<DrawStyle>({
    strokeColor: colors.blue,
    strokeWidth: 2.5,
    opacity: 1,
  });
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [clipboard, setClipboard] = useState<ClipboardData | null>(null);
  const [preview, setPreview] = useState<SceneObject | null>(null);
  const [draft, setDraft] = useState<{ id: string; value: string; issue: string; composing: boolean; awaitingEnd?: boolean } | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [previewAttempt, retryPreview] = useReducer((i: number) => i + 1, 0);
  const [error, setError] = useState('');
  const [initialPainted, setInitialPainted] = useState(false);
  const initialOpening = useLoadingStage(!ready && !error && !initialPainted);
  const previewVerified = useRef(false);
  const previewReady = useCallback((value: boolean) => {
    if (value) {
      previewVerified.current = true;
      setInitialPainted(true);
    }
    setReady(value);
  }, []);
  const previewError = useCallback((reason: string) => {
    if (onPreviewFailure && !previewVerified.current) onPreviewFailure(reason);
    else setError(reason);
  }, [onPreviewFailure]);
  const [notice, setNotice] = useState('');
  const [lastSavedDoc, setLastSavedDoc] = useState<ExportedCopy | null>(null);
  const [downloadToConfirm, setDownloadToConfirm] = useState<ExportedCopy | null>(null);
  const leaveAttempt = useRef(0);
  const [busy, setBusy] = useState<'checking' | 'saving' | null>(null);
  const [showPages, setShowPages] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1100 : true,
  );
  const [showInspector, setShowInspector] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 960 : true,
  );
  const [mobileSheet, setMobileSheet] = useState<MobileSheet>(null);
  const drawer = useDrawerFocus(mobileSheet === 'pages');
  const [actions, setActions] = useState<{ point: DOMRect; background: boolean } | null>(null);
  const dismissActions = useCallback(() => setActions(null), []);
  const { menu: actionMenu } = useWorkspaceMenu(!!actions, dismissActions, actions?.point);
  const [shape, setShape] = useState<(typeof shapes)[number]>(shapes[0]);
  const [, shapeLabel] = shape;
  const [shapesOpen, setShapesOpen] = useState(false);
  const { trigger: shapeTrigger, menu: shapeMenu } = useWorkspaceMenu(shapesOpen, setShapesOpen);
  const [symbolsOpen, setSymbolsOpen] = useState(false);
  const { trigger: symbolTrigger, menu: symbolMenu } = useWorkspaceMenu(symbolsOpen, setSymbolsOpen);
  const [moreOpen, setMoreOpen] = useState(false);
  const { trigger, menu } = useWorkspaceMenu(moreOpen, setMoreOpen);
  const [showFullName, setShowFullName] = useState(false);
  const [croppingId, setCroppingId] = useState<string | null>(null);
  const [pendingCrop, setPendingCrop] = useState<ImageCrop | null>(null);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<PendingLeaveAction | null>(null);
  const [keyboardOffset, setKeyboardOffset] = useState(0);

  const current = useRef<AbortController | null>(null);
  const wsRef = useRef<HTMLElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const stayButtonRef = useRef<HTMLButtonElement>(null);
  const inspectorTextRef = useRef<HTMLTextAreaElement>(null);
  const incomingPending = useRef(false);
  const dismissHistoryPrompt = useRef(false);
  const bypassBlockerRef = useRef(false);
  const dirty = scene !== saved || !!draft;
  const nativeTitle = useDocumentTitle('editor', file.name, dirty);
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

  useLayoutEffect(() => {
    setActiveWorkspace?.('editor');
    return () => setActiveWorkspace?.('none');
  }, [setActiveWorkspace]);

  const blocker = useBlocker(({ historyAction }) => {
    if (bypassBlockerRef.current) return false;
    if (busy === 'saving') return true;
    if (!dirty && !busy) return false;
    if (historyAction === 'POP' && confirmCloseOpen) {
      dismissHistoryPrompt.current = true;
    }
    return true;
  });

  useEffect(() => {
    if (blocker.state === 'blocked' && dismissHistoryPrompt.current) {
      if (pendingLeave?.kind === 'external' && pendingLeave.file) allowOpenRetry(pendingLeave.file);
      incomingPending.current = false;
      dismissHistoryPrompt.current = false;
      leaveAttempt.current++;
      setDownloadToConfirm(null);
      blocker.reset();
      setConfirmCloseOpen(false);
      setPendingLeave(null);
    }
  }, [blocker, pendingLeave]);

  const executeLeaveAction = useCallback(
    (action: PendingLeaveAction | null, savedResult?: { name: string; bytes: Uint8Array } | null) => {
      bypassBlockerRef.current = true;
      current.current?.abort();
      current.current = null;
      if (action?.kind === 'updated') {
        viewer?.loadFile({ name: action.copy.name, bytes: action.copy.bytes });
        return;
      }
      if (action?.kind === 'external') {
        action.onProceed();
        return;
      }
      if (action?.kind === 'home') {
        navigate('/', { replace: true });
        return;
      }
      if (action?.kind === 'viewer') {
        if (savedResult) viewer?.loadFile({ name: savedResult.name, bytes: savedResult.bytes });
        else navigate(-1);
        return;
      }
      if (blocker.state === 'blocked') {
        blocker.proceed();
      } else {
        if (fromViewer) navigate('/editor', { replace: true });
        else close();
      }
    },
    [blocker, close, fromViewer, navigate, viewer],
  );

  const requestLeave = useCallback(
    (action: PendingLeaveAction) => {
      setShapesOpen(false);
      setSymbolsOpen(false);
      setMoreOpen(false);
      setCroppingId(null);
      setPendingCrop(null);
      if (!dirty && !busy) {
        executeLeaveAction(action);
      } else {
        setPendingLeave(action);
        setConfirmCloseOpen(true);
      }
    },
    [busy, dirty, executeLeaveAction],
  );

  // Protect unsaved changes against incoming OS file-open / second-instance events
  const setExternalFileGuard = viewer?.setExternalFileGuard;
  useEffect(() => {
    if (!setExternalFileGuard) return;
    if (dirty || busy) {
      setExternalFileGuard(({ file: incoming, onProceed }) => {
        if (!incoming || confirmCloseOpen || blocker.state === 'blocked' || busy) {
          if (incoming) allowOpenRetry(incoming);
          setError(incoming ? 'Finish the current action, then open the incoming PDF again.' : 'Could not open the incoming PDF. Your edits are still here.');
          return;
        }
        if (incomingPending.current) {
          allowOpenRetry(incoming);
          setError('Another PDF is waiting. Open additional files again after this action.');
          return;
        }
        incomingPending.current = true;
        setPendingLeave({ kind: 'external', file: incoming, onProceed });
        setConfirmCloseOpen(true);
      });
    } else {
      setExternalFileGuard(null);
    }
    return () => {
      setExternalFileGuard(null);
    };
  }, [busy, dirty, setExternalFileGuard, confirmCloseOpen, blocker.state]);

  const stayHere = () => {
    if (pendingLeave?.kind === 'external' && pendingLeave.file) allowOpenRetry(pendingLeave.file);
    incomingPending.current = false;
    leaveAttempt.current++;
    setDownloadToConfirm(null);
    setConfirmCloseOpen(false);
    setPendingLeave(null);
    blocker.reset?.();
  };

  const confirmLeave = () => {
    if (busy === 'saving') return;
    const action = pendingLeave;
    setConfirmCloseOpen(false);
    setPendingLeave(null);
    executeLeaveAction(action);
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

  useEffect(() => {
    if (typeof window === 'undefined' || getPlatformType() !== 'electron') return;
    let wasWide = window.innerWidth >= 1040;
    const onResize = () => {
      const wide = window.innerWidth >= 1040;
      if (wasWide && !wide) setShowPages(false);
      wasWide = wide;
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!mobileSheet) return;
    const opener = document.activeElement;
    const resize = () => {
      if (!compactEditor() && !document.querySelector('.ed-picker')) setMobileSheet(null);
    };
    window.addEventListener('resize', resize);
    const sheet = sheetRef.current;
    if (sheet && !sheet.contains(opener)) sheet.querySelector('button')?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener('resize', resize);
      if (sheet && opener instanceof HTMLElement && document.activeElement === document.body) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [mobileSheet]);

  // Dismiss mobile sheets/menus on Escape, and guard Android hardware Back before navigation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || (e.key !== 'Escape' && e.code !== 'BrowserBack')) return;
      if (shapesOpen || symbolsOpen) {
        setSymbolsOpen(false);
        e.preventDefault();
        setShapesOpen(false);
        return;
      }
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
  }, [mobileSheet, moreOpen, shapesOpen, symbolsOpen, showFullName, confirmCloseOpen, dirty, busy]);

  // Dismiss mobile popovers when tapping outside them
  useEffect(() => {
    if (!showFullName) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (showFullName && !target?.closest('.ed-doc-title-wrap')) setShowFullName(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [showFullName]);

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
    const reveal = () => {
      const ws = wsRef.current;
      const sheet = sheetRef.current;
      if (!ws || !sheet) return;
      const viewport = ws.querySelector<HTMLElement>('.ed-viewport');
      const target = ws.querySelector<Element>('[data-selected-object="true"]');
      if (!viewport || !target) return;
      const vp = viewport.getBoundingClientRect();
      const obj = target.getBoundingClientRect();
      const visibleTop = vp.top + 8;
      const visibleBottom = vp.bottom - 12;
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
    };
    const frame = requestAnimationFrame(reveal);
    window.addEventListener('resize', reveal);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', reveal); };
  }, [mobileSheet, selectionKey, keyboardOffset, page]);

  function setPageSelection(ids: string[], targetPage = page) {
    if (draft || busy) return;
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

  function commitPageScene(nextPageScene: PageScene, targetPage = page, finishingText = false): boolean {
    if (busy || (draft && !finishingText)) return false;
    if (nextPageScene.objects.some(o => o.type === 'text' && !objects.includes(o) && !textFits(o))) {
      setError(textFitMessage);
      return false;
    }
    setLastSavedDoc(null);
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

  const [media, setMedia] = useState<{ signature: boolean; replace?: string } | null>(null);
  const activeCroppingId =
    croppingId && currentPageScene.objects.some((o) => o.id === croppingId && o.type === 'image')
      ? croppingId
      : null;

  const startCropImage = (id: string) => {
    const obj = currentPageScene.objects.find((o) => o.id === id && o.type === 'image');
    if (!obj || obj.type !== 'image' || busy || !ready) return;
    setEditingTextId(null);
    setMode('select');
    handleSelectIds([id], 'replace');
    setMobileSheet(null);
    setCroppingId(id);
    setPendingCrop({ ...effectiveCrop(obj.crop) });
  };

  const cancelCropImage = useCallback(() => {
    setCroppingId(null);
    setPendingCrop(null);
  }, []);

  const commitCropImage = () => {
    if (!activeCroppingId || !pendingCrop) return;
    const obj = currentPageScene.objects.find((o) => o.id === activeCroppingId && o.type === 'image');
    if (!obj || obj.type !== 'image') {
      cancelCropImage();
      return;
    }
    const startCrop = effectiveCrop(obj.crop);
    const unchanged =
      Math.abs(startCrop.left - pendingCrop.left) < 1e-6 &&
      Math.abs(startCrop.top - pendingCrop.top) < 1e-6 &&
      Math.abs(startCrop.right - pendingCrop.right) < 1e-6 &&
      Math.abs(startCrop.bottom - pendingCrop.bottom) < 1e-6;
    if (!unchanged) {
      const nextGeom = commitImageCrop(obj, pendingCrop);
      const nextObj: ImageObject = { ...obj, ...nextGeom };
      if (nextGeom.crop === undefined) delete nextObj.crop;
      commitPageScene({
        ...currentPageScene,
        objects: currentPageScene.objects.map((o) => (o.id === obj.id ? nextObj : o)),
      });
    }
    cancelCropImage();
  };

  const resetCropImage = (id?: string) => {
    const targetId = id ?? activeCroppingId;
    if (!targetId) return;
    const obj = currentPageScene.objects.find((o) => o.id === targetId && o.type === 'image');
    if (!obj || obj.type !== 'image') return;
    if (activeCroppingId === targetId) {
      setPendingCrop({ ...ZERO_CROP });
      return;
    }
    if (!obj.crop) return;
    const nextGeom = resetImageCrop(obj);
    const nextObj: ImageObject = { ...obj, ...nextGeom };
    delete nextObj.crop;
    commitPageScene({
      ...currentPageScene,
      objects: currentPageScene.objects.map((o) => (o.id === obj.id ? nextObj : o)),
    });
  };

  useEffect(() => {
    if (!activeCroppingId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancelCropImage();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        commitCropImage();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  const [assets] = useState(() => new Map(session.images?.map(a => [a.id, a])));
  const [urls, setUrls] = useState(new Map<string, string>());
  const previews = useRef(new Map<string, string>());
  useEffect(() => {
    const cache = previews.current;
    return () => {
      for (const url of cache.values()) URL.revokeObjectURL(url);
      cache.clear();
    };
  }, []);
  useEffect(() => {
    const keep = imageIds(clipboard?.objects ?? []);
    for (const revision of [...past, committedScene, ...future]) {
      for (const p of revision.pages) for (const id of imageIds(p.objects)) keep.add(id);
    }
    const cache = previews.current;
    for (const id of assets.keys()) {
      if (keep.has(id)) continue;
      assets.delete(id);
      const url = cache.get(id);
      if (url) URL.revokeObjectURL(url);
      cache.delete(id);
    }
    let disposed = false;
    async function prepare() {
      for (const id of imageIds(committedScene.pages.find(p => p.page === page)?.objects ?? [])) {
        if (cache.has(id)) continue;
        const blob = await imagePreview(assets.get(id)!);
        if (disposed) return;
        cache.set(id, URL.createObjectURL(blob));
        setUrls(new Map(cache));
      }
    }
    void prepare().catch(() => { if (!disposed) setError('Could not display this image.'); });
    return () => { disposed = true; };
  }, [assets, past, committedScene, future, page, clipboard]);

  function replaceImage(id: string) {
    const obj = objects.find(o => o.id === id);
    if (obj?.type === 'image') setMedia({ signature: obj.signature, replace: id });
  }

  // The overlay is already in rotated, cropped display points. Map the
  // unobscured scrollport back through its actual bounds, just like a drag.
  function visiblePageArea() {
    const viewport = wsRef.current?.querySelector<HTMLElement>('.ed-viewport');
    const paper = viewport?.querySelector('.ed-paper > svg')?.getBoundingClientRect();
    if (!viewport || !paper?.width || !paper.height) throw new Error('Wait for the page preview.');
    const view = viewport.getBoundingClientRect();
    const vv = window.visualViewport;
    const x = Math.max(view.left, paper.left, vv?.offsetLeft ?? 0);
    const y = Math.max(view.top, paper.top, vv?.offsetTop ?? 0);
    const right = Math.min(view.left + viewport.clientWidth, paper.right, vv ? vv.offsetLeft + vv.width : innerWidth);
    const bottom = Math.min(view.top + viewport.clientHeight, paper.bottom, vv ? vv.offsetTop + vv.height : innerHeight);
    const sx = g.width / paper.width, sy = g.height / paper.height;
    return { x: (x - paper.left) * sx, y: (y - paper.top) * sy, width: (right - x) * sx, height: (bottom - y) * sy };
  }

  function insertImage(a: ImageAsset) {
    if (!media || busy || draft || !ready || confirmCloseOpen || blocker.state === 'blocked') return;
    if (!assets.has(a.id)) checkAssetBudget([...assets.values(), a]);
    const prev = objects.find(o => o.id === media.replace);
    if (media.replace && prev?.type !== 'image') throw new Error('Select the image again.');
    const area = prev ?? visiblePageArea();
    const scale = Math.min(
      area.width * (prev ? 1 : 0.7) / a.width,
      area.height * (prev ? 1 : 0.7) / a.height,
      prev ? Infinity : (media.signature ? 200 : 360) / Math.max(a.width, a.height),
    );
    const width = a.width * scale, height = a.height * scale;
    if (Math.min(width, height) < MIN_OBJECT_SIZE) throw new Error('Too little visible space for this image. Zoom out or choose another image.');
    const obj: ImageObject = {
      id: newId(), rotation: 0, aspectLocked: true, opacity: 1, ...(prev?.type === 'image' ? prev : {}),
      type: 'image', signature: media.signature, asset: a.id, width, height,
      x: area.x + (area.width - width) / 2,
      y: area.y + (area.height - height) / 2,
    };
    if (!prev && !fits(g, obj)) {
      // Stay in view when a link or form field blocks the center.
      const offsets = [0.5, 0, 1];
      search: for (const factor of [1, 0.75, 0.5, 0.25]) {
        if (Math.min(width, height) * factor < MIN_OBJECT_SIZE) break;
        obj.width = width * factor;
        obj.height = height * factor;
        for (const fx of offsets) for (const fy of offsets) {
          obj.x = area.x + (area.width - obj.width) * fx;
          obj.y = area.y + (area.height - obj.height) * fy;
          if (fits(g, obj)) break search;
        }
      }
    }
    if (!fits(g, obj)) throw new Error('No space clear of links or fields here. Scroll or zoom out and try again.');
    if (!commitPageScene({ ...currentPageScene, objects: prev ? objects.map(o => o === prev ? obj : o) : [...objects, obj] })) return;
    assets.set(a.id, a);
    setPageSelection([obj.id]);
    setMode('select');
    setMedia(null);
  }

  function addSymbol(symbol: SymbolKind) {
    setSymbolsOpen(false);
    if (draft || !ready || busy || objects.length >= MAX_OBJECTS_PER_PAGE) return;
    const area = visiblePageArea();
    const size = Math.min(48, area.width * 0.7, area.height * 0.7);
    if (size < MIN_OBJECT_SIZE) {
      setError('Zoom out to make room for a symbol.');
      return;
    }
    const obj: SceneObject = {
      id: newId(), type: 'symbol', symbol, width: size, height: size,
      rotation: 0, aspectLocked: true, opacity: 1, strokeWidth: 4, strokeColor: insertion.strokeColor ?? colors.blue,
      x: area.x + (area.width - size) / 2, y: area.y + (area.height - size) / 2,
    };
    if (!commitPageScene({ ...currentPageScene, objects: [...objects, obj] })) return;
    setEditingTextId(null);
    setPageSelection([obj.id]);
    setMode('select');
  }

  function addObject(kind: 'text' | 'rect' | 'ellipse' | 'line' | 'arrow') {
    if (draft || !ready || busy || objects.length >= MAX_OBJECTS_PER_PAGE) return;
    setEditingTextId(null);
    const accent = objects.some(
      (o) => ('fillColor' in o && o.fillColor === colors.blue) || ('strokeColor' in o && o.strokeColor === colors.blue),
    )
      ? colors.orange
      : colors.blue;

    const id = newId();
    const template = (): SceneObject => {
      switch (kind) {
        case 'text':
          return createTextBox(id, 0, 0);
        case 'rect':
        case 'ellipse': {
          const create = kind === 'rect' ? createRect : createEllipse;
          const obj = create(id, 0, 0, insertion.fillColor ?? accent);
          return { ...obj, fillEnabled: insertion.fillEnabled, strokeEnabled: insertion.strokeEnabled,
            strokeColor: insertion.strokeColor ?? obj.strokeColor };
        }
        case 'line':
          return createLine(id, 0, 0, insertion.strokeColor ?? accent);
        case 'arrow':
          return createArrow(id, 0, 0, insertion.strokeColor ?? accent);
      }
    };

    // Search in visible page coordinates, using the selected object's actual size.
    const area = visiblePageArea();
    const inset = Math.max(0, Math.min(16, area.width / 10, area.height / 10));
    const obj = template();
    const width = Math.min(obj.width, area.width - 2 * inset);
    const height = Math.min(obj.height, area.height - 2 * inset);
    if (Math.min(width, height) < MIN_OBJECT_SIZE) {
      setError('Scroll or zoom out to make room for this object.');
      return;
    }
    const bounds = objects.map(objectAabb);
    const place = (allowOverlap: boolean): SceneObject | null => {
      for (let y = inset; y + height <= area.height; y += height + 12) {
        for (let x = inset; x + width <= area.width; x += width + 12) {
          const candidate = { ...obj, x: area.x + x, y: area.y + y, width, height };
          if (!fits(g, candidate) || (candidate.type === 'text' && !textFits(candidate))) continue;
          const box = objectAabb(candidate);
          if (
            !allowOverlap &&
            bounds.some(o => o.minX < box.maxX && box.minX < o.maxX && o.minY < box.maxY && box.minY < o.maxY)
          ) {
            continue;
          }
          return candidate;
        }
      }
      return null;
    };

    const placed = place(false) ?? place(true);
    if (!placed) {
      setError(`No clear space for ${kind === 'text' ? 'a text box' : `a ${kind}`} on this page.`);
      return;
    }
    if (!commitPageScene({ ...currentPageScene, objects: [...objects, placed] })) return;
    setPageSelection([placed.id]);
    setMode('select');
    if (kind === 'text') {
      const isNarrow = compactEditor();
      if (isNarrow) {
        setMobileSheet('properties');
        requestAnimationFrame(() => {
          inspectorTextRef.current?.focus();
          inspectorTextRef.current?.select();
        });
      } else {
        setEditingTextId(placed.id);
      }
    }
  }

  function handleCommitInkStroke(box: {
    x: number;
    y: number;
    width: number;
    height: number;
    points: number[];
  }) {
    if (objects.length >= MAX_OBJECTS_PER_PAGE) {
      setError('Maximum number of objects reached for this page.');
      return;
    }
    const stroke = createFreehand(
      newId(),
      box,
      drawStyle.strokeColor,
      drawStyle.strokeWidth,
      drawStyle.opacity,
    );
    if (!fits(g, stroke)) {
      setError('Stay inside the page and clear of links, annotations and fields.');
      return;
    }
    if (commitPageScene({ ...currentPageScene, objects: [...objects, stroke] })) {
      setPageSelection([stroke.id]);
    }
  }

  function cancelDraft() {
    setDraft(null);
    setEditingTextId(null);
    setPreview(null);
  }

  // Editing may make even a single glyph wider than the previous box.
  // Grow only enough for that glyph, then reflow at the new width.
  function expandTextBox(item: TextObject) {
    let layout = layoutTextBox(item);
    if (layout.overflows) {
      const face = getFontEmbedder(layout.face);
      let width = item.width;
      for (const ch of item.text) {
        if (ch !== '\n') width = Math.max(width, 2 * TEXT_BOX_PAD + face.widthOfTextAtSize(ch, item.fontSize));
      }
      if (width > item.width) {
        item.width = Math.ceil(width * 100) / 100;
        layout = layoutTextBox(item);
      }
    }
    const required = layout.overflows ? Math.ceil(layout.requiredHeight) : layout.requiredHeight;
    item.height = Math.max(item.height, minTextBoxHeight(item.fontSize, item.lineHeight), required);
  }

  function updateDraft(id: string, value: string, composing: boolean, commit = false) {
    const prev = objects.find(o => o.id === id);
    if (prev?.type !== 'text' || (draft && draft.id !== id)) return;
    // IME candidates are provisional. Blur can arrive before compositionend,
    // so keep the draft mounted and wait for the final value before validating.
    if (composing) {
      setLastSavedDoc(null);
      setNotice('');
      setPreview(null);
      setDraft({ id, value, issue: '', composing, awaitingEnd: commit });
      return;
    }
    const next = { ...prev, text: normalizeTextContent(value) };
    let issue = textBoxIssue(next);
    if (!issue) {
      expandTextBox(next);
      if (!fits(g, next) || !textFits(next)) issue = textFitMessage;
    }
    if (!draft && next.text === prev.text) {
      if (commit) cancelDraft();
      return;
    }
    setLastSavedDoc(null);
    setNotice('');
    if (issue || !commit) {
      setDraft({ id, value, issue, composing });
      setPreview(issue ? null : next);
      return;
    }
    if ((next.text !== prev.text || next.height !== prev.height) && !commitPageScene({
      ...currentPageScene,
      objects: objects.map(o => o.id === id ? next : o),
    }, page, true)) return;
    cancelDraft();
  }

  function finishAdjustment(cancel = false, issue = '') {
    if (adjustment) dispatch(cancel ? { adjustment: null } : 'finish');
    if (cancel || issue) setError(issue);
  }

  function commitProps(id: string, patch: ObjectPropsPatch, adjusting = false) {
    if (busy || (adjusting && draft)) return;
    if (patch.fontFamily && isEmbeddedFontFamily(patch.fontFamily) && !isFamilyMetricsReady(patch.fontFamily)) {
      const targetFont = patch.fontFamily;
      void ensureFamilyLoaded(targetFont)
        .then(() => commitProps(id, patch, adjusting))
        .catch(() => setError('Could not load the selected local font.'));
      return;
    }
    // Recompute every intermediate size from the original geometry. This
    // avoids cumulative rounding and retaining an intermediate text height.
    const source = adjusting ? committedScene.pages.find(p => p.page === page)?.objects : objects;
    const prev = source?.find(o => o.id === id);
    if (!prev) return;
    // A pasted draft may require a different face before it can be committed.
    // Change both in one history entry, retaining the draft on any failure.
    const resolveDraft = draft?.id === id && !draft.composing && !!patch.fontFamily && prev.type === 'text';
    let updated: SceneObject = { ...prev };

    if (updated.type === 'image' && patch.aspectLocked !== undefined) updated.aspectLocked = patch.aspectLocked;
    if (patch.opacity !== undefined) {
      updated.opacity = normalizeOpacity(patch.opacity);
    }

    if (updated.type === 'rect' || updated.type === 'ellipse') {
      if (patch.aspectLocked !== undefined) updated.aspectLocked = patch.aspectLocked;
      // Keep the legacy single alpha while there is only one paint. Once
      // separated, remember both settings even if a paint is later hidden.
      if (updated.strokeOpacity === undefined && (!updated.fillEnabled || !updated.strokeEnabled)) {
        if (patch.strokeOpacity !== undefined) updated.opacity = normalizeOpacity(patch.strokeOpacity);
      } else {
        const outline = normalizeOpacity(patch.strokeOpacity ?? updated.strokeOpacity ?? prev.opacity);
        if (outline === updated.opacity) delete updated.strokeOpacity;
        else updated.strokeOpacity = outline;
      }
      if (patch.fillEnabled !== undefined) updated.fillEnabled = patch.fillEnabled;
      if (patch.fillColor !== undefined && validHexColor(patch.fillColor)) {
        updated.fillColor = patch.fillColor;
      }
      if (patch.strokeEnabled !== undefined) updated.strokeEnabled = patch.strokeEnabled;
      if (patch.strokeColor !== undefined && validHexColor(patch.strokeColor)) {
        updated.strokeColor = patch.strokeColor;
      }
      if (!updated.fillEnabled && !updated.strokeEnabled) {
        if (patch.fillEnabled === false) updated.strokeEnabled = true;
        else updated.fillEnabled = true;
      }
      if (patch.strokeWidth !== undefined && Number.isFinite(patch.strokeWidth)) {
        updated.strokeWidth = Math.min(MAX_STROKE_WIDTH, Math.max(0.5, patch.strokeWidth));
      }
    } else if (updated.type === 'line' || updated.type === 'arrow' || updated.type === 'symbol' || updated.type === 'freehand') {
      if (patch.aspectLocked !== undefined) updated.aspectLocked = patch.aspectLocked;
      if (patch.strokeColor !== undefined && validHexColor(patch.strokeColor)) {
        updated.strokeColor = patch.strokeColor;
      }
      if (patch.strokeWidth !== undefined && Number.isFinite(patch.strokeWidth)) {
        updated.strokeWidth = Math.min(MAX_STROKE_WIDTH, Math.max(0.5, patch.strokeWidth));
      }
      if (updated.type === 'freehand' && mode === 'draw') {
        const nextStyle: DrawStyle = {
          strokeColor: updated.strokeColor,
          strokeWidth: updated.strokeWidth,
          opacity: updated.opacity,
        };
        if (
          nextStyle.strokeColor !== drawStyle.strokeColor ||
          nextStyle.strokeWidth !== drawStyle.strokeWidth ||
          nextStyle.opacity !== drawStyle.opacity
        ) {
          setDrawStyle(nextStyle);
        }
      }
      if (updated.type === 'arrow') {
        if (patch.headStart !== undefined) updated.headStart = patch.headStart;
        if (patch.headEnd !== undefined) updated.headEnd = patch.headEnd;
        if (!updated.headStart && !updated.headEnd) updated.headEnd = true;
      }
    } else if (updated.type === 'text') {
      const nextFont =
        patch.fontFamily && STANDARD_FONT_FAMILIES.includes(patch.fontFamily)
          ? patch.fontFamily
          : updated.fontFamily;
      const nextBold = patch.bold ?? updated.bold;
      const nextItalic = patch.italic ?? updated.italic;
      const nextText = resolveDraft
        ? normalizeTextContent(draft.value)
        : patch.text !== undefined ? normalizeTextContent(patch.text) : updated.text;
      if (resolveDraft && textBoxIssue({ ...updated, text: nextText, fontFamily: nextFont })) return;
      const bad = findUnsupportedTextChars(nextText, nextFont, nextBold, nextItalic);
      if (bad.length > 0) {
        setError(
          `Unsupported character(s) for the selected font: ${bad
            .slice(0, 6)
            .map((u) => `'${u.char}'`)
            .join(', ')}. Choose a compatible font or remove unsupported characters.`,
        );
        return;
      }
      updated.text = nextText;
      updated.fontFamily = nextFont;
      updated.bold = nextBold;
      updated.italic = nextItalic;
      if (patch.fontSize !== undefined && Number.isFinite(patch.fontSize)) {
        updated.fontSize = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, patch.fontSize));
      }
      if (patch.color !== undefined && validHexColor(patch.color)) {
        updated.color = patch.color;
      }
      if (patch.underline !== undefined) updated.underline = patch.underline;
      if (patch.strikeThrough !== undefined) updated.strikeThrough = patch.strikeThrough;
      if (patch.align && TEXT_ALIGNS.includes(patch.align)) updated.align = patch.align;
      if (patch.letterSpacing !== undefined && patch.letterSpacing !== (updated.letterSpacing ?? 0) && Number.isFinite(patch.letterSpacing)) {
        updated.letterSpacing = Math.max(0, Math.min(12, patch.letterSpacing));
      }
      if (patch.lineHeight !== undefined && Number.isFinite(patch.lineHeight)) {
        updated.lineHeight = Math.min(
          MAX_LINE_HEIGHT,
          Math.max(MIN_LINE_HEIGHT, patch.lineHeight),
        );
      }
      if (patch.outlineEnabled === false) {
        delete updated.outlineEnabled;
        delete updated.outlineColor;
        delete updated.outlineWidth;
        delete updated.outlineOpacity;
      } else if (patch.outlineEnabled === true || updated.outlineEnabled) {
        const nextEnabled = patch.outlineEnabled ?? updated.outlineEnabled;
        if (nextEnabled) {
          updated.outlineEnabled = true;
          updated.outlineColor =
            patch.outlineColor !== undefined && validHexColor(patch.outlineColor)
              ? patch.outlineColor
              : updated.outlineColor ?? colors.blue;
          updated.outlineWidth =
            patch.outlineWidth !== undefined && Number.isFinite(patch.outlineWidth)
              ? Math.min(MAX_STROKE_WIDTH, Math.max(0.5, patch.outlineWidth))
              : updated.outlineWidth ?? 1.5;
          if (patch.outlineOpacity !== undefined) {
            const nextOutlineOpacity = normalizeOpacity(patch.outlineOpacity);
            if (nextOutlineOpacity === updated.opacity) delete updated.outlineOpacity;
            else updated.outlineOpacity = nextOutlineOpacity;
          } else if (updated.outlineOpacity === updated.opacity) {
            delete updated.outlineOpacity;
          }
        }
      }
    }

    if (patch.width !== undefined || patch.height !== undefined) {
      const locked = 'aspectLocked' in updated ? updated.aspectLocked : false;
      const sized = resizeBoxTopLeft(
        updated,
        patch.width ?? updated.width,
        patch.height ?? updated.height,
        locked,
        patch.changedAxis ?? 'width',
        MIN_OBJECT_SIZE,
      );
      const size = updated.type === 'text' ? clampTextResize(updated, sized) : sized;
      updated = { ...updated, width: size.width, height: size.height };
    } else if (updated.type === 'text') {
      expandTextBox(updated);
    }
    if (patch.x !== undefined && Number.isFinite(patch.x)) updated.x = patch.x;
    if (patch.y !== undefined && Number.isFinite(patch.y)) updated.y = patch.y;
    if (patch.rotation !== undefined && Number.isFinite(patch.rotation)) {
      updated.rotation = normalizeAngle(patch.rotation);
    }

    if (JSON.stringify(updated) === JSON.stringify(prev)) {
      if (adjusting) finishAdjustment(true);
      return;
    }
    const nextPage = { ...currentPageScene, objects: objects.map(o => o.id === id ? updated : o) };
    if (adjusting) {
      // Numeric edits affect just one object and never change asset ownership.
      if (updated.type === 'text' && !textFits(updated)) {
        setError(textFitMessage);
        return;
      }
      if (!fits(g, updated)) {
        setError('Stay inside the page and clear of links, annotations and fields.');
        return;
      }
      setError('');
      setNotice('');
      setLastSavedDoc(null);
      dispatch({ adjustment: { ...scene, pages: scene.pages.map(p => p.page === page ? nextPage : p) } });
      return;
    }
    const committed = commitPageScene(nextPage, page, resolveDraft);
    if (committed && resolveDraft) cancelDraft();
  }

  function startEditText(id: string) {
    if (draft && draft.id !== id) return;
    setPageSelection([id]);
    setMode('select');
    const isNarrow = compactEditor();
    if (isNarrow) {
      setMobileSheet('properties');
      requestAnimationFrame(() => {
        inspectorTextRef.current?.focus();
      });
    } else {
      setEditingTextId(id);
    }
  }

  function openContext(x: number, y: number, id?: string) {
    if (!ready || busy || draft || editingTextId || (!id && !objects.length && !clipboard)) return;
    if (id && !selectedIds.includes(id)) handleSelectIds([id]);
    setActions({ point: new DOMRect(x, y), background: !id });
  }

  function openActions(button: HTMLButtonElement) {
    const rect = button.getBoundingClientRect();
    openContext(rect.left, rect.bottom, selectedIds[0]);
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
    setLastSavedDoc(null);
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
    if (draft || busy) return;
    setLastSavedDoc(null);
    const target = action === 'undo' ? (adjustment ? committedScene : past.at(-1)) : future[0];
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
    setEditingTextId(null);
    setError('');
    setNotice('');
  }

  function goToPage(nextPage: number) {
    if (draft) return;
    if (nextPage < 0 || nextPage >= pages.length || nextPage === page || busy) return;
    setReady(false);
    setPreview(null);
    setEditingTextId(null);
    setError('');
    setPage(nextPage);
    setMobileSheet(null);
  }

  function stepZoom(dir: -1 | 1) {
    const paper = wsRef.current?.querySelector('.ed-paper');
    const currentZoom = zoom > 0 ? zoom : (paper?.getBoundingClientRect().width ?? g.width) / g.width;
    const idx = ZOOM_STEPS.findIndex((z) => z >= currentZoom);
    const nextIdx =
      dir > 0
        ? Math.min(ZOOM_STEPS.length - 1, idx === -1 ? ZOOM_STEPS.length - 1 : ZOOM_STEPS[idx] === currentZoom ? idx + 1 : idx)
        : Math.max(0, idx <= 0 ? 0 : idx - 1);
    const next = ZOOM_STEPS[nextIdx];
    if (next !== zoom) {
      setZoom(next);
    }
  }

  // Saving temporarily replaces the buttons with progress. Recover keyboard
  // focus only if the user hasn't already moved it elsewhere.
  const restoreSaveFocus = useRef<'save' | 'export' | 'more' | null>(null);
  useEffect(() => {
    if (busy || !restoreSaveFocus.current) return;
    const action = restoreSaveFocus.current;
    restoreSaveFocus.current = null;
    if (document.activeElement !== document.body) return;
    const target = action === 'more' ? trigger.current : wsRef.current?.querySelector<HTMLButtonElement>(
      action === 'save' ? '.ed-topbar-right .ed-primary' : '.ed-topbar-right .ed-desktop-only',
    );
    (target?.offsetWidth ? target : trigger.current)?.focus({ preventScroll: true });
  }, [busy, trigger]);

  async function save(
    plain: boolean,
  ): Promise<ExportedCopy | null> {
    if (current.current || !ready || draft) return null;
    if (adjustment) dispatch('finish');
    if (!confirmCloseOpen && blocker.state !== 'blocked') {
      restoreSaveFocus.current = moreOpen ? 'more' : plain ? 'export' : 'save';
    }
    setMoreOpen(false);
    const job = new AbortController();
    current.current = job;
    setLastSavedDoc(null);
    setBusy('checking');
    setError('');
    setNotice('');
    try {
      const bytes = await service.execute(
        'editor-save',
        { buffer: file.bytes, scene, plain, assets: [...imageIds(scene.pages.flatMap(p => p.objects))].filter(id => !session.images?.some(a => a.id === id)).map(id => assets.get(id)!) },
        { signal: job.signal },
      );
      job.signal.throwIfAborted();
      if (!platform.saveFile) throw new Error('File saving is unavailable.');
      setBusy('saving');
      const suggestedName =
        file.name.replace(/\.pdf$/i, '') + (plain ? '-plain.pdf' : '-edited.pdf');
      const result = await platform.saveFile(bytes, suggestedName, 'application/pdf');
      if (job.signal.aborted) return null;
      if (!result?.saved) {
        if (result?.outcome === 'cancelled') {
          setNotice('Save cancelled. You can try again.');
          return null;
        }
        throw new Error(result?.message || 'Could not save. Try again.');
      }
      const confirmed = result.outcome === 'saved' || result.outcome === 'replaced';
      const savedEntry = { name: result.fileName || suggestedName, bytes, plain, confirmed, scene };
      if (confirmed) {
        if (!plain) setSaved(scene);
        setLastSavedDoc(savedEntry);
        setNotice(result.cleanupWarning?.message || 'PDF saved.');
        return savedEntry;
      }
      setLastSavedDoc(savedEntry);
      setNotice('Download started. Check your downloads before closing.');
      return savedEntry;
    } catch (e) {
      if (!job.signal.aborted) setError(message(e));
      return null;
    } finally {
      if (current.current === job) {
        setBusy(null);
        current.current = null;
      }
    }
  }

  const printingSupported =
    (typeof window !== 'undefined' && !!window.intab?.previewPrintPdf) ||
    getPlatformType() === 'web' ||
    getPlatformType() === 'android';

  async function handlePrint(): Promise<void> {
    if (
      !printingSupported ||
      current.current ||
      !ready ||
      confirmCloseOpen ||
      document.querySelector('[aria-modal="true"]')
    ) {
      return;
    }
    if (draft?.composing) return;
    if (draft?.issue) {
      setMoreOpen(false);
      setError(draft.issue);
      return;
    }
    if (adjustment) dispatch('finish');
    setMoreOpen(false);

    // Build effective scene in memory so valid pending text edits are printed faithfully
    // without modifying undo/redo history, dirty state, or closing the active draft.
    let printScene = scene;
    if (draft && !draft.issue) {
      const prev = objects.find((o) => o.id === draft.id);
      if (prev?.type === 'text') {
        const nextText = { ...prev, text: normalizeTextContent(draft.value) };
        const issue = textBoxIssue(nextText);
        if (issue) {
          setError(issue);
          return;
        }
        expandTextBox(nextText);
        if (!fits(g, nextText) || !textFits(nextText)) {
          setError(textFitMessage);
          return;
        }
        printScene = {
          ...scene,
          pages: scene.pages.map((p) =>
            p.page === page
              ? { ...p, objects: p.objects.map((o) => (o.id === draft.id ? nextText : o)) }
              : p,
          ),
        };
      }
    }

    const job = new AbortController();
    current.current = job;
    setBusy('checking');
    setError('');
    setNotice('');
    try {
      // Always enforce the original document's printing restrictions BEFORE exporting.
      const permissionError = await checkPrintPermissions(pdf);
      if (job.signal.aborted) return;
      if (permissionError) {
        setError(permissionError);
        return;
      }
      const needsExport = printScene.pages.some((p) => p.objects.length > 0) || restored;
      const printBytes = needsExport
        ? await service.execute(
            'editor-save',
            {
              buffer: file.bytes,
              scene: printScene,
              plain: true,
              assets: [...imageIds(printScene.pages.flatMap((p) => p.objects))]
                .filter((id) => !session.images?.some((a) => a.id === id))
                .map((id) => assets.get(id)!),
            },
            { signal: job.signal },
          )
        : file.bytes;
      job.signal.throwIfAborted();
      const feedback = await printDocument(
        pdf,
        { name: file.name, bytes: printBytes },
        job.signal,
        '',
      );
      if (feedback && !job.signal.aborted) setNotice(feedback);
    } catch (e) {
      if (!job.signal.aborted) setError(message(e));
    } finally {
      if (current.current === job) {
        setBusy(null);
        current.current = null;
      }
    }
  }

  useEffect(() => {
    const onPrintKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'p') return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      const isEditingField =
        !!editingTextId ||
        target?.isContentEditable ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'INPUT' ||
        target?.tagName === 'SELECT';
      if (isEditingField || confirmCloseOpen || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      e.stopPropagation();
      void handlePrint();
    };
    window.addEventListener('keydown', onPrintKey, true);
    return () => window.removeEventListener('keydown', onPrintKey, true);
  });

  const hasEditsOnAnyPage = scene.pages.some((p) => p.objects.length > 0);
  const editedReadonlyPage = scene.pages.some(
    (p) => p.objects.length > 0 && readonlyPages.includes(p.page),
  );
  const draftBlocked = !!draft?.issue || !!draft?.composing;
  const canPlain = ready && !draft?.issue && !draft?.awaitingEnd && (hasEditsOnAnyPage || restored);
  const canSave = canPlain && !editedReadonlyPage;

  let actionItems = null;
  if (actions) {
    const ids = actions.background ? [] : selectedIds;
    const units = getSelectedUnits(currentPageScene, ids);
    const single = ids.length === 1 ? objects.find(o => o.id === ids[0]) : undefined;
    const item = (label: string, Icon: typeof Copy, run: () => void) => (
      <button type="button" role="menuitem" tabIndex={-1} onClick={() => {
        dismissActions();
        run();
      }}>
        <Icon size={16} aria-hidden="true" />{label}
      </button>
    );
    const canRaise = ids.length > 0 && !!reorderSelection(currentPageScene, ids, 'forward');
    const canLower = ids.length > 0 && !!reorderSelection(currentPageScene, ids, 'backward');
    actionItems = (<>
        {single?.type === 'text' && (
          <button type="button" role="menuitem" tabIndex={-1} onClick={() => {
            dismissActions();
            startEditText(single.id);
          }}>
            <Type size={16} aria-hidden="true" /> Edit text
          </button>
        )}
        {ids.length > 0 && <>
          {item('Cut', Scissors, cutSelected)}
          {item('Copy', Copy, copySelected)}
          {ids.length + objects.length <= MAX_OBJECTS_PER_PAGE && item('Duplicate', CopyPlus, duplicateSelected)}
        </>}
        {clipboard && clipboard.objects.length + objects.length <= MAX_OBJECTS_PER_PAGE && item('Paste', ClipboardPaste, pasteSaved)}
        {actions.background && objects.length > 0 && item('Select all', SquareDashedMousePointer,
          () => handleSelectIds(objects.map(o => o.id)))}
        {ids.length > 0 && <>
          {units.length >= 2 && item('Group', Group, groupSelected)}
          {units.some(u => u.kind === 'group') && item('Ungroup', Ungroup, ungroupSelected)}
          {canRaise && item('Bring forward', ArrowUp, () => orderSelected('forward'))}
          {canLower && item('Send backward', ArrowDown, () => orderSelected('backward'))}
          {canRaise && objects.length - ids.length > 1 && item('Bring to front', ArrowUpToLine, () => orderSelected('front'))}
          {canLower && objects.length - ids.length > 1 && item('Send to back', ArrowDownToLine, () => orderSelected('back'))}
          <div className="ed-menu-group" role="presentation">{units.length > 1 ? 'Align selection' : 'Align to page'}</div>
          {item('Align left', AlignLeft, () => alignSelected('left'))}
          {item('Center horizontally', AlignCenter, () => alignSelected('hcenter'))}
          {item('Align right', AlignRight, () => alignSelected('right'))}
          {item('Align top', AlignStartHorizontal, () => alignSelected('top'))}
          {item('Center vertically', AlignCenterHorizontal, () => alignSelected('vcenter'))}
          {item('Align bottom', AlignEndHorizontal, () => alignSelected('bottom'))}
          {units.length >= 3 && <>
            {item('Distribute horizontally', AlignHorizontalSpaceAround, () => distributeSelected('horizontal'))}
            {item('Distribute vertically', AlignVerticalSpaceAround, () => distributeSelected('vertical'))}
          </>}
          {item('Delete', Trash2, remove)}
        </>}
    </>);
  }

  const hasBottomSheet = mobileSheet === 'properties' || mobileSheet === 'layers';
  const effectiveKbOffset = hasBottomSheet ? keyboardOffset : 0;
  const kbOpen = effectiveKbOffset > 0;

  const pageSelect = (
    <select
      aria-label="Page"
      className="ed-select"
      value={page}
      disabled={!!busy}
      onChange={(e) => goToPage(+e.target.value)}
    >
      {pages.map((_, i) => (
        <option value={i} key={i}>
          {i + 1} / {pages.length}
        </option>
      ))}
    </select>
  );

  return (
    <ImageContext.Provider value={urls}>
    <section
      ref={wsRef}
      className={`ed-ws${hasBottomSheet ? ' has-sheet' : ''}${kbOpen ? ' kb-open' : ''}`}
      style={kbOpen ? ({ '--ed-kb-offset': `${effectiveKbOffset}px` } as React.CSSProperties) : undefined}
      aria-label="PDF editor workspace"
      onKeyDown={(e) => {
        // React portal events bubble from the leave dialog to this workspace.
        if (
          !e.currentTarget.contains(e.target as Node) ||
          busy || moreOpen || shapesOpen || symbolsOpen || actions || mobileSheet === 'pages' || confirmCloseOpen || blocker.state === 'blocked' ||
          e.nativeEvent.isComposing ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement ||
          e.target instanceof HTMLSelectElement
        ) {
          return;
        }
        const k = e.key.toLowerCase();
        const mod = e.ctrlKey || e.metaKey;
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
          e.preventDefault();
          if (wsRef.current?.querySelector('[data-gesturing]')) return;
          const target = wsRef.current?.querySelector('[data-selected-object="true"]')
            ?? wsRef.current?.querySelector('.ed-paper svg');
          const rect = target?.getBoundingClientRect();
          if (rect) openContext(rect.left + rect.width / 2, rect.top + rect.height / 2, selectedIds[0]);
          return;
        }
        if (draft) return;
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
        } else if (!mod && !e.altKey && (k === 'v' || k === 'h' || k === 'd')) {
          setEditingTextId(null);
          if (k === 'd') setPageSelection([]);
          setMode(k === 'v' ? 'select' : k === 'h' ? 'pan' : 'draw');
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
      {/* Top dedicated document workspace header */}
      <header className="ed-topbar">
        <div className="ed-topbar-left">
          <button
            type="button"
            className="ed-btn ed-close-btn"
            aria-label={fromViewer ? 'Back to viewer' : 'Close'}
            disabled={!!busy}
            onClick={() => requestLeave({ kind: fromViewer ? 'viewer' : 'close' })}
          >
            <ArrowLeft size={17} aria-hidden="true" />
            <span>{fromViewer ? 'Back to viewer' : 'Close'}</span>
          </button>
          {!nativeTitle && <div className="ed-doc-title-wrap">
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
          </div>}
          {!nativeTitle && dirty && (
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
            disabled={!!busy || draftBlocked || (!adjustment && !past.length)}
            onClick={() => step('undo')}
          >
            <Undo2 size={17} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ed-btn ed-icon-btn"
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
            disabled={!!busy || draftBlocked || !!adjustment || !future.length}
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
                className="ed-btn ed-desktop-only" title="Export a copy without private editing data"
                disabled={!canPlain} aria-description="Keeps the appearance and removes private editing data"
                onClick={() => void save(true)}
              >
                <Download size={16} aria-hidden="true" />
                <span>Export plain PDF</span>
              </button>
              <button
                type="button"
                className="ed-btn ed-primary"
                aria-label="Save PDF" title="Save with editable InTabPDF objects" aria-description="Keeps your added objects editable in InTabPDF"
                disabled={!canSave}
                onClick={() => void save(false)}
              >
                <Save size={16} aria-hidden="true" />
                <span>Save PDF</span>
              </button>
              <div className="ed-more-wrap">
                <button
                  type="button"
                  className="ed-btn ed-icon-btn"
                  ref={trigger} aria-haspopup="menu"
                  aria-label="More actions"
                  aria-expanded={moreOpen}
                  onClick={() => setMoreOpen((v) => !v)}
                >
                  <MoreVertical size={17} aria-hidden="true" />
                </button>
                {moreOpen && (
                  <div ref={menu} className="ed-more-menu" role="menu" aria-label="Editor actions">
                    <div className="ed-more-filename" role="presentation" title={file.name}>
                      <bdi>{file.name}</bdi>
                    </div>
                    <button type="button" role="menuitemcheckbox" className="ed-multi-option"
                      aria-checked={multiSelectMode}
                      onClick={() => { setMultiSelectMode(v => !v); setMoreOpen(false); }}>
                      <SquareDashedMousePointer size={16} aria-hidden="true" />
                      Multi-select: {multiSelectMode ? 'On' : 'Off'}
                    </button>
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
                      role="menuitem" aria-label="Export plain PDF"
                      disabled={!canPlain} aria-description="Keeps the appearance and removes private editing data"
                      onClick={() => void save(true)}
                      title="Exports a copy without editable objects"
                    >
                      <Download size={16} aria-hidden="true" />
                      <span>Export plain PDF<small>Removes private editing data</small></span>
                    </button>
                    {printingSupported && (
                      <button
                        type="button"
                        role="menuitem"
                        aria-label="Print PDF"
                        disabled={!ready || !!busy || draftBlocked}
                        onClick={() => void handlePrint()}
                        title="Print with current edits (Ctrl+P)"
                      >
                        <Printer size={16} aria-hidden="true" />
                        <span>Print PDF</span>
                      </button>
                    )}
                    {toggleTheme && (
                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={isDark}
                        onClick={() => {
                          toggleTheme();
                          setMoreOpen(false);
                        }}
                      >
                        {isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
                        <span>{isDark ? 'Switch to light theme' : 'Switch to dark theme'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => requestLeave({ kind: 'home' })}
                    >
                      <Home size={16} aria-hidden="true" />
                      <span>All tools</span>
                    </button>
                    {fromViewer && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => requestLeave({ kind: 'close' })}
                      >
                        <X size={16} aria-hidden="true" />
                        <span>Close PDF</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </header>

      {/* Secondary editing & view toolbar */}
      <div className="ed-control-rows">
        <div className="ed-subbar" role="toolbar" aria-label="Editing tools">
          <button
            type="button"
            className="ed-btn ed-icon-btn ed-mobile-only"
            aria-label="Page thumbnails" title="Page thumbnails"
            aria-pressed={mobileSheet === 'pages'}
            onClick={() => setMobileSheet((s) => (s === 'pages' ? null : 'pages'))}
          >
            <PanelLeft size={16} aria-hidden="true" />
          </button>
          <div className="ed-tool-group">
            <button
              type="button"
              className="ed-btn ed-icon-btn ed-desktop-only"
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
              aria-label="Select" title="Select & move (V)"
              onClick={() => {
                setEditingTextId(null);
                setMode('select');
              }}
            >
              <MousePointer2 size={16} aria-hidden="true" />
              <span>Select</span>
            </button>
            <button
              type="button"
              className="ed-btn"
              aria-pressed={mode === 'pan'}
              aria-label="Pan" title="Pan canvas (H)"
              onClick={() => {
                setEditingTextId(null);
                setMode('pan');
              }}
            >
              <Hand size={16} aria-hidden="true" />
              <span>Pan</span>
            </button>
            <button
              type="button"
              className="ed-btn"
              aria-pressed={mode === 'draw'}
              aria-label="Draw" title="Freehand draw (D)"
              onClick={() => {
                setEditingTextId(null);
                setPageSelection([]);
                setMode('draw');
              }}
            >
              <PenTool size={16} aria-hidden="true" />
              <span>Draw</span>
            </button>
            <span className="ed-tool-sep" aria-hidden="true" />
            <button type="button" className="ed-btn ed-insert" aria-label="Add text" title="Add text"
              disabled={!!busy || !ready || draftBlocked || objects.length >= MAX_OBJECTS_PER_PAGE}
              onClick={() => addObject('text')}>
              <Type size={16} aria-hidden="true" />
              <span>Text</span>
            </button>
            <button type="button" className="ed-btn ed-insert ed-shapes" ref={shapeTrigger}
              aria-haspopup="menu" aria-expanded={shapesOpen} aria-label="Shapes"
              aria-description={`Selected shape: ${shapeLabel}`} title={`Shapes (${shapeLabel})`}
              disabled={!!busy || !ready || draftBlocked || objects.length >= MAX_OBJECTS_PER_PAGE}
              onClick={() => setShapesOpen(v => !v)}
              onKeyDown={e => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  e.stopPropagation();
                  setShapesOpen(true);
                }
              }}>
              <Shapes size={16} aria-hidden="true" />
              <span>Shapes</span>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
            {shapesOpen && (
              <div ref={shapeMenu} className="ed-insert ed-more-menu ed-shapes-menu" role="menu" aria-label="Shapes">
                {shapes.map(option => {
                  const [kind, label, Icon] = option;
                  return (
                    <button key={kind} type="button" role="menuitemradio" tabIndex={-1}
                      aria-checked={option === shape}
                      onClick={() => { setShape(option); setShapesOpen(false); addObject(kind); }}>
                      <Icon size={16} aria-hidden="true" />
                      {label}
                      {option === shape && <Check size={16} aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            )}
            <button type="button" className="ed-btn ed-insert ed-shapes" ref={symbolTrigger}
              aria-haspopup="menu" aria-expanded={symbolsOpen} aria-label="Symbols" title="Symbols"
              disabled={!!busy || !ready || draftBlocked || objects.length >= MAX_OBJECTS_PER_PAGE}
              onClick={() => setSymbolsOpen(v => !v)}
              onKeyDown={e => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  e.stopPropagation();
                  setSymbolsOpen(true);
                }
              }}>
              <Stamp size={16} aria-hidden="true" />
              <span>Symbols</span>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
            {symbolsOpen && (
              <div ref={symbolMenu} className="ed-more-menu ed-shapes-menu" role="menu" aria-label="Symbols">
                {(Object.keys(symbolLabels) as SymbolKind[]).map(kind => (
                  <button key={kind} type="button" role="menuitem" tabIndex={-1} onClick={() => addSymbol(kind)}>
                    <svg viewBox="-12 -12 24 24" width="18" height="18" aria-hidden="true">
                      <path d={symbolSvg(kind, 24, 24)} fill="none" stroke="currentColor"
                        strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    {symbolLabels[kind]}
                  </button>
                ))}
              </div>
            )}
            <button type="button" className="ed-btn ed-insert" aria-label="Insert image" title="Insert image"
              disabled={!!busy || !!draft || !ready || objects.length >= MAX_OBJECTS_PER_PAGE}
              onClick={() => setMedia({ signature: false })}>
              <ImagePlus size={16} aria-hidden="true" />
              <span>Image</span>
            </button>
            <button type="button" className="ed-btn ed-insert" aria-label="Insert visual signature" title="Insert visual signature"
              disabled={!!busy || !!draft || !ready || objects.length >= MAX_OBJECTS_PER_PAGE}
              onClick={() => setMedia({ signature: true })}>
              <Signature size={16} aria-hidden="true" />
              <span>Signature</span>
            </button>
            <span className="ed-tool-sep" aria-hidden="true" />
            <button
              type="button"
              className="ed-btn ed-icon-btn ed-desktop-only"
              aria-label="Toggle snapping"
              aria-pressed={snapEnabled}
              title={snapEnabled ? 'Snapping on' : 'Snapping off'}
              onClick={() => setSnapEnabled((v) => !v)}
            >
              <Magnet size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="ed-view-group">
          <button
            type="button"
            className="ed-btn ed-icon-btn ed-mobile-only ed-multi"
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
              disabled={!!busy || draftBlocked || page <= 0}
              onClick={() => goToPage(page - 1)}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            {pageSelect}
            <button
              type="button"
              className="ed-btn ed-icon-btn"
              aria-label="Next page"
              disabled={!!busy || draftBlocked || page >= pages.length - 1}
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
                setZoom(+e.target.value);
              }}
            >
              <option value="0">Fit width</option>
              <option value="-1">Fit page</option>
              {zoom > 0 && !ZOOM_STEPS.includes(zoom) && <option value={zoom}>{Math.round(zoom * 100)}%</option>}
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
            aria-label="Toggle properties panel" title="Properties and layers"
            aria-pressed={showInspector}
            onClick={() => setShowInspector((v) => !v)}
          >
            <PanelRight size={16} aria-hidden="true" />
          </button>
          <nav className="ed-bottom-bar ed-mobile-only" aria-label="Inspector panels">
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
        </div>
      </div>

      {/* Inline status/error alerts above canvas when relevant on mobile or collapsed desktop */}
      {(draft?.issue || error || pageReadonly || notice) && (
        <div className="ed-alerts" aria-live="polite">
          {draft?.issue && (
            <div role="alert" className="ed-field-alert">
              <span id="ed-text-error">{draft.issue}</span>
              <button type="button" className="ed-btn" onClick={() => {
                if (compactEditor()) {
                  setMobileSheet('properties');
                  requestAnimationFrame(() => inspectorTextRef.current?.focus());
                } else {
                  setEditingTextId(draft.id);
                  wsRef.current?.querySelector<HTMLTextAreaElement>('.ed-inline-text-editor')?.focus();
                }
              }}>Edit text</button>
              <button type="button" className="ed-btn" onClick={cancelDraft}>Cancel edit</button>
            </div>
          )}
          {error && (
            <NoticeBanner role="alert" variant="danger" onDismiss={ready ? () => setError('') : undefined}>
              {error}
              {!ready && <button type="button" className="ed-btn" onClick={() => {
                setError('');
                retryPreview();
              }}>Retry</button>}
            </NoticeBanner>
          )}
          {pageReadonly && (
            <NoticeBanner role="status" variant="warning">
              This page has existing modification metadata. Editable saving is disabled; use Export plain PDF or choose another page.
            </NoticeBanner>
          )}
          {notice && (
            <div className="ed-status-pill" role="status">
              <span>{notice}</span>
              {lastSavedDoc?.scene === scene && !draft && viewer && (
                <button
                  type="button"
                  className="ed-status-link"
                  onClick={() => {
                    if (getPlatformType() === 'web') {
                      if (!openPdfInNewTab(lastSavedDoc.bytes, lastSavedDoc.name)) {
                        setError('Allow a new tab to view the updated PDF. Your edits are still here.');
                      }
                      return;
                    }
                    requestLeave({ kind: 'updated', copy: lastSavedDoc });
                  }}
                >
                  View updated PDF
                </button>
              )}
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

        {!ready && !error && !initialPainted && initialOpening === 'full' && (
          <ProcessingLoadingScreen
            message="Opening PDF Editor…"
            description="Rendering page locally."
          />
        )}
        {!ready && !error && initialPainted && <div className="ed-page-loading" role="status">
          <PaperOrbit size={36} /> Preparing page…
        </div>}
        <div className="ed-canvas-wrap" inert={!!busy || !ready}>
          <PageSurface
            workspaceRef={wsRef}
            key={`${page}:${previewAttempt}`}
            pdf={pdf}
            page={page}
            g={g}
            zoom={zoom}
            onZoom={setZoom}
            mode={mode}
            multiSelectMode={multiSelectMode}
            snapEnabled={snapEnabled}
            editingTextId={editingTextId}
            pageScene={currentPageScene}
            selectedIds={selectedIds}
            preview={preview}
            onSelectIds={handleSelectIds}
            onCommitPageScene={(next) => commitPageScene(next)}
            onStartEditText={startEditText}
            croppingId={activeCroppingId}
            pendingCrop={pendingCrop}
            onPendingCropChange={setPendingCrop}
            onStartCropImage={startCropImage}
            onContext={openContext}
            draft={draft} onDraft={updateDraft}
            onCancelEditText={cancelDraft}
            onCommitInkStroke={handleCommitInkStroke}
            drawStyle={drawStyle}
            ready={previewReady}
            error={previewError}
          />
          {activeCroppingId && pendingCrop && (
            <div className="ed-crop-bar" role="toolbar" aria-label="Crop image controls">
              <button type="button" className="ed-btn" onClick={() => resetCropImage()}>
                Reset crop
              </button>
              <button type="button" className="ed-btn" onClick={cancelCropImage}>
                Cancel
              </button>
              <button type="button" className="ed-btn ed-btn-primary" onClick={commitCropImage}>
                Done
              </button>
            </div>
          )}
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
            <EditorInspector onReplace={replaceImage} onStartCrop={startCropImage} onResetCrop={resetCropImage} draft={draft} onDraft={updateDraft} onCancelDraft={cancelDraft}
              pageScene={currentPageScene}
              geometry={g}
              selectedIds={selectedIds}
              multiSelectMode={multiSelectMode}
              mode={mode}
              drawStyle={drawStyle}
              onChangeDrawStyle={setDrawStyle} insertion={insertion} onInsertion={setInsertion}
              ready={ready}
              busy={!!busy}
              canPaste={!!clipboard}
              onSelectIds={handleSelectIds}
              onDuplicate={duplicateSelected}
              onRemove={remove}
              onActions={openActions}
              onPaste={pasteSaved}
              onGroup={groupSelected}
              onUngroup={ungroupSelected}
              onOrder={orderSelected}
              onAlign={alignSelected}
              onDistribute={distributeSelected}
              onRotateSelection={rotateSelected}
              onPreview={setPreview}
              onCommitProps={commitProps}
              onFinishAdjustment={finishAdjustment}
            />
          </aside>
        )}
        {(mobileSheet === 'properties' || mobileSheet === 'layers') && (
          <section
            ref={sheetRef}
            className="ed-sheet ed-mobile-only"
            aria-label={mobileSheet === 'properties' ? 'Object properties' : 'Layers'}
            onFocusCapture={(e) => {
              if (
                e.target instanceof HTMLInputElement ||
                e.target instanceof HTMLTextAreaElement ||
                e.target instanceof HTMLSelectElement
              ) {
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
                onClick={() => {
                  if (!draft?.composing && !draft?.issue) setMobileSheet(null);
                }}
              >
                Done
              </button>
            </div>
            <div className="ed-sheet-scroll">
              <EditorInspector onReplace={replaceImage} onStartCrop={startCropImage} onResetCrop={resetCropImage} draft={draft} onDraft={updateDraft} onCancelDraft={cancelDraft}
                pageScene={currentPageScene}
                geometry={g}
                selectedIds={selectedIds}
                multiSelectMode={multiSelectMode}
                mode={mode}
                drawStyle={drawStyle}
                onChangeDrawStyle={setDrawStyle} insertion={insertion} onInsertion={setInsertion}
                ready={ready}
                busy={!!busy}
                canPaste={!!clipboard}
                section={mobileSheet}
                onSelectIds={handleSelectIds}
                onDuplicate={duplicateSelected}
                onRemove={remove}
                onActions={openActions}
                onPaste={pasteSaved}
                onGroup={groupSelected}
                onUngroup={ungroupSelected}
                onOrder={orderSelected}
                onAlign={alignSelected}
                onDistribute={distributeSelected}
                onRotateSelection={rotateSelected}
                onPreview={setPreview}
                onCommitProps={commitProps}
                onFinishAdjustment={finishAdjustment}
                textInputRef={inspectorTextRef}
              />
            </div>
          </section>
        )}
      </div>

      {actions && createPortal(
        <div ref={actionMenu} className="ed-more-menu ed-context" role="menu"
          aria-label={actions.background ? 'Page actions' : 'Object actions'}
          onContextMenu={e => e.preventDefault()}>
          {actionItems}
        </div>, document.body)}

      {/* Mobile page navigation */}
      {mobileSheet === 'pages' && (
        <div
          ref={drawer} role="dialog" aria-modal="true" aria-label="Pages"
          className="ed-drawer-backdrop ed-mobile-only"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileSheet(null);
          }}
        >
          <aside className="ed-mobile-drawer" aria-label="Page navigation">
            <div className="ed-panel-head">
              <span>Pages ({pages.length})</span>
              {pageSelect}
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

      <ModalDialog
        isOpen={confirmCloseOpen || blocker.state === 'blocked'}
        onClose={stayHere}
        title={
          downloadToConfirm ? 'Check your download' :
          busy === 'saving'
            ? 'Save in progress'
            : pendingLeave?.kind === 'external'
              ? 'Open incoming PDF?'
              : 'Unsaved changes'
        }
        description={
          downloadToConfirm ? 'Download started. Check that the editable PDF was saved before continuing.' :
          pendingLeave?.kind === 'updated' ? 'Opening the exported copy closes the Editor. Check your download first. Plain copies cannot restore editable objects.' :
          draft ? 'Finish or cancel the text edit before saving. Leaving without saving discards the draft.' :
          busy === 'saving'
            ? 'Saving your PDF is still in progress. Stay here until it finishes.'
            : pendingLeave?.kind === 'external'
              ? `Opening "${pendingLeave.file?.name ?? 'new PDF'}" will close the current editor session. Save your edits before continuing.`
              : 'Save your PDF to keep editing your additions later.'
        }
        icon={<TriangleAlert size={22} aria-hidden="true" />}
        maxWidth="520px"
        initialFocusRef={stayButtonRef}
        showCloseButton={false}
      >
        {error && <p role="alert">{error}</p>}
        {notice && !downloadToConfirm && <p role="status">{notice}</p>}
        {!busy && <p className="ed-discard-warning">Discarding changes cannot be undone.</p>}
        <div className="ed-dialog-actions">
          <button ref={stayButtonRef} type="button" className="btn btn-secondary" onClick={stayHere}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger-soft"
            disabled={!!busy}
            onClick={confirmLeave}
          >
            {pendingLeave?.kind === 'updated' ? 'Close editor and view copy' : 'Discard changes'}
          </button>
          {downloadToConfirm ? (
            <button type="button" className="btn btn-primary" onClick={() => {
              if (downloadToConfirm.scene === scene && !draft) executeLeaveAction(pendingLeave, downloadToConfirm);
            }}>I saved the download, continue</button>
          ) : canSave && !draft && pendingLeave?.kind !== 'updated' && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!!busy}
              onClick={async () => {
                const attempt = ++leaveAttempt.current;
                const action = pendingLeave;
                const savedOutcome = await save(false);
                if (attempt !== leaveAttempt.current || !savedOutcome) return;
                if (!savedOutcome.confirmed) setDownloadToConfirm(savedOutcome);
                else {
                  setConfirmCloseOpen(false);
                  setPendingLeave(null);
                  executeLeaveAction(action, savedOutcome);
                }
              }}
            >
              Save and continue
            </button>
          )}
        </div>
      </ModalDialog>
      {media && <ImageDialog signature={media.signature} replace={!!media.replace} onClose={() => setMedia(null)} onInsert={insertImage} />}
    </section>
    </ImageContext.Provider>
  );
}
