import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Crop, Redo2, Undo2, RotateCcw, Info } from 'lucide-react';
import NoticeBanner from '../../components/NoticeBanner';
import OutputFilenameInput from '../../components/OutputFilenameInput';
import SegmentedControl from '../../components/SegmentedControl';
import { loadEditablePdf } from '../../core/editablePdf';
import { pageGeometry, type PageGeometry } from '../../core/pageGeometry';
import { pdfProcessingService } from '../../core/worker/service';
import { loadPdf, destroyPdf, type PdfDocument } from '../../viewer/renderPage';
import type { ToolComponentProps } from '../types';
import { useEditablePdfs } from './useEditablePdfs';
import { parseImagePageSelection } from './pdfToImages/pageSelection';
import { Action, CropPreview } from './crop/CropPreview';
import {
  apply,
  cropPlan,
  edges,
  full,
  points,
  presets,
  rect,
  same,
  valid,
  type Edge,
  type Margins,
  type Settings,
  type Unit,
} from './crop/model';
import './crop/crop.css';

type DocumentState = { pdf: PdfDocument; pages: PageGeometry[] };
type Scope = 'current' | 'selected' | 'all';

export default function CropTool(props: ToolComponentProps) {
  const { ready, controls, files } = useEditablePdfs(props.stagedFiles);
  const file = files[0];
  return ready ? (
    <OpenCrop key={file.id} fileId={file.id} bytes={file.bytes} controls={controls} {...props} />
  ) : (
    <div className="card opts">{controls}</div>
  );
}

function OpenCrop({
  fileId,
  bytes,
  controls,
  ...props
}: ToolComponentProps & { fileId: string; bytes: Uint8Array; controls: ReactNode }) {
  const [source, setSource] = useState<DocumentState>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let pdf: PdfDocument | undefined;
    let stop: (() => void) | undefined;
    async function open() {
      const pages = (await loadEditablePdf(bytes)).getPages().map(pageGeometry);
      if (!active) return;
      pdf = await loadPdf(bytes, {
        stopAtErrors: true,
        onLoadingTask: (task) => {
          stop = () => void task.destroy().catch(() => undefined);
        },
      });
      if (!active) {
        await destroyPdf(pdf);
        return;
      }
      if (pdf.numPages !== pages.length) {
        await destroyPdf(pdf);
        pdf = undefined;
        stop = undefined;
        throw new Error('The page counts disagree. Choose a repaired PDF.');
      }
      setSource({ pages, pdf });
    }
    void open().catch((err: unknown) => {
      if (active)
        setError(err instanceof Error ? err.message : 'Cannot open this PDF. Try a different copy.');
    });
    return () => {
      active = false;
      if (pdf) void destroyPdf(pdf).catch(() => undefined);
      else stop?.();
    };
  }, [bytes, attempt]);
  if (error)
    return (
      <div className="card opts">
        <NoticeBanner variant="danger" role="alert">
          {error}
        </NoticeBanner>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            setSource(undefined);
            setError('');
            setAttempt((n) => n + 1);
          }}
        >
          Retry preview
        </button>
      </div>
    );
  if (!source)
    return (
      <div className="card opts" role="status">
        Preparing page preview…
      </div>
    );
  return <Workspace {...props} {...source} controls={controls} fileId={fileId} bytes={bytes} />;
}

function PageNumber({ page, count, go }: { page: number; count: number; go: (page: number) => void }) {
  const [value, setValue] = useState(String(page + 1));
  function submit() {
    const n = Number(value);
    if (Number.isInteger(n) && n > 0 && n <= count) go(n - 1);
    setValue(String(page + 1));
  }
  return (
    <label>
      Page{' '}
      <input
        type="number"
        aria-label="Page number"
        value={value}
        min={1}
        max={count}
        onChange={(e) => setValue(e.target.value)}
        onBlur={submit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') setValue(String(page + 1));
        }}
      />{' '}
      of {count}
    </label>
  );
}

const initial: Settings = { crops: new Map(), keepPaper: false };
type CropSession = {
  fileId: string;
  page: number;
  settings: Settings;
  unit: Unit;
};
function Workspace({
  pages,
  pdf,
  bytes,
  fileId,
  controls,
  isProcessing,
  onExecute,
  extraState,
  onExtraStateChange,
  outputBaseName,
  onOutputBaseNameChange,
  defaultBaseName,
}: ToolComponentProps & DocumentState & { bytes: Uint8Array; fileId: string; controls: ReactNode }) {
  // The result card unmounts this workspace. Restore only geometry on
  // Change settings, never a password, plaintext buffer or preview document.
  const previous = extraState?.crop as CropSession | undefined;
  const saved = previous?.fileId === fileId ? previous : undefined;
  const [page, setPage] = useState(saved?.page ?? 0);
  const [scope, setScope] = useState<Scope>('current');
  const [range, setRange] = useState('');
  const [unit, setUnit] = useState<Unit>(saved?.unit ?? 'mm');
  const [history, setHistory] = useState({ items: [saved?.settings ?? initial], index: 0 });
  const [draft, setDraft] = useState<Margins | null>(null);
  const [field, setField] = useState<{ edge: Edge; text: string } | null>(null);
  const [renderError, setRenderError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const settings = history.items[history.index];
  const { crops, keepPaper } = settings;
  const g = pages[page];
  const current = crops.get(page) ?? full;
  const selection = useMemo(() => {
    if (scope === 'current') return { indices: [page] };
    if (scope === 'selected' && !range.trim())
      return { indices: [], error: 'Enter the page numbers to edit.' };
    const result = parseImagePageSelection(scope === 'all' ? 'all' : range, pages.length);
    return { indices: result.pages.map((p) => p - 1), error: result.error };
  }, [page, scope, range, pages.length]);
  const inScope = selection.indices.includes(page);
  const editable = inScope && !selection.error && !renderError && !isProcessing;

  function commit(next: Settings) {
    if (next === settings) return;
    const items = [...history.items.slice(Math.max(0, history.index - 49), history.index + 1), next];
    setHistory({ items, index: items.length - 1 });
    setField(null);
  }
  function change(m: Margins) {
    if (editable) commit(apply(settings, selection.indices, m));
  }
  function go(i: number) {
    if (i < 0 || i >= pages.length || i === page) return;
    setDraft(null);
    setField(null);
    setRenderError('');
    setPage(i);
    if (scope === 'selected' && !selection.indices.includes(i)) setScope('current');
  }
  function travel(by: number) {
    const index = history.index + by;
    if (!history.items[index]) return;
    setHistory({ ...history, index });
    setDraft(null);
    setField(null);
  }
  function extent(edge: Edge) {
    return edge === 'left' || edge === 'right' ? g.width : g.height;
  }
  function value(n: number) {
    return Number((n / points[unit]).toFixed(unit === 'in' ? 4 : 2));
  }
  const typed = field
    ? { ...current, [field.edge]: (Number(field.text) * points[unit]) / extent(field.edge) }
    : null;
  const invalid = !!field && (!field.text.trim() || !typed || !valid(typed));
  const margins = draft ?? (!invalid && typed ? typed : current);
  const dimensions = keepPaper ? g : rect(g, margins);
  const effective = typed && !invalid && editable ? apply(settings, selection.indices, typed) : settings;
  const count = effective.crops.size;
  const canExport = count > 0 && editable && !invalid && !draft;
  function exportPdf() {
    if (!canExport) return;
    onExtraStateChange?.('crop', { fileId, page, settings: effective, unit } satisfies CropSession);
    void onExecute(async (signal) => {
      try {
        const plan = cropPlan(fileId, pages, effective);
        return await pdfProcessingService.execute(
          'compose',
          { sourceId: fileId, buffer: bytes, plan },
          { signal },
        );
      } catch (err) {
        if (signal.aborted || !(err instanceof Error) || ['TimeoutError', 'AbortError'].includes(err.name))
          throw err;
        let advice = 'Reset the affected page or choose another PDF.';
        if (/signature|certified|permission|encrypted/i.test(err.message))
          advice = 'Use an unsigned, unrestricted copy.';
        else if (/XFA|editable or private/i.test(err.message))
          advice = 'Use a plain PDF copy without editable form or app data.';
        else if (keepPaper) advice = 'Try Fit to crop or reset the affected page.';
        else if (/annotation|link|destination|print box/i.test(err.message))
          advice = 'Expand the crop to include the referenced area or reset the page.';
        throw new Error(err.message + ' ' + advice, { cause: err });
      }
    });
  }
  const mixed = selection.indices.some((i) => !same(crops.get(i) ?? full, current));
  const editCount = selection.indices.length;
  return (
    <>
      <section className="card tp-work crop-work" aria-label="Crop workspace">
        <div className="crop-row crop-nav">
          <Action label="Previous page" disabled={page === 0} run={() => go(page - 1)}>
            <ChevronLeft size={19} />
          </Action>
          <PageNumber key={page} page={page} count={pages.length} go={go} />
          <Action label="Next page" disabled={page === pages.length - 1} run={() => go(page + 1)}>
            <ChevronRight size={19} />
          </Action>
          <span className="crop-space" />
          <Action label="Undo" disabled={!history.index} run={() => travel(-1)}>
            <Undo2 size={18} />
          </Action>
          <Action label="Redo" disabled={history.index === history.items.length - 1} run={() => travel(1)}>
            <Redo2 size={18} />
          </Action>
        </div>
        {renderError ? (
          <NoticeBanner variant="danger" role="alert">
            {renderError}{' '}
            <button
              className="btn btn-secondary"
              onClick={() => {
                setAttempt((n) => n + 1);
                setRenderError('');
              }}
            >
              Retry preview
            </button>
          </NoticeBanner>
        ) : (
          <CropPreview
            key={page + '-' + attempt}
            page={page}
            pdf={pdf}
            geometry={g}
            margins={margins}
            change={change}
            keepPaper={keepPaper}
            disabled={!editable}
            setDraft={setDraft}
            onError={setRenderError}
          />
        )}
        <div className="crop-row crop-summary">
          <span>
            {effective.crops.has(page) ? 'Cropped' : 'Original'} · {value(dimensions.width)} ×{' '}
            {value(dimensions.height)} {unit}
          </span>
          {scope !== 'current' && !selection.error && (
            <strong>
              Editing {scope === 'all' ? 'all' : editCount} {editCount === 1 ? 'page' : 'pages'}
            </strong>
          )}
          <span role="status">
            {count} of {pages.length} cropped
          </span>
        </div>
      </section>

      <section className="card opts crop-settings" aria-label="Crop settings">
        {controls}
        {pages.length > 1 && (
          <div className="crop-group">
            <strong>Edit pages</strong>
            <SegmentedControl<Scope>
              ariaLabel="Edit pages"
              value={scope}
              options={[
                { label: 'Current', value: 'current' },
                { label: 'Selected', value: 'selected' },
                { label: 'All', value: 'all' },
              ]}
              onChange={(s) => {
                setScope(s);
                setField(null);
                if (s === 'selected') setRange(String(page + 1));
              }}
            />
            {scope === 'selected' && (
              <input
                aria-label="Selected pages"
                aria-invalid={!!selection.error}
                placeholder="e.g. 2, 4-6"
                value={range}
                maxLength={500}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  const text = e.target.value;
                  setRange(text);
                  if (!text.trim()) return;
                  const { pages: chosen } = parseImagePageSelection(text, pages.length);
                  if (chosen.length && !chosen.includes(page + 1)) {
                    setPage(chosen[0] - 1);
                    setField(null);
                    setDraft(null);
                    setRenderError('');
                  }
                }}
              />
            )}
            {selection.error ? (
              <span role="alert">{selection.error}</span>
            ) : (
              scope !== 'current' && (
                <>
                  <small>
                    Edits apply to {editCount} {editCount === 1 ? 'page' : 'pages'} in the same proportions.
                  </small>
                  {mixed && crops.has(page) && (
                    <button className="btn btn-secondary" onClick={() => change(current)}>
                      Apply page {page + 1} crop to {editCount} pages
                    </button>
                  )}
                </>
              )
            )}
          </div>
        )}
        <div className="crop-group">
          <strong>Keep half</strong>
          <div className="crop-presets">
            {edges.map((edge) => (
              <button
                key={edge}
                type="button"
                disabled={!editable}
                aria-pressed={same(current, presets[edge])}
                onClick={() => change(presets[edge])}
              >
                <i aria-hidden="true" className={'half-' + edge} />
                {edge[0].toUpperCase() + edge.slice(1)}
              </button>
            ))}
          </div>
        </div>
        <div className="crop-group">
          <div className="crop-row">
            <strong>Margins</strong>
            <span className="crop-space" />
            <select
              aria-label="Margin units"
              value={unit}
              onChange={(e) => {
                setField(null);
                setUnit(e.target.value as Unit);
              }}
            >
              <option value="mm">mm</option>
              <option value="in">in</option>
              <option value="pt">pt</option>
            </select>
          </div>
          <div className="crop-fields">
            {edges.map((edge) => (
              <label key={edge}>
                {edge[0].toUpperCase() + edge.slice(1)}
                <input
                  type="number"
                  aria-label={edge + ' margin'}
                  min={0}
                  step="any"
                  inputMode="decimal"
                  disabled={!editable}
                  value={field?.edge === edge ? field.text : value(margins[edge] * extent(edge))}
                  aria-invalid={field?.edge === edge && invalid}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setField({ edge, text: e.target.value })}
                  onBlur={() => {
                    if (typed && !invalid) {
                      change(typed);
                      setField(null);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') setField(null);
                  }}
                />
              </label>
            ))}
          </div>
          {invalid && (
            <span role="alert">Use non-negative margins and leave some page width and height.</span>
          )}
          <div className="crop-row crop-resets">
            <button
              disabled={!crops.has(page) && !field}
              onClick={() => {
                setField(null);
                commit(apply(settings, [page], full));
              }}
            >
              <RotateCcw size={14} />
              Reset page
            </button>
            <button
              disabled={!count && !field}
              onClick={() => {
                setField(null);
                commit({ ...settings, crops: new Map() });
              }}
            >
              Reset all
            </button>
          </div>
        </div>
        <div className="crop-group">
          <strong>Output paper</strong>
          <SegmentedControl
            ariaLabel="Output paper"
            value={keepPaper ? 'keep' : 'fit'}
            options={[
              { label: 'Fit to crop', value: 'fit' },
              { label: 'Keep size', value: 'keep' },
            ]}
            onChange={(v) => commit({ ...settings, keepPaper: v === 'keep' })}
          />
          <small>
            {keepPaper
              ? 'Keep the original page size with blank margins.'
              : 'Resize each cropped page to the selection.'}
          </small>
        </div>
        <OutputFilenameInput
          value={outputBaseName ?? ''}
          onChange={onOutputBaseNameChange ?? (() => {})}
          placeholder={defaultBaseName ?? 'cropped-document'}
          extension=".pdf"
        />
        <div className="crop-note">
          <Info size={16} />
          <span>
            Visual crop only. Hidden content may be recoverable. Use secure redaction for sensitive
            information.
          </span>
        </div>
        <button type="button" className="cta" disabled={!canExport} onClick={exportPdf}>
          <Crop size={17} />
          Crop PDF
        </button>
      </section>
    </>
  );
}
