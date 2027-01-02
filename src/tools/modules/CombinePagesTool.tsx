// Arrange one local PDF into ordered sheets and send its native composition plan to the worker.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Undo2,
  Redo2,
  Plus,
  Eye,
  Info,
  PanelsTopLeft,
  ChevronDown,
  SlidersHorizontal,
  FileOutput,
  Pencil,
  RotateCcw,
} from 'lucide-react';

import NoticeBanner from '../../components/NoticeBanner';
import { useShell } from '../../hooks/useShell';
import { useToast } from '../../hooks/useToast';
import { getPlatformType } from '../../platform';
import type { CompositionPlan } from '../../core/composition/plan';
import { preflight, exportIssue, REMOVAL_DETAILS } from './combine/compatibility';
import { Desk } from './combine/Desk';
import { identify, placeOne } from './combine/placement';
import { Arrangement } from './combine/Arrangement';
import OutputFilenameInput from '../../components/OutputFilenameInput';
import { pdfProcessingService } from '../../core/worker/service';
import type { ToolComponentProps } from '../types';
import { CompositionSource, type WorkspaceProps } from './CompositionSource';
import { Action } from './crop/CropPreview';
import { same, full, type Margins } from './crop/model';
import {
  initial,
  insert,
  layoutFor,
  output,
  place,
  plan,
  separate,
  splitAt,
  type Book,
  type Layout,
  type Group,
  type Piece,
} from './combine/model';
import { Preview } from './combine/Preview';
import { Sources } from './combine/Sources';
import { propose, type PlacementOptions } from './combine/selection';
import { SheetControls } from './combine/SheetControls';
import { RegionEditor } from './combine/RegionEditor';
import { LayoutControls } from './combine/LayoutControls';
import './crop/crop.css';
import './combine/combine.css';

export default function CombinePagesTool(props: ToolComponentProps) {
  return <CompositionSource {...props} workspace={Workspace} />;
}

type Tab = 'Canvas' | 'Sources' | 'Sheet' | 'Layout';
type Snapshot = { active: number; book: Book; index: number; selected: Piece[]; options: PlacementOptions };
type Editor = { piece: Piece; item?: number };
type History = { past: Snapshot[]; future: Snapshot[] };
type Restore = {
  fileId: string;
  book: Book;
  index: number;
  history: History;
  active: number;
  tab: Tab;
  sequence: number;
};

function Workspace({
  stagedFiles,
  onFilesChange,
  pages,
  features,
  pdf,
  fileId,
  bytes,
  controls,
  isProcessing,
  onExecute,
  onExtraStateChange,
  extraState,
  outputBaseName,
  onOutputBaseNameChange,
  defaultBaseName,
}: WorkspaceProps) {
  const { showToast } = useToast();
  const { shell, setActiveWorkspace } = useShell();
  useLayoutEffect(() => {
    if (shell !== 'app' || getPlatformType() !== 'android') return;
    setActiveWorkspace?.('combine-pages');
    return () => setActiveWorkspace?.('none');
  }, [shell, setActiveWorkspace]);
  const [range, enter] = useState('');
  const [failure, report] = useState<{ output: CompositionPlan; message: string }>();
  const [consent, confirmOmission] = useState<string>();
  const [structureConsent, confirmStructure] = useState<string>();
  const previous = extraState?.combine as Restore | undefined;
  const saved = previous?.fileId === fileId ? previous : undefined;
  const [history, record] = useState<History>(saved?.history ?? { past: [], future: [] });
  const sequence = useRef(saved?.sequence ?? 0);
  const allocate = () => 'w' + ++sequence.current;
  const [active, activate] = useState(saved?.active ?? -1);
  const [previewing, previewPdf] = useState(false);
  const [generated, cache] = useState<{ plan: CompositionPlan; bytes: Uint8Array }>();

  const [book, setBook] = useState(
    () => saved?.book ?? { saved: [], groups: identify(initial(pages).groups, allocate) },
  );
  const [index, go] = useState(saved?.index ?? 0);
  const [picker, browseSources] = useState({ start: 0, library: false });
  const [selected, select] = useState<Piece[]>([]);
  const [options, configure] = useState<PlacementOptions>({});
  const [tab, show] = useState<Tab>(saved?.tab ?? 'Canvas');
  const [draft, setDraft] = useState<Layout>();
  const [editor, edit] = useState<Editor>();
  const [reset, ask] = useState<'empty' | 'originals' | 'remove'>();
  const workspace = useRef<HTMLElement>(null);
  const panel = useRef<HTMLElement>(null);
  const [looking, look] = useState<number>();
  const { groups } = book;
  const sheets = useMemo(() => output(pages, groups), [pages, groups]);
  const current = Math.min(index, Math.max(0, sheets.length - 1));
  const sheet = sheets[current];
  const group = sheet && groups[sheet.group];
  const source = pages[sheet?.items[0]?.piece.page ?? 0];
  const proposal = useMemo(
    () => propose(pages, groups, sheets, current, selected, options),
    [pages, groups, sheets, current, selected, options],
  );
  const visible = proposal?.sheets ?? sheets;
  const composition = useMemo(() => plan(fileId, pages, visible), [fileId, pages, visible]);
  const { omitted, removals, issue, keep, consentKey } = useMemo(
    () => preflight(features, composition),
    [features, composition],
  );
  // Permanently clear prior consent whenever the effective plan or required removals change,
  // so toggling away and back never silently re-activates stale consent.
  if (consent !== undefined && consent !== consentKey) confirmOmission(undefined);
  if (structureConsent !== undefined && structureConsent !== consentKey) confirmStructure(undefined);
  const problem = issue ?? (failure?.output === composition ? failure.message : undefined);
  const needsFileConsent = omitted.length > 0 && consent !== consentKey;
  const needsStructureConsent = removals.length > 0 && structureConsent !== consentKey;
  const exportBlocked = !!problem || needsFileConsent || needsStructureConsent;
  const displayed = proposal ? Math.min(looking ?? proposal.position, visible.length - 1) : current;
  const preview = visible[displayed];
  const names = visible.map(({ items }, i) => {
    const label = 'Page ' + (i + 1);
    if (!items.length) return label + ' · Blank';
    if (items.length === 1) {
      const source = items[0].piece.label;
      return source === label ? label : label + ' · ' + source;
    }
    return label + ' · ' + items.length + ' items';
  });
  const unchanged =
    sheets.length === pages.length &&
    sheets.every((s, i) => !s.layout && s.items[0].piece.page === i && same(s.items[0].piece.margins, full));
  const snapshot = { active, book, index: current, selected, options };
  const choosing = tab === 'Sources' || !sheet;
  function focusPreview(controls = false) {
    requestAnimationFrame(() => {
      const node = controls ? panel.current : workspace.current;
      node?.focus({ preventScroll: true });
      // In two columns anchor the higher panel beside the file name.
      const stacked = window.matchMedia('(max-width: 719px)').matches;
      const anchor = stacked
        ? node
        : panel.current?.classList.contains('cp-choosing')
          ? workspace.current
          : panel.current;
      anchor?.scrollIntoView({ behavior: 'instant', block: stacked || controls ? 'start' : 'nearest' });
    });
  }
  function browse(next: number) {
    if (proposal) look(next);
    else navigate(next);
  }
  function navigate(next: number) {
    go(next);
    activate(-1);
    look(undefined);
    ask(undefined);
    enter('');
    setDraft(undefined);
  }
  function restore(s: Snapshot) {
    setBook(s.book);
    select(s.selected);
    configure(s.options);
    navigate(s.index);
    activate(s.active);
    cache(undefined);
    previewPdf(false);
    if (!s.book.groups.length) show('Sources');
  }
  function commit(next: Group[], at = current, picks = selected, library = book.saved, focus = -1) {
    record({ past: [...history.past.slice(-49), snapshot], future: [] });
    restore({
      active: focus,
      book: { groups: identify(next, allocate), saved: library },
      index: Math.max(0, at),
      selected: picks,
      options: picks.length ? options : {},
    });
  }
  function travel(back: boolean) {
    const { past, future } = history;
    const next = (back ? past : future).at(-1);
    if (!next) return;
    restore(next);
    record(
      back
        ? { past: past.slice(0, -1), future: [...future, snapshot] }
        : { past: [...past, snapshot], future: future.slice(0, -1) },
    );
    if (next.selected.length || !next.book.groups.length) show('Sources');
    else if (tab === 'Sources') show('Sheet');
  }
  function assign() {
    if (!proposal) return;
    commit(proposal.groups, proposal.position, []);
    show('Canvas');
  }
  function sheetAction(action: 'blank' | 'copy' | 'remove' | 'move' | 'split', target = current) {
    const parts = splitAt(groups, sheets, current);
    const list = parts.groups.slice();
    let at = current;
    if (action === 'blank') {
      list.splice(sheet ? parts.index + 1 : 0, 0, { items: [], layout: layoutFor(sheet ?? pages[0]) });
      at = sheet ? current + 1 : 0;
    } else if (action === 'copy') {
      const copy = {
        ...separate(sheet),
        uid: undefined,
        items: sheet.items.map((a) => ({ ...a.piece, instance: undefined })),
      };
      if (!sheet.layout) copy.items = [{ ...copy.items[0], originalLeaf: false }];
      list.splice(parts.index + 1, 0, copy);
      at++;
    } else if (action === 'remove') list.splice(parts.index, 1);
    else if (action === 'move') {
      const [removed] = list.splice(parts.index, 1);
      const others = output(pages, list);
      const split = splitAt(list, others, target);
      commit(insert(split.groups, split.index, removed), target);
      return;
    }
    commit(list, at);
    if (action === 'blank') show('Layout');
  }
  function editItems(items: Piece[]) {
    const parts = splitAt(groups, sheets, current);
    const next = parts.groups.slice();
    next[parts.index] = {
      uid: sheet.uid,
      items,
      layout: sheet.layout ?? (items.length === 1 ? null : layoutFor(sheet, 'Grid')),
    };
    commit(next);
  }
  function moveItem(item: number, to: number) {
    const parts = splitAt(groups, sheets, current);
    const list = parts.groups.slice();
    const items = list[parts.index].items.slice();
    const [piece] = items.splice(item, 1);
    // Keep the emptied sheet as a blank until explicitly removed.
    list[parts.index] = { uid: sheet.uid, items, layout: sheet.layout ?? layoutFor(sheet) };
    const target = splitAt(list, output(pages, list), to);
    if (target.groups[target.index].fixed) {
      const placed = placeOne(pages, sheets[to], piece);
      if (!placed) {
        showToast('No room on that page. Resize a region or choose a different page.', 5000, 'warning');
        return;
      }
      const next = target.groups.slice();
      next[target.index] = placed;
      commit(next, to);
    } else commit(place(target.groups, target.groups[target.index], [piece], pages), to);
  }
  function saveRegion(margins: Margins) {
    if (!editor) return;
    const { item, piece } = editor;
    const n = book.saved.length + 1;
    const cut: Piece = {
      page: piece.page,
      id: 'r' + n,
      margins,
      label: 'Page ' + (piece.page + 1) + ' · Crop ' + n,
    };
    const library = [...book.saved, cut];
    if (item === undefined) {
      // Cropping a selected thumbnail replaces that choice in place. It can
      // always be selected again alongside its crop.
      const picks = selected.some((p) => p.id === piece.id)
        ? selected.map((p) => (p.id === piece.id ? cut : p))
        : [...selected, cut];
      commit(groups, current, picks, library);
    } else {
      const parts = splitAt(groups, sheets, current);
      const next = parts.groups.slice();
      next[parts.index] = {
        uid: sheet.uid,
        layout: sheet.layout,
        items: sheet.items.map((x, i) =>
          i === item ? { ...cut, instance: x.piece.instance, rotation: x.piece.rotation } : x.piece,
        ),
      };
      commit(next, current, selected, library);
    }
    edit(undefined);
    focusPreview(item === undefined);
  }
  function run(destination?: 'save' | 'preview') {
    if (exportBlocked) return;
    const result = proposal ? { groups: proposal.groups, saved: book.saved } : book;
    if (destination !== 'preview')
      onExtraStateChange?.('combine', {
        fileId,
        book: proposal ? { ...result, groups: identify(result.groups, allocate) } : result,
        index: displayed,
        history: proposal ? { past: [...history.past.slice(-49), snapshot], future: [] } : history,
        active,
        sequence: sequence.current,
        tab: tab === 'Canvas' ? 'Canvas' : 'Sheet',
      } satisfies Restore);
    void onExecute(
      (signal) =>
        generated?.plan === composition
          ? Promise.resolve(generated.bytes)
          : pdfProcessingService.execute(
              'compose',
              {
                sourceId: fileId,
                buffer: bytes,
                plan: composition,
                excludeFilesOnOmittedPages: omitted,
                removeStructures: removals,
                consentKey,
              },
              { signal },
            ),
      (error) => {
        const message = exportIssue(error);
        if (message) report({ output: composition, message });
        else
          showToast(
            'Export interrupted. Your changes are safe. Choose ' +
              (destination ? 'Save PDF' : 'Create PDF') +
              ' to retry.',
            6000,
            'error',
          );
      },
      destination === 'preview'
        ? (data) => {
            cache({ plan: composition, bytes: data });
            previewPdf(true);
          }
        : destination,
    );
  }
  if (editor)
    return (
      <RegionEditor
        piece={editor.piece}
        editing={editor.item !== undefined}
        pages={pages}
        pdf={pdf}
        cancel={() => {
          edit(undefined);
          focusPreview(true);
        }}
        save={saveRegion}
      />
    );
  const flow = sheets.filter((s) => s.group === sheet?.group);
  const first = preview?.items[0]?.piece;
  const mode = preview?.layout?.mode ?? (first && same(first.margins, full) ? 'Original' : 'Cropped page');
  const cropped = visible.some((s) => s.items.some((i) => !same(i.piece.margins, full)));
  const choose = () => {
    show('Sources');
    setDraft(undefined);
    focusPreview(true);
  };
  const fullPageOnly =
    selected.length === 1 &&
    same(selected[0].margins, full) &&
    !options.action &&
    !options.mode &&
    !options.only &&
    unchanged;
  const notices = (
    <>
      {problem && (
        <NoticeBanner variant="warning" role="alert">
          {problem}
          {keep && proposal?.action === 'replace' && (
            <button
              className="cp-link"
              onClick={() => {
                configure({ ...options, action: 'insert', position: undefined });
                look(undefined);
              }}
            >
              Keep originals
            </button>
          )}
        </NoticeBanner>
      )}
      {!problem && !!removals.length && (
        <div className="sw cp-removals">
          <details className="cp-details" key={removals.join(',')}>
            <summary>
              <span>
                Allow removal from the output
                <small id="cp-structure-note">
                  {removals.map((r) => REMOVAL_DETAILS[r].label).join(' · ')}
                  {removals.includes('tags') && ' — Screen readers may lose reading order.'}
                </small>
              </span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className="cp-consequences">
              {removals.map((r) => (
                <small key={r}>{REMOVAL_DETAILS[r].consequence}</small>
              ))}
            </div>
          </details>
          <button
            role="switch"
            aria-label="Allow removing affected document structures"
            aria-describedby="cp-structure-note"
            aria-checked={structureConsent === consentKey}
            className={structureConsent === consentKey ? 'tg on' : 'tg'}
            onClick={() => confirmStructure(structureConsent === consentKey ? undefined : consentKey)}
          />
        </div>
      )}
      {!problem && !!omitted.length && (
        <div className="sw">
          <span>
            Exclude attached files from {omitted.length} omitted {omitted.length === 1 ? 'page' : 'pages'}
            <small id="cp-attachment-note">Shared files may remain attached elsewhere in the PDF.</small>
          </span>
          <button
            role="switch"
            aria-label="Exclude attached files"
            aria-describedby="cp-attachment-note"
            aria-checked={consent === consentKey}
            className={consent === consentKey ? 'tg on' : 'tg'}
            onClick={() => confirmOmission(consent === consentKey ? undefined : consentKey)}
          />
        </div>
      )}
    </>
  );
  const exportControls = (
    <>
      {notices}
      {cropped && (
        <div className="crop-note">
          <Info size={16} />
          Cropped content may be recoverable. Cropping is not secure redaction.
        </div>
      )}
      {fullPageOnly && <small>Choose another page to combine.</small>}
      <button
        className="cta cp-create"
        disabled={isProcessing || !!draft || !!reset || !!range || fullPageOnly || exportBlocked}
        onClick={() => run()}
      >
        <FileOutput size={17} />
        Create PDF
      </button>
    </>
  );
  if (tab === 'Canvas' && sheet && !proposal)
    return (
      <Desk
        pages={pages}
        pdf={pdf}
        controls={controls}
        name={stagedFiles[0].name}
        close={() => {
          onExtraStateChange?.('combine', undefined);
          onFilesChange?.([]);
        }}
        book={book}
        current={current}
        sheets={sheets}
        active={active}
        select={activate}
        navigate={navigate}
        outputBaseName={outputBaseName}
        onOutputBaseNameChange={onOutputBaseNameChange}
        defaultBaseName={defaultBaseName}
        commit={(next, at, i, library) => commit(next, at, [], library, i)}
        undo={history.past.length ? () => travel(true) : undefined}
        redo={history.future.length ? () => travel(false) : undefined}
        batch={choose}
        settings={() => {
          show('Sheet');
          focusPreview();
        }}
        notices={notices}
        run={(preview) => run(preview ? 'preview' : 'save')}
        generated={previewing && generated?.plan === composition ? generated.bytes : undefined}
        back={() => previewPdf(false)}
        disabled={isProcessing || exportBlocked}
      />
    );
  const previewPane = (
    <section
      ref={workspace}
      tabIndex={-1}
      className={'card crop-work cp-work' + (choosing ? ' opts cp-result' : ' tp-work')}
      aria-label="PDF preview"
    >
      <div className="cp-title crop-row cp-between">
        <strong>{proposal || !unchanged ? 'PDF preview' : 'Original PDF'}</strong>
        <span role="status">
          {pages.length} {pages.length === 1 ? 'page' : 'pages'}
          {(proposal || !unchanged) && (
            <>
              {' '}
              → {visible.length} {visible.length === 1 ? 'page' : 'pages'}
            </>
          )}
        </span>
      </div>
      <div className="crop-row crop-nav">
        <Action label="Previous page" disabled={!displayed} run={() => browse(displayed - 1)}>
          <ChevronLeft size={18} />
        </Action>
        <select
          aria-label="Output page"
          value={displayed}
          disabled={!preview}
          onChange={(e) => browse(Number(e.target.value))}
        >
          {!preview && <option>No pages</option>}
          {names.map((name, i) => (
            <option key={i} value={i}>
              {name}
            </option>
          ))}
        </select>
        <Action
          label="Next page"
          disabled={displayed + 1 >= visible.length}
          run={() => browse(displayed + 1)}
        >
          <ChevronRight size={18} />
        </Action>
        <span className="crop-space" />
        <Action label="Undo" disabled={!history.past.length} run={() => travel(true)}>
          <Undo2 size={18} />
        </Action>
        <Action label="Redo" disabled={!history.future.length} run={() => travel(false)}>
          <Redo2 size={18} />
        </Action>
      </div>
      {preview ? (
        <Preview key={displayed} sheet={preview} pdf={pdf} pages={pages} />
      ) : (
        <div className="cp-empty">
          <PanelsTopLeft size={38} />
          <strong>Select pages to start</strong>
          <span>Only your selection will be included.</span>
        </div>
      )}
      {proposal && (
        <div className="cp-result-actions cp-options crop-settings">
          <Arrangement
            proposal={proposal}
            options={options}
            sheets={sheets}
            configure={(o) => {
              configure(o);
              look(undefined);
            }}
          />
          {exportControls}
          <div className="crop-row cp-between">
            <button className="cp-link" disabled={!!range} onClick={assign}>
              <Pencil size={15} />
              Edit result
            </button>
            <button className="cp-link cp-mobile" onClick={() => focusPreview(true)}>
              Back to selection
            </button>
          </div>
        </div>
      )}
    </section>
  );
  const controlsPane = (
    <section
      ref={panel}
      tabIndex={-1}
      className={'card crop-settings cp-options' + (choosing ? ' tp-work cp-choosing' : ' opts')}
      aria-label={choosing ? 'Choose PDF content' : 'Edit output PDF'}
    >
      {controls}
      {sheet && !proposal && (
        <button
          className="cp-link"
          onClick={() => {
            setDraft(undefined);
            ask(undefined);
            show('Canvas');
          }}
        >
          Back to workspace
        </button>
      )}
      {choosing ? (
        <>
          <Sources
            picker={picker}
            browse={browseSources}
            range={range}
            enter={enter}
            pages={pages}
            pdf={pdf}
            saved={book.saved}
            selected={selected}
            select={(items) => {
              select(items);
              ask(undefined);
              if (!items.length) configure({});
              look(undefined);
            }}
            crop={(piece) => {
              enter('');
              edit({ piece });
            }}
          />
          {unchanged &&
            proposal &&
            proposal.action !== 'append' &&
            (options.only || !!proposal.remaining) && (
              <div className="sw">
                <span>
                  Keep other pages
                  <small>
                    {options.only
                      ? 'Only your selection will be saved.'
                      : 'Unselected pages stay in the PDF.'}
                  </small>
                </span>
                <button
                  role="switch"
                  aria-label="Keep other pages"
                  aria-checked={!options.only}
                  className={!options.only ? 'tg on' : 'tg'}
                  onClick={() => {
                    configure({ ...options, only: !options.only });
                    look(undefined);
                  }}
                />
              </div>
            )}
          {proposal && (
            <button className="cp-mobile cp-link" onClick={() => focusPreview()}>
              <Eye size={16} />
              Preview
            </button>
          )}
        </>
      ) : (
        <>
          <div className="crop-row cp-between">
            <strong className="cp-heading">
              Page {current + 1} of {sheets.length}
            </strong>
            <button className="cp-link" onClick={choose}>
              <Plus size={16} />
              Choose pages
            </button>
          </div>
          {sheet.fixed ? (
            <small>Use the workspace to move, resize or arrange regions on this page.</small>
          ) : (
            <>
              {tab === 'Sheet' && (
                <SheetControls
                  key={current}
                  sheet={sheet}
                  names={names}
                  current={current}
                  moveItem={moveItem}
                  editItems={editItems}
                  crop={(piece, item) => edit({ piece, item })}
                />
              )}
              <button
                className="cp-toggle"
                aria-label="Page layout"
                aria-expanded={tab === 'Layout'}
                onClick={() => {
                  show(tab === 'Layout' ? 'Sheet' : 'Layout');
                  setDraft(undefined);
                }}
              >
                <SlidersHorizontal size={16} /> Page layout <span className="crop-space" />
                <span>{mode}</span>
                <ChevronDown size={16} />
              </button>
              {tab === 'Layout' && (
                <>
                  {flow.length > 1 && (
                    <div className="crop-group">
                      <small>
                        Changes apply to pages {current - flow.indexOf(sheet) + 1}–
                        {current - flow.indexOf(sheet) + flow.length} together.
                      </small>
                      <button className="btn btn-secondary" onClick={() => sheetAction('split')}>
                        Edit pages independently
                      </button>
                    </div>
                  )}
                  {!sheet.layout && (
                    <small className="crop-note">Changing the layout fits this page onto a new page.</small>
                  )}
                  <LayoutControls
                    draft={draft}
                    setDraft={setDraft}
                    layout={sheet.layout ?? layoutFor(sheet)}
                    source={source}
                    apply={(layout) => {
                      const next = groups.slice();
                      next[sheet.group] = { ...group, fixed: undefined, layout };
                      commit(next, current - flow.indexOf(sheet));
                    }}
                  />
                  <small className="crop-note">
                    Scale on this page ·{' '}
                    {sheet.items.length
                      ? [...new Set(sheet.items.map((x) => Number((x.scale * 100).toFixed(2)) + '%'))].join(
                          ', ',
                        )
                      : 'Blank'}
                  </small>
                </>
              )}
            </>
          )}
        </>
      )}
      {!proposal && (
        <>
          {!choosing && !unchanged && (
            <>
              <details className="cp-details">
                <summary>
                  Rename PDF
                  <ChevronDown size={16} />
                </summary>
                <OutputFilenameInput
                  label="Output file name"
                  value={outputBaseName ?? ''}
                  onChange={onOutputBaseNameChange ?? (() => {})}
                  placeholder={defaultBaseName ?? 'combined-document'}
                  extension=".pdf"
                />
              </details>
              {exportControls}
            </>
          )}
          {!reset && choosing && sheet && (
            <div className="crop-row cp-between">
              <button
                className="cp-link"
                onClick={() => {
                  show('Sheet');
                  focusPreview();
                }}
              >
                <Pencil size={15} />
                {unchanged ? 'Edit page ' + (current + 1) : 'Back to your PDF'}
              </button>
              <button className="cp-link" onClick={() => ask('empty')}>
                Start empty
              </button>
            </div>
          )}
          {!reset && !sheet && (
            <div className="crop-row cp-between">
              <button className="cp-link" onClick={() => sheetAction('blank')}>
                <Plus size={15} />
                Blank page
              </button>
              <button className="cp-link" onClick={() => ask('originals')}>
                <RotateCcw size={14} />
                Reset output
              </button>
            </div>
          )}
          {!choosing && !reset && (
            <details className="cp-details">
              <summary>
                Manage pages
                <ChevronDown size={16} />
              </summary>
              <div className="crop-group">
                {names.length > 1 && (
                  <label>
                    Page position
                    <select value={current} onChange={(e) => sheetAction('move', Number(e.target.value))}>
                      {names.map((_, i) => (
                        <option key={i} value={i}>
                          {i + 1}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <small>
                  New pages and copies go after page {current + 1}. Removing a page only changes the new PDF.
                </small>
                <div className="crop-row cp-between">
                  <button className="cp-link" onClick={() => sheetAction('blank')}>
                    <Plus size={15} />
                    Blank page
                  </button>
                  <button className="cp-link" onClick={() => sheetAction('copy')}>
                    Duplicate page
                  </button>
                  <button className="cp-link" onClick={() => ask('remove')}>
                    Remove page
                  </button>
                </div>
                <div className="crop-row cp-between">
                  <button className="cp-link" onClick={() => ask('empty')}>
                    Start empty
                  </button>
                  {!unchanged && (
                    <button className="cp-link" onClick={() => ask('originals')}>
                      <RotateCcw size={14} />
                      Reset output
                    </button>
                  )}
                </div>
              </div>
            </details>
          )}
          {reset && (
            <div className="cp-confirm" role="alert">
              {reset === 'remove'
                ? 'Remove page ' + (current + 1) + ' and everything on it from the new PDF?'
                : reset === 'empty'
                  ? 'Clear all pages and choose only what you need?'
                  : 'Replace all pages with the original pages?'}{' '}
              Your file and saved crops stay intact.
              <div className="crop-row">
                <button
                  className="btn btn-secondary"
                  onClick={() => {
                    if (reset === 'remove') {
                      sheetAction('remove');
                      return;
                    }
                    commit(reset === 'empty' ? [] : initial(pages).groups, 0, []);
                    show('Sources');
                  }}
                >
                  Confirm
                </button>
                <button className="cp-link" onClick={() => ask(undefined)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
  return choosing ? (
    <>
      {controlsPane}
      {previewPane}
    </>
  ) : (
    <>
      {previewPane}
      {controlsPane}
    </>
  );
}
