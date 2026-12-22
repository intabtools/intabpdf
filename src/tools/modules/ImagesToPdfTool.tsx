// Tool module for converting image files (JPEG, PNG, WebP) to a single PDF document.
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { FileImage, Info, RectangleHorizontal, RectangleVertical, Sparkles } from 'lucide-react';
import { PAPER_SIZES, imagePages, type ImageOrder, type ImagesPerPage } from '../../core/image-layout';
import LayoutPreview from './imagesToPdf/LayoutPreview';
import OutputFilenameInput from '../../components/OutputFilenameInput';
import SegmentedControl from '../../components/SegmentedControl';
import ToolSettingsDisclosure from '../../components/ToolSettingsDisclosure';
import type { ToolComponentProps } from '../types';
import type {
  ImageFit,
  MarginPreset,
  PageBackground,
  PageOrientation,
  PageSize,
} from '../../core/images-to-pdf';
import { pdfProcessingService } from '../../core/worker/service';
import type { DocumentFilter, NormalizedRect, ProcessImageOptions } from './imagesToPdf/imageFilters';

export default function ImagesToPdfTool({
  tool,
  stagedFiles,
  optionsState,
  onOptionsChange,
  onExecute,
  isProcessing,
  extraState,
  outputBaseName,
  onOutputBaseNameChange,
  defaultBaseName,
  outputExtension,
}: ToolComponentProps): ReactNode {
  const [pageSize, setPageSize] = useState<PageSize>('a4');
  const [orientation, setOrientation] = useState<PageOrientation>('portrait');
  const [imageFit, setImageFit] = useState<ImageFit>('contain');
  const [backgroundColor, setBackgroundColor] = useState<PageBackground>('white');
  const [margin, setMargin] = useState<MarginPreset>('none');
  const [filter, setFilter] = useState<DocumentFilter>('none');
  const [addPageNumbers, setAddPageNumbers] = useState(false);

  const imageEdits = useMemo(() => {
    return (
      (extraState?.imageEdits as Record<
        string,
        { rotation?: number; crop?: NormalizedRect }
      >) || {}
    );
  }, [extraState]);

  const toggleOption = (id: string) => {
    onOptionsChange({
      ...optionsState,
      [id]: !optionsState[id],
    });
  };

  const fileCount = stagedFiles.length;

  const [count, setCount] = useState<ImagesPerPage>(1);
  const [order, setOrder] = useState<ImageOrder>('horizontal');
  const [spacing, setSpacing] = useState(9);
  const [pageOverrides, setPageOverrides] = useState<Record<number, ImagesPerPage>>({});
  const [auto, setAuto] = useState<'portrait' | 'landscape'>('portrait');
  const multi = pageSize !== 'fit' && fileCount > 1 && count !== 1;
  const layout = multi ? { imagesPerPage: count, order, spacing, pageOverrides } : {};
  const pages = imagePages(fileCount, layout);
  const background = imageFit === 'cover' ? 'white' : backgroundColor;

  // Match the worker's majority vote using actual dimensions after edits.
  useEffect(() => {
    if (pageSize === 'fit' || orientation !== 'auto') return;
    let cancelled = false;
    async function measure() {
      const { resolveDocumentAutoOrientation } = await import('./imagesToPdf/imageFilters');
      const sizes = [];
      for (const file of stagedFiles) {
        if (cancelled) return;
        const url = URL.createObjectURL(new Blob([file.bytes as BlobPart]));
        try {
          const img = new Image();
          img.src = url;
          await img.decode();
          sizes.push({ width: img.naturalWidth, height: img.naturalHeight, ...imageEdits[file.id] });
        } catch {
          // Execution reports unreadable files by name.
          return;
        } finally {
          URL.revokeObjectURL(url);
        }
      }
      if (!cancelled) setAuto(resolveDocumentAutoOrientation(sizes));
    }
    void measure();
    return () => { cancelled = true; };
  }, [pageSize, orientation, stagedFiles, imageEdits]);

  const handleRun = async () => {
    if (stagedFiles.length === 0 || isProcessing) return;

    await onExecute(async (signal) => {
      const shouldShrink = optionsState['shrink'] ?? false;

      // Dynamic import of image processing helpers on demand
      const hasWebp = stagedFiles.some((f) => {
        const b = f.bytes;
        return (
          b.length >= 12 &&
          b[0] === 0x52 &&
          b[1] === 0x49 &&
          b[2] === 0x46 &&
          b[3] === 0x46 &&
          b[8] === 0x57 &&
          b[9] === 0x45 &&
          b[10] === 0x42 &&
          b[11] === 0x50
        );
      });

      let convertWebpToPng: ((b: Uint8Array) => Promise<Uint8Array>) | null = null;
      if (hasWebp) {
        const webpMod = await import('./imagesToPdf/webpConverter');
        convertWebpToPng = webpMod.convertWebpToPng;
      }

      const hasEditsOrFilter =
        filter !== 'none' ||
        shouldShrink ||
        Object.keys(imageEdits).some((id) => {
          const e = imageEdits[id];
          return (e?.rotation && e.rotation !== 0) || Boolean(e?.crop);
        });

      let processImageWithEdits:
        | ((
            bytes: Uint8Array,
            name: string,
            opts?: ProcessImageOptions
          ) => Promise<Uint8Array>)
        | null = null;

      if (hasEditsOrFilter) {
        const filtersMod = await import('./imagesToPdf/imageFilters');
        processImageWithEdits = filtersMod.processImageWithEdits;
      }

      const processedImages = await Promise.all(
        stagedFiles.map(async (f) => {
          if (signal?.aborted) {
            throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
          }
          const imageFailure = (cause: unknown): never => {
            signal.throwIfAborted();
            const reason = cause instanceof Error ? cause.message : 'Could not process image.';
            throw new Error(`${f.name} — ${reason}`, { cause });
          };
          let bytes = f.bytes;

          // Convert WebP to PNG if needed (pdf-lib only embeds PNG/JPEG)
          if (
            convertWebpToPng &&
            bytes.length >= 12 &&
            bytes[0] === 0x52 &&
            bytes[1] === 0x49 &&
            bytes[2] === 0x46 &&
            bytes[3] === 0x46 &&
            bytes[8] === 0x57 &&
            bytes[9] === 0x45 &&
            bytes[10] === 0x42 &&
            bytes[11] === 0x50
          ) {
            bytes = await convertWebpToPng(bytes).catch(imageFailure);
          }

          const edit = imageEdits[f.id];
          const fileRotation = edit?.rotation || 0;
          const fileCrop = edit?.crop;

          // Single-pass canvas processing if crop, filter, or shrink are active
          if (processImageWithEdits && (fileCrop || filter !== 'none' || shouldShrink)) {
            bytes = await processImageWithEdits(bytes, f.name, {
              rotation: fileRotation,
              crop: fileCrop,
              filter,
              shrink: shouldShrink,
              maxDimension: 1920,
              quality: 0.92,
            }).catch(imageFailure);
            return {
              name: f.name,
              bytes,
              rotation: 0, // Rotation already applied in canvas single-pass
            };
          }

          // If only rotated (no crop/filter/shrink), pass native rotation directly to pdf-lib
          return {
            name: f.name,
            bytes,
            rotation: fileRotation,
          };
        })
      );

      return await pdfProcessingService.execute(
        'images-to-pdf',
        {
          images: processedImages,
          options: {
            pageSize,
            orientation,
            imageFit,
            backgroundColor: background,
            ...layout,
            margin,
            addPageNumbers,
          },
        },
        { signal }
      );
    });
  };

  return (
    <div className="card opts">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '8px',
        }}
      >
        <b>{tool.name} options</b>
        {fileCount > 0 && (
          <span
            style={{
              fontSize: '12px',
              padding: '2px 8px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--surface-2)',
              color: 'var(--text-muted)',
              border: '1px solid var(--border)',
            }}
          >
            {fileCount} {fileCount === 1 ? 'image' : 'images'} selected
          </span>
        )}
      </div>

      {/* Page Size Selector */}
      <div
        className="sw"
        style={{
          flexDirection: 'column',
          alignItems: 'flex-start',
          gap: '8px',
        }}
      >
        <span id="images-page-size-label">
          Page size & layout
          <small>Document paper dimensions</small>
        </span>
        <SegmentedControl<PageSize>
          ariaLabelledBy="images-page-size-label"
          size="sm"
          value={pageSize}
          onChange={setPageSize}
          options={[
            { value: 'a4', label: 'A4', ariaLabel: 'A4 paper (Standard)' },
            { value: 'letter', label: 'Letter' },
            { value: 'legal', label: 'Legal' },
            { value: 'fit', label: 'Fit to photo', ariaLabel: 'Fit to photo (Natural)' },
          ]}
        />
      </div>

      {/* Orientation Selector */}
      {pageSize !== 'fit' && (
        <div
          className="sw"
          style={{
            flexDirection: 'column',
            alignItems: 'flex-start',
            gap: '8px',
            marginTop: '6px',
          }}
        >
          <span id="images-orientation-label">
            Orientation
            <small>Uniform orientation for all pages</small>
          </span>
          <SegmentedControl<PageOrientation>
            ariaLabelledBy="images-orientation-label"
            size="sm"
            value={orientation}
            onChange={setOrientation}
            options={[
              { value: 'portrait', label: 'Portrait', icon: <RectangleVertical size={14} /> },
              { value: 'landscape', label: 'Landscape', icon: <RectangleHorizontal size={14} /> },
              { value: 'auto', label: orientation === 'auto' ? `Auto (${auto})` : 'Auto', icon: <Sparkles size={13} /> },
            ]}
          />
        </div>
      )}

      {pageSize !== 'fit' && fileCount > 1 && (
        <div className="images-layout-options">
          <SegmentedControl<ImagesPerPage> label="Images per page" ariaLabel="Images per page" size="sm"
            value={count} onChange={value => { setCount(value); setPageOverrides({}); }}
            options={([1, 2, 4, 6] as const).map(value => ({ value, label: String(value) }))} />
          {multi && <>
            <SegmentedControl<ImageOrder> ariaLabel="Image arrangement" size="sm" value={order} onChange={setOrder}
              options={[{ value: 'horizontal', label: 'Horizontal' }, { value: 'vertical', label: 'Vertical' }]} />
            <SegmentedControl<number> label="Spacing" ariaLabel="Spacing" size="sm" value={spacing} onChange={setSpacing}
              options={[{ value: 0, label: '0 pt' }, { value: 9, label: '9 pt' }, { value: 18, label: '18 pt' }]} />
          </>}
        </div>
      )}

      {/* Image Fitting Selector */}
      <div
        className="sw"
        style={{
          flexDirection: 'column',
          alignItems: 'flex-start',
          gap: '8px',
          marginTop: '6px',
        }}
      >
        <span id="images-fit-label">
          Image fit
          <small>How images scale to the page boundaries</small>
        </span>
        <SegmentedControl<ImageFit>
          ariaLabelledBy="images-fit-label"
          size="sm"
          variant="cards"
          value={imageFit}
          onChange={setImageFit}
          options={[
            {
              value: 'contain',
              label: 'Contain',
              description: 'Full photo',
              ariaLabel: 'Contain (Full photo)',
              icon: (
                <svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="1.6">
                  <rect x="2.5" y="2.5" width="17" height="17" rx="3" strokeOpacity="0.45" />
                  <rect x="5.5" y="6" width="11" height="10" rx="1.5" fill="currentColor" fillOpacity="0.16" />
                </svg>
              ),
            },
            {
              value: 'cover',
              label: 'Cover',
              description: 'Fill page',
              ariaLabel: 'Cover (Fill page)',
              icon: (
                <svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="1.6">
                  <rect x="2.5" y="2.5" width="17" height="17" rx="3" fill="currentColor" fillOpacity="0.18" />
                  <path d="M7 14l2.8-3 2.4 2.4 2-2.2L16.5 14" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ),
            },
          ]}
        />
      </div>

      <ToolSettingsDisclosure
        title="Advanced image and page settings"
        description="Set the background, margins, filters and page numbering."
      >
        {/* Page Background (active in Contain mode) */}
        {imageFit === 'contain' && (
          <div
            className="sw"
            style={{
              flexDirection: 'column',
              alignItems: 'flex-start',
              gap: '8px',
              marginTop: '6px',
            }}
          >
            <span id="images-bg-label">
              Page background
              <small>Color for margins and unused space</small>
            </span>
            <SegmentedControl<PageBackground>
              ariaLabelledBy="images-bg-label"
              size="sm"
              value={backgroundColor}
              onChange={setBackgroundColor}
              options={[
                {
                  value: 'white',
                  label: 'White',
                  icon: <span className="bg-swatch" style={{ background: '#ffffff' }} />,
                },
                {
                  value: 'black',
                  label: 'Black',
                  icon: <span className="bg-swatch" style={{ background: '#141824' }} />,
                },
              ]}
            />
          </div>
        )}

        {/* Margin Presets */}
        <div
          className="sw"
          style={{
            flexDirection: 'column',
            alignItems: 'flex-start',
            gap: '8px',
            marginTop: '6px',
          }}
        >
          <span id="images-margins-label">
            Page margins
            <small>Space around the page edges</small>
          </span>
          <SegmentedControl<MarginPreset>
            ariaLabelledBy="images-margins-label"
            size="sm"
            value={margin}
            onChange={setMargin}
            options={[
              { value: 'none', label: 'None' },
              { value: 'small', label: 'Small' },
              { value: 'standard', label: 'Standard' },
            ]}
          />
        </div>

        {/* Document Filters */}
        <div
          className="sw"
          style={{
            flexDirection: 'column',
            alignItems: 'flex-start',
            gap: '8px',
            marginTop: '6px',
          }}
        >
          <span id="images-filter-label">
            Document filter
            <small>Enhance readability for notes, receipts, and scans</small>
          </span>
          <SegmentedControl<DocumentFilter>
            ariaLabelledBy="images-filter-label"
            size="sm"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'none', label: 'Original color' },
              { value: 'grayscale', label: 'Grayscale' },
              { value: 'clean-bw', label: 'Clean B&W' },
            ]}
          />
        </div>

        {/* Page Numbers Switch */}
        <div className="sw" style={{ marginTop: '8px' }}>
          <span>
            Add page numbers
            <small>Prints centered page numbers (1 / {pages.length || 'N'}) at the bottom</small>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={addPageNumbers}
            aria-label="Add page numbers"
            className={`tg ${addPageNumbers ? 'on' : ''}`}
            onClick={() => setAddPageNumbers((prev) => !prev)}
          />
        </div>

        {/* Tool Definition Options (e.g. shrink large photos, disabled by default) */}
        {tool.options.map((opt) => {
          const checked = optionsState[opt.id] ?? opt.defaultValue;
          return (
            <div key={opt.id} className="sw">
              <span>
                {opt.label}
                <small>{opt.description}</small>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={checked}
                aria-label={opt.label}
                className={`tg ${checked ? 'on' : ''}`}
                onClick={() => toggleOption(opt.id)}
              />
            </div>
          );
        })}
      </ToolSettingsDisclosure>

      {multi && (
        <LayoutPreview key={count} files={stagedFiles} edits={imageEdits} filter={filter} pages={pages}
          layout={{ ...layout, pageSize, margin, imageFit, addPageNumbers, backgroundColor: background,
            orientation: orientation === 'auto' ? auto : orientation }}
          onOverride={(index, value) => setPageOverrides(prev => ({ ...prev, [index]: value }))} />
      )}

      {fileCount > 0 && (
        <div
          style={{
            display: 'flex',
            gap: '8px',
            alignItems: 'center',
            padding: '8px 12px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--surface-2)',
            color: 'var(--text-muted)',
            fontSize: '12px',
            marginTop: '8px',
          }}
        >
          <Info size={14} style={{ flexShrink: 0 }} />
          <span>
            {pageSize !== 'fit'
              ? `Creating ${pages.length} uniform ${PAPER_SIZES[pageSize].name} ${
                  orientation === 'auto'
                    ? `${auto} (auto-detected)`
                    : orientation
                } ${pages.length === 1 ? 'page' : 'pages'}.`
              : `Creating ${fileCount} ${
                  fileCount === 1 ? 'page' : 'pages'
                } sized proportionally to each photo's natural shape.`}
          </span>
        </div>
      )}

      <div className="opts-filename">
        <OutputFilenameInput
          value={outputBaseName ?? ''}
          onChange={onOutputBaseNameChange ?? (() => {})}
          placeholder={defaultBaseName ?? 'images-to-pdf'}
          extension={outputExtension ?? '.pdf'}
        />
      </div>

      <button
        type="button"
        className="cta"
        onClick={handleRun}
        disabled={isProcessing || fileCount === 0}
      >
        <FileImage size={16} />
        <span>
          {isProcessing
            ? 'Creating PDF...'
            : `Create PDF from ${fileCount} ${fileCount === 1 ? 'photo' : 'photos'}`}
        </span>
      </button>
    </div>
  );
}
