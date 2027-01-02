import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crop,
  Ellipsis,
  Eye,
  FileInput,
  FilePlus2,
  LayoutGrid,
  ListChecks,
  PanelLeft,
  PanelLeftClose,
  Plus,
  Redo2,
  RotateCw,
  Settings2,
  ArrowUpDown,
  Trash2,
  Undo2,
} from 'lucide-react';
import ModalDialog from '../../../components/ModalDialog';
import OutputFilenameInput from '../../../components/OutputFilenameInput';
import { useShell } from '../../../hooks/useShell';
import { useToast } from '../../../hooks/useToast';
import type { WorkspaceProps } from '../CompositionSource';
import { Action } from '../crop/CropPreview';
import { same, full, type Margins } from '../crop/model';
import { RegionEditor } from './RegionEditor';
import { LayoutControls } from './LayoutControls';
import { PaperCanvas } from './Preview';
import { Library } from './Library';
import { Stage } from './Stage';
import { ResultPreview } from './ResultPreview';
import {
  check,
  layoutFor,
  original,
  output,
  splitAt,
  sizeLabel,
  type Book,
  type Output,
  type Piece,
  type Group,
  type Item,
  type Layout,
} from './model';
import {
  fitTogether,
  fits,
  fixedSheet,
  originalIndex,
  placeOne,
  replaceSheet,
  rescale,
  restoreAt,
  restorePage,
  swap,
} from './placement';
import './desk.css';

type Props = Pick<
  WorkspaceProps,
  'pages' | 'pdf' | 'onPreparationChange' | 'outputBaseName' | 'onOutputBaseNameChange' | 'defaultBaseName'
> & {
  book: Book;
  sheets: Output[];
  current: number;
  active: number;
  name: string;
  close: () => void;
  select: (i: number) => void;
  navigate: (n: number) => void;
  commit: (groups: Group[], index: number, active: number, saved?: Piece[]) => void;
  undo?: () => void;
  redo?: () => void;
  batch: () => void;
  settings: () => void;
  notices: ReactNode;
  disabled: boolean;
  run: (preview: boolean) => void;
  generated?: Uint8Array;
  back: () => void;
};
export function CloseDocument({ name, close }: Pick<Props, 'name' | 'close'>) {
  const [open, show] = useState(false);
  return (
    <>
      <Action label={'Remove ' + name} run={() => show(true)}>
        <ArrowLeft size={17} />
      </Action>
      <ModalDialog
        isOpen={open}
        title="Close this PDF?"
        onClose={() => show(false)}
        className="desk-modal desk-leave"
      >
        <div className="crop-group">
          <p>Closing discards your edits and saved crops. The original PDF stays unchanged.</p>
          <button className="btn btn-danger" onClick={close}>
            Close PDF
          </button>
          <button className="btn btn-secondary" onClick={() => show(false)}>
            Cancel
          </button>
        </div>
      </ModalDialog>
    </>
  );
}

type Dialog = 'add' | 'crop' | 'insert' | 'move' | 'layout' | 'more' | 'restore' | 'swap' | 'page';
type Overflow = {
  items: Piece[];
  piece: Piece;
  library: Piece[];
  remove?: number;
  replacement?: number;
  from?: number;
};
const percent = (scale: number) => Number((scale * 100).toFixed(2)) + '%';

export function Desk({
  book,
  sheets,
  current,
  active,
  name,
  close,
  pages,
  pdf,
  select,
  navigate,
  commit,
  undo,
  redo,
  batch,
  settings,
  notices,
  disabled,
  run,
  generated,
  back,
  onPreparationChange,
  outputBaseName,
  onOutputBaseNameChange,
  defaultBaseName,
}: Props) {
  const { showToast } = useToast();
  const dedicated = useShell().activeWorkspace === 'combine-pages';
  const root = useRef<HTMLElement>(null);
  const [collapsed, collapse] = useState(false);
  const [dialog, open] = useState<Dialog>();
  const [source, pick] = useState(original(0));
  const [remove, toggle] = useState(false);
  const [restore, request] = useState(0);
  const [layout, change] = useState<Layout>();
  const [overflow, problem] = useState<Overflow>();
  const [adding, add] = useState(false);
  const [previewAt, view] = useState(current);
  const [position, adjust] = useState({ x: 0, y: 0, scale: 100 });
  const s = sheets[current];
  const item = s.items[active];
  const focused = item?.piece ?? s.items[0]?.piece;
  const { groups, saved } = book;
  const originalAt = originalIndex(sheets, source.page);
  const removable = originalAt >= 0 && originalAt !== current;
  const removing = remove && removable;
  const count = sheets.length;
  const oversized = Math.max(s.width, s.height) > 14400;
  const l = layout ?? s.layout ?? layoutFor(s);
  const sourceGeometry = pages[focused?.page ?? 0];
  const page = generated ? previewAt : current;
  const busy = disabled || !!overflow;
  function dismiss() {
    open(undefined);
    problem(undefined);
    change(undefined);
    toggle(false);
  }
  function apply(next: Group[], index = current, i = -1, library = saved) {
    dismiss();
    commit(next, index, i, library);
  }
  useLayoutEffect(() => {
    const node = root.current!;
    const scroller = node.closest<HTMLElement>('.wscroll,.main');
    if (!scroller) return;
    scroller.scrollTop = 0;
    const resize = () => {
      const height = dedicated
        ? scroller.clientHeight
        : Math.floor(scroller.getBoundingClientRect().bottom - node.getBoundingClientRect().top - 6);
      if (height <= 0) return;
      node.style.setProperty('--desk-height', height + 'px');
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [dedicated]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || dialog || overflow || document.querySelector('[aria-modal=true]')) return;
      if (e.key === 'Escape' && (generated || active !== -1)) {
        e.preventDefault();
        if (generated) back();
        else select(-1);
      }
      if (
        !generated &&
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'z' &&
        !(e.target instanceof HTMLInputElement)
      ) {
        e.preventDefault();
        if (e.shiftKey) redo?.();
        else undo?.();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  function choose(p: Piece, action: Dialog = 'add') {
    pick(p);
    toggle(false);
    add(true);
    open(action);
  }
  function suggest() {
    const n = focused?.page ?? current - 1;
    choose(original(Math.min(pages.length - 1, n + 1)));
  }
  function edit(i = active) {
    const a = s.items[i];
    if (!a) return;
    select(i);
    pick(a.piece);
    add(false);
    toggle(false);
    open('crop');
  }
  function replace(group: Group, i: number, library = saved, removed?: number) {
    const next = replaceSheet(groups, sheets, current, group, removed);
    apply(next, current - Number(removed !== undefined && removed < current), i, library);
  }
  function put(
    piece: Piece,
    library = saved,
    replacement?: number,
    removed?: number,
    drop?: { x: number; y: number },
  ) {
    if (oversized) {
      showToast('Choose a smaller paper size in Layout before placing content.', 5000, 'warning');
      return;
    }
    const result = placeOne(pages, s, piece, replacement, drop);
    if (result) {
      replace(result, replacement ?? s.items.length, library, removed);
      return;
    }
    const items = s.items.map((i) => i.piece);
    items[replacement ?? items.length] = piece;
    problem({ items, piece, library, remove: removed, replacement });
  }
  function saveCrop(margins: Margins) {
    const n = saved.length + 1;
    const cut: Piece = {
      page: source.page,
      id: 'r' + n,
      margins,
      label: 'Page ' + (source.page + 1) + ' · Crop ' + n,
    };
    const instance = adding ? cut : { ...cut, rotation: item.piece.rotation, instance: item.piece.instance };
    put(instance, [...saved, cut], adding ? undefined : active, removing ? originalAt : undefined);
  }
  function move(i: number, a: Item) {
    if (oversized) return;
    const old = s.items[i];
    if (old.x === a.x && old.y === a.y && old.scale === a.scale) {
      dismiss();
      return;
    }
    replace(
      fixedSheet(
        s,
        s.items.map((x, k) => (k === i ? a : x)),
      ),
      i,
    );
  }
  function exchange(j: number) {
    const group = swap(s, active, j);
    if (group) replace(group, j);
    else {
      dismiss();
      showToast('These regions do not fit in each other’s space. Resize one or use Layout.', 5500, 'warning');
    }
  }
  function restoreOriginal(n: number) {
    request(n);
    open('restore');
  }
  function blank() {
    const parts = splitAt(groups, sheets, current);
    const next = parts.groups.slice();
    next.splice(parts.index + 1, 0, { items: [], layout: layoutFor(s) });
    apply(next, current + 1);
    open('layout');
  }
  function transfer(to: number) {
    const target = sheets[to];
    if (Math.max(target.width, target.height) > 14400) {
      showToast('Choose a smaller destination sheet.', 4000, 'warning');
      return;
    }
    const next = placeOne(pages, target, item.piece);
    if (!next) {
      problem({
        items: [...target.items.map((a) => a.piece), item.piece],
        piece: item.piece,
        library: saved,
        from: to,
      });
      return;
    }
    sendTo(to, next);
  }
  function sendTo(to: number, g: Group) {
    const list = replaceSheet(
      groups,
      sheets,
      current,
      fixedSheet(
        s,
        s.items.filter((_, i) => i !== active),
      ),
    );
    apply(replaceSheet(list, output(pages, list), to, g), to, sheets[to].items.length);
  }
  // Switching sheets remounts Stage to reset zoom. Keep keyboard navigation
  // on the page picker without stealing focus from touch or the page buttons.
  const focusPicker = useRef(false);
  const picker = useRef<HTMLSelectElement>(null);
  useLayoutEffect(() => {
    if (focusPicker.current) picker.current?.focus({ preventScroll: true });
    focusPicker.current = false;
  }, [page]);
  const navigation = (
    <>
      <Action
        label="Previous page"
        disabled={!page}
        run={() => (generated ? view(page - 1) : navigate(page - 1))}
      >
        <ChevronLeft size={17} />
      </Action>
      <select
        ref={picker}
        aria-label="Output page"
        value={page}
        onChange={(e) => {
          const next = Number(e.target.value);
          focusPicker.current = next !== page && e.target.matches(':focus-visible:not([data-touch-focus])');
          if (generated) view(next);
          else navigate(next);
        }}
      >
        {sheets.map((sh, i) => (
          <option key={sh.uid ?? i} value={i}>
            {i + 1} of {count}
          </option>
        ))}
      </select>
      <Action
        label="Next page"
        disabled={page === count - 1}
        run={() => (generated ? view(page + 1) : navigate(page + 1))}
      >
        <ChevronRight size={17} />
      </Action>
    </>
  );
  const travel = (
    <>
      <Action label="Undo" disabled={!undo} run={() => undo?.()}>
        <Undo2 size={17} />
      </Action>
      <Action label="Redo" disabled={!redo} run={() => redo?.()}>
        <Redo2 size={17} />
      </Action>
    </>
  );
  const layoutButton = (
    <button className="cp-link" onClick={() => open('layout')}>
      <LayoutGrid size={16} />
      Layout
    </button>
  );
  const batchButton = (
    <button className="cp-link" onClick={batch}>
      <ListChecks size={17} />
      Select pages
    </button>
  );
  const library = { pdf, pages, sheets, saved, restore: restoreOriginal };
  const decision = removable ? (
    <label className="desk-remove">
      <input type="checkbox" checked={remove} onChange={(e) => toggle(e.target.checked)} />
      <span>
        Remove original Page {source.page + 1} from output
        <small role="status">
          {count} → {count - Number(removing)} pages ·{' '}
          {removing ? 'Only placed content from this page stays.' : 'The full original stays too.'}
        </small>
      </span>
    </label>
  ) : (
    <small role="status">
      {count} pages · {originalAt < 0 ? 'Original already removed.' : 'Adding to the same page.'}
    </small>
  );
  const fitted = overflow && fitTogether(pages, sheets[overflow.from ?? current], overflow.items);
  const layoutSheets =
    dialog === 'layout' && !check(l)
      ? output(pages, [{ layout: l, items: s.items.map((a) => a.piece) }])
      : [];
  const suggested = item && rescale(item, { ...position, scale: position.scale / 100 });
  const canMove = suggested && fits(s, suggested, active);
  const target = restoreAt(sheets, restore);
  const lone = s.items.length === 1;
  const invite = lone && s.items[0].y + s.items[0].height < s.height * 0.76;
  const contextTitle =
    dialog === 'crop'
      ? 'Crop Page ' + (source.page + 1)
      : dialog === 'more'
        ? 'Page ' + (current + 1)
        : dialog === 'page'
          ? 'Move to page'
          : dialog === 'swap'
            ? 'Swap with'
            : dialog === 'layout'
              ? 'Page layout'
              : dialog === 'move'
                ? 'Move & resize'
                : dialog === 'restore'
                  ? 'Restore original Page ' + (restore + 1) + '?'
                  : 'Add to output Page ' + (current + 1);
  return (
    <section className="cp-desk" aria-label="Combine Pages" ref={root}>
      <div className="desk-bar desk-head">
        {generated ? (
          <button className="cp-link" aria-label="Back to editing" title="Back to editing" onClick={back}>
            <ArrowLeft size={16} />
            <span className="desk-wide">Back to editing</span>
          </button>
        ) : (
          <CloseDocument name={name} close={close} />
        )}
        <strong>Combine Pages</strong>
        <span className="crop-space" />
        {!generated && (
          <>
            <div className="desk-wide">{travel}</div>
            <button
              className="cp-link"
              disabled={busy}
              onClick={() => {
                view(current);
                run(true);
              }}
            >
              <Eye size={16} />
              Preview
            </button>
          </>
        )}
        <button className="btn btn-primary" disabled={busy} onClick={() => run(false)}>
          Save PDF
        </button>
      </div>
      <div className="desk-notices">{notices}</div>
      <div className="desk-body">
        {!generated && !collapsed && (
          <aside className="desk-rail">
            <div className="desk-bar">
              <strong>Sources</strong>
              <span className="crop-space" />
              <Action label="Hide sources" run={() => collapse(true)}>
                <PanelLeftClose size={16} />
              </Action>
            </div>
            <Library {...library} start={focused?.page ?? 0} selected={focused} pick={(p) => choose(p)} />
            {batchButton}
          </aside>
        )}
        <div className="desk-document">
          {generated ? (
            <ResultPreview bytes={generated} pages={pages} sheets={sheets} index={page}>
              {navigation}
            </ResultPreview>
          ) : (
            <>
              <div className="desk-bar desk-tools">
                {collapsed && (
                  <div className="desk-wide">
                    <Action label="Show sources" run={() => collapse(false)}>
                      <PanelLeft size={16} />
                    </Action>
                  </div>
                )}
                {(item || lone) && (
                  <button className="cp-link" onClick={() => edit(item ? active : 0)}>
                    <Crop size={16} />
                    {focused && !same(focused.margins, full) ? 'Re-crop' : 'Crop'}
                  </button>
                )}
                <button className="cp-link" onClick={suggest}>
                  <Plus size={17} />
                  Add content
                </button>
                {item && (
                  <>
                    {!lone && (
                      <button
                        className="cp-link"
                        onClick={() => (s.items.length === 2 ? exchange(1 - active) : open('swap'))}
                      >
                        <ArrowUpDown size={16} />
                        Swap
                      </button>
                    )}
                    <button
                      className="cp-link desk-delete"
                      aria-label="Remove region"
                      title="Remove region"
                      onClick={() =>
                        replace(
                          fixedSheet(
                            s,
                            s.items.filter((_, i) => i !== active),
                          ),
                          -1,
                        )
                      }
                    >
                      <Trash2 size={16} />
                      <span className="desk-wide">Remove region</span>
                    </button>
                  </>
                )}
                <span className="crop-space" />
                <div className="desk-wide">{layoutButton}</div>
                <Action label="More actions" run={() => open('more')}>
                  <Ellipsis size={18} />
                </Action>
              </div>
              <Stage
                onPreparationChange={onPreparationChange}
                key={s.uid}
                sheet={s}
                pdf={pdf}
                pages={pages}
                edit={
                  oversized
                    ? undefined
                    : {
                        active,
                        select,
                        change: move,
                        drop: (id, pt) => {
                          const piece = saved.find((c) => c.id === id);
                          if (piece) put(piece, saved, undefined, undefined, pt);
                        },
                        invite:
                          invite || !s.items.length ? (
                            <button
                              className="desk-invite"
                              style={{
                                top:
                                  (lone ? 50 + (50 * (s.items[0].y + s.items[0].height)) / s.height : 50) +
                                  '%',
                              }}
                              onClick={suggest}
                            >
                              <Plus size={16} />
                              {lone ? 'Crop & add another page' : 'Add content to this page'}
                            </button>
                          ) : null,
                      }
                }
              >
                {navigation}
                <button className="cp-link" aria-label="Blank page" title="Blank page" onClick={blank}>
                  <FilePlus2 size={17} />
                  <span className="desk-wide">Blank page</span>
                </button>
              </Stage>
              {oversized ? (
                <div role="alert">
                  This page exceeds the sheet limit. Choose smaller paper under Layout or keep it unchanged.
                </div>
              ) : (
                item && (
                  <div className="desk-bar desk-selection">
                    <span>{item.piece.label}</span>
                    <span className="crop-space" />
                    <span>{item.scale === 1 ? 'Original size' : percent(item.scale)}</span>
                    <button
                      className="cp-link"
                      onClick={() => {
                        adjust({ x: item.x, y: item.y, scale: item.scale * 100 });
                        open('move');
                      }}
                    >
                      Move & resize
                    </button>
                  </div>
                )
              )}
              <div className="desk-bar desk-phone">
                <button className="cp-link" onClick={() => choose(original(focused?.page ?? 0))}>
                  <PanelLeft size={16} />
                  Sources
                </button>
                <span className="crop-space" />
                {travel}
                <span className="crop-space" />
                {layoutButton}
              </div>
            </>
          )}
        </div>
      </div>
      <ModalDialog
        isOpen={!!dialog}
        onClose={dismiss}
        title={contextTitle}
        className={'desk-modal desk-' + dialog}
        maxWidth={dialog === 'crop' ? '920px' : dialog === 'add' ? '570px' : '440px'}
      >
        {dialog === 'add' && (
          <>
            <Library {...library} selected={source} start={source.page} pick={pick} />
            {originalAt >= 0 && originalAt !== current && (
              <button
                className="cp-link desk-go"
                onClick={() => {
                  dismiss();
                  navigate(originalAt);
                }}
              >
                Go to original Page {source.page + 1}
              </button>
            )}
            <div className="desk-bar">
              {batchButton}
              <span className="crop-space" />
              <button className="cp-link" onClick={() => open('insert')}>
                {same(source.margins, full) ? 'Use whole page' : 'Use saved crop'}
              </button>
              <button className="btn btn-primary" onClick={() => open('crop')}>
                Crop & add
              </button>
            </div>
          </>
        )}
        {dialog === 'insert' && (
          <>
            <div className="crop-group">
              <strong>{source.label}</strong>
              {decision}
              <button
                className="btn btn-primary"
                onClick={() => put(source, saved, undefined, removing ? originalAt : undefined)}
              >
                Add content
              </button>
            </div>
          </>
        )}
        {dialog === 'crop' && (
          <div className="desk-cut">
            <RegionEditor
              piece={source}
              pages={pages}
              pdf={pdf}
              editing={!adding}
              cancel={dismiss}
              primary={adding ? 'Add crop' : 'Apply crop'}
              decision={
                adding ? (
                  decision
                ) : (
                  <small>Only the selected area will appear here. The original stays in Sources.</small>
                )
              }
              save={saveCrop}
            />
          </div>
        )}
        {dialog === 'restore' && (
          <div className="crop-group">
            <p>
              The whole page will be inserted at position {target + 1}. Your placed regions stay where they
              are.
            </p>
            <button
              className="btn btn-primary"
              onClick={() =>
                apply(restorePage(groups, sheets, restore), current + Number(target <= current), active)
              }
            >
              Restore original · {count + 1} pages
            </button>
          </div>
        )}
        {dialog === 'move' && item && (
          <div className="crop-settings crop-group">
            <small>Distances from the top left in points. The proportions stay locked.</small>
            {(['x', 'y', 'scale'] as const).map((key, i) => (
              <label key={key}>
                {['Left (pt)', 'Top (pt)', 'Scale (%)'][i]}
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={Number.isFinite(position[key]) ? position[key] : ''}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => adjust({ ...position, [key]: e.target.valueAsNumber })}
                />
              </label>
            ))}
            {!canMove && <span role="alert">Keep the region on the paper and clear of other content.</span>}
            <button className="btn btn-primary" disabled={!canMove} onClick={() => move(active, suggested)}>
              Apply position
            </button>
          </div>
        )}
        {dialog === 'more' && (
          <div className="desk-menu">
            {item && (
              <>
                <button
                  className="cp-link"
                  onClick={() => put({ ...item.piece, instance: undefined, originalLeaf: false })}
                >
                  <Copy size={16} />
                  Duplicate region
                </button>
                <button
                  className="cp-link"
                  onClick={() =>
                    put(
                      {
                        ...item.piece,
                        rotation: (((item.piece.rotation ?? 0) + 90) % 360) as Piece['rotation'],
                      },
                      saved,
                      active,
                    )
                  }
                >
                  <RotateCw size={16} />
                  Rotate 90°
                </button>
                {count > 1 && (
                  <button className="cp-link" onClick={() => open('page')}>
                    {dedicated && <FileInput size={16} />}
                    Move to page
                  </button>
                )}
              </>
            )}
            {batchButton}
            <button className="cp-link" onClick={settings}>
              {dedicated && <Settings2 size={16} />}
              Page settings
            </button>
            <div className="desk-file">Source PDF · <bdi>{name}</bdi></div>
            <OutputFilenameInput
              label="Output file name"
              value={outputBaseName ?? ''}
              onChange={onOutputBaseNameChange ?? (() => {})}
              placeholder={defaultBaseName ?? 'combined-document'}
              extension=".pdf"
            />
          </div>
        )}
        {dialog === 'page' && (
          <div className="desk-menu">
            {sheets.map(
              (a, i) =>
                i !== current && (
                  <button key={a.uid} className="cp-link" onClick={() => transfer(i)}>
                    Page {i + 1} · {a.items.length ? sizeLabel(a) : 'Blank'}
                  </button>
                ),
            )}
          </div>
        )}
        {dialog === 'swap' && (
          <div className="desk-menu">
            {s.items.map(
              (a, i) =>
                i !== active && (
                  <button key={a.piece.instance} className="cp-link" onClick={() => exchange(i)}>
                    {i + 1}. {a.piece.label}
                  </button>
                ),
            )}
          </div>
        )}
        {dialog === 'layout' && (
          <div className="crop-settings cp-options crop-group">
            {!!layoutSheets.length && (
              <div className="desk-sample">
                <PaperCanvas pdf={pdf} pages={pages} sheet={layoutSheets[0]} thumb />
                <small>
                  {sizeLabel(l)} · {layoutSheets.length} {layoutSheets.length === 1 ? 'sheet' : 'sheets'}
                  <br />
                  {[...new Set(layoutSheets.flatMap((a) => a.items.map((b) => percent(b.scale))))].join(', ')}
                </small>
              </div>
            )}
            <LayoutControls
              layout={s.layout ?? layoutFor(s)}
              source={sourceGeometry}
              draft={layout}
              setDraft={change}
              apply={change}
              defer
            />
            {s.fixed && (
              <small>Auto arrange replaces the manual positions on this sheet. You can undo it.</small>
            )}
            <button
              className="btn btn-primary"
              disabled={!!check(l)}
              onClick={() => replace({ layout: l, items: s.items.map((a) => a.piece) }, -1)}
            >
              Auto arrange
            </button>
            <button className="cp-link" onClick={dismiss}>
              Cancel
            </button>
          </div>
        )}
      </ModalDialog>
      <ModalDialog isOpen={!!overflow} title="This region doesn’t fit" onClose={() => problem(undefined)}>
        {overflow && (
          <div className="crop-group">
            <p>Keep the current positions or fit everything together. No changes have been applied.</p>
            {fitted && (
              <button
                className="btn btn-primary"
                onClick={() => {
                  if (overflow.from !== undefined) sendTo(overflow.from, fitted);
                  else
                    replace(
                      fitted,
                      overflow.replacement ?? s.items.length,
                      overflow.library,
                      overflow.remove,
                    );
                }}
              >
                Fit together · {percent(fitted.layout.percent / 100)}
              </button>
            )}
            {overflow.replacement === undefined &&
              overflow.from === undefined &&
              Math.max(pages[overflow.piece.page].width, pages[overflow.piece.page].height) <= 14400 && (
                <button
                  className="btn btn-secondary"
                  onClick={() => {
                    const parts = splitAt(groups, sheets, current);
                    const list = parts.groups.slice();
                    const sourcePaper = pages[overflow.piece.page];
                    const paper =
                      overflow.piece.rotation && overflow.piece.rotation % 180
                        ? { width: sourcePaper.height, height: sourcePaper.width }
                        : sourcePaper;
                    list.splice(parts.index + 1, 0, { items: [overflow.piece], layout: layoutFor(paper) });
                    const target =
                      overflow.remove === undefined ? undefined : groups[sheets[overflow.remove].group];
                    apply(
                      list.filter((g) => g !== target),
                      current + 1 - Number(overflow.remove !== undefined && overflow.remove < current),
                      0,
                      overflow.library,
                    );
                  }}
                >
                  Add on a new page · {count + 1 - Number(overflow.remove !== undefined)} pages
                </button>
              )}
            <button
              className="cp-link"
              onClick={() => {
                problem(undefined);
                if (dialog === 'insert') open('crop');
              }}
            >
              {dialog === 'crop' || dialog === 'insert' ? 'Adjust crop' : 'Cancel'}
            </button>
          </div>
        )}
      </ModalDialog>
    </section>
  );
}
