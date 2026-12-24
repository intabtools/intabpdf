import { useState, type ReactNode } from 'react';
import { FileDown } from 'lucide-react';
import SegmentedControl from '../../../components/SegmentedControl';
import SelectField from '../../../components/SelectField';
import type { ImageOnlyOptions } from './imageOnly';
import NoticeBanner from '../../../components/NoticeBanner';
import type { ToolComponentProps } from '../../types';
import { executeBatchCompression } from './batchCompress';
import { imageTargetBytes, type ImageUnit } from './imageTargetSize';
import TargetSizeSection from './TargetSizeSection';

type Method = 'target' | 'manual';
type ManualDpi = 72 | 100 | 150 | 200 | 300;
const DPI_OPTIONS: { value: ManualDpi; label: string }[] = [
  { value: 72, label: '72' },
  { value: 100, label: '100' },
  { value: 150, label: '150' },
  { value: 200, label: '200' },
  { value: 300, label: '300' },
];

type Settings = {
  method: Method;
  value: string;
  unit: ImageUnit;
  color: NonNullable<ImageOnlyOptions['color']>;
  extreme: boolean;
  dpi: ManualDpi;
  quality: number;
};

type Props = Pick<
  ToolComponentProps,
  'stagedFiles' | 'isProcessing' | 'extraState' | 'onExecute' | 'onExtraStateChange'
> & { children: ReactNode };

export default function ImageOnlySettings({
  stagedFiles,
  isProcessing,
  extraState,
  onExecute,
  onExtraStateChange,
  children,
}: Props) {
  const [settings, setSettings] = useState<Settings>(
    () =>
      (extraState?.imageSettings as Settings | undefined) ?? {
        method: 'target',
        value: '500',
        unit: 'KB',
        color: 'color',
        extreme: false,
        dpi: 150,
        quality: 80,
      }
  );
  const [accepted, setAccepted] = useState(false);
  const { method, value, unit, color, extreme, dpi, quality } = settings;
  const isManual = method === 'manual';
  const targetBytes = imageTargetBytes(value, unit);
  const canRun = accepted && !isProcessing && (isManual || Boolean(targetBytes));
  const change = (patch: Partial<Settings>) => {
    setSettings({ ...settings, ...patch });
    setAccepted(false);
  };

  function run() {
    if (!canRun) return;
    void onExecute(async (signal, updateMessage, updateProgress) => {
      const output = await executeBatchCompression(
        stagedFiles,
        {
          mode: 'target',
          imageOnly: isManual
            ? {
                manual: true,
                dpi,
                jpegQuality: color === 'monochrome' ? undefined : quality / 100,
                color,
              }
            : {
                targetBytes: targetBytes!,
                color,
                allowExtreme: extreme,
              },
        },
        { signal, updateMessage, updateProgress, onExtraStateChange }
      );
      onExtraStateChange?.('imageSettings', settings);
      return output;
    });
  }

  return (
    <>
      <div className="sw" style={{ flexWrap: 'wrap', gap: 8 }}>
        <span>Mode</span>
        <SegmentedControl<Method>
          ariaLabel="Image-only compression method"
          size="sm"
          value={method}
          options={[
            { value: 'target', label: 'Target size' },
            { value: 'manual', label: 'Manual' },
          ]}
          onChange={(nextMethod) => change({ method: nextMethod })}
        />
      </div>

      {isManual ? (
        <>
          <div className="sw" style={{ flexWrap: 'wrap', gap: 8 }}>
            <span>Resolution (DPI)</span>
            <SegmentedControl<ManualDpi>
              ariaLabel="Resolution (DPI)"
              size="sm"
              value={dpi}
              options={DPI_OPTIONS}
              onChange={(nextDpi) => change({ dpi: nextDpi })}
            />
          </div>
          {color !== 'monochrome' && (
            <div className="sw" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label htmlFor="image-only-quality">JPEG quality</label>
                <span aria-live="polite" style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                  {quality}%
                </span>
              </div>
              <input
                id="image-only-quality"
                type="range"
                min={40}
                max={95}
                step={1}
                value={quality}
                aria-label="JPEG quality"
                onChange={(e) => change({ quality: Number(e.target.value) })}
                style={{ width: '100%', accentColor: 'var(--accent)' }}
              />
            </div>
          )}
        </>
      ) : (
        <div style={{ marginTop: 12 }}>
          <TargetSizeSection
            imageOnly
            file={stagedFiles.length === 1 ? stagedFiles[0] : undefined}
            targetValue={value}
            targetUnit={unit}
            targetBytes={targetBytes}
            targetLabel={null}
            onTargetValueChange={(value) => change({ value })}
            onTargetUnitChange={(unit) => change({ unit })}
            onApplyPreset={({ value, unit }) => change({ value, unit })}
          />
        </div>
      )}

      <div className="sw">
        <span>Color mode</span>
        <SelectField<Settings['color']>
          ariaLabel="Color mode"
          variant="compact"
          value={color}
          options={[
            { value: 'color', label: 'Color' },
            { value: 'grayscale', label: 'Grayscale' },
            { value: 'monochrome', label: 'Black & white (1-bit)' },
          ]}
          onChange={(color) => change({ color })}
        />
      </div>

      {!isManual && (
        <div className="sw">
          <span>
            Allow extreme compression
            <small>Allow lower quality down to 72 DPI. Check small print in the preview.</small>
          </span>
          <button
            type="button"
            role="switch"
            aria-label="Allow extreme compression"
            aria-checked={extreme}
            className={extreme ? 'tg on' : 'tg'}
            onClick={() => change({ extreme: !extreme })}
          />
        </div>
      )}

      <NoticeBanner variant="warning" title="Every page becomes a picture" style={{ marginTop: 12 }}>
        <span id="image-only-loss">
          The copy loses searchable and selectable text, interactive forms, clickable links, live
          annotations, vector sharpness, accessibility structure and digital signatures. Small print
          may be difficult to read. The original stays unchanged.
          {color === 'monochrome' &&
            ' Black & white removes all colors and intermediate shades. Photographs, faint text, colored marks, signatures and stamps may disappear. Preview before saving.'}
        </span>
      </NoticeBanner>
      <label
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 8,
          fontSize: 13,
          paddingTop: 12,
          paddingBottom: 2,
        }}
      >
        <input
          type="checkbox"
          checked={accepted}
          onChange={(e) => setAccepted(e.target.checked)}
          aria-describedby="image-only-loss"
          style={{ width: 18, height: 18, flexShrink: 0, accentColor: 'var(--accent)' }}
        />
        <span id="image-only-consent">
          I accept these losses for {stagedFiles.length === 1 ? 'this PDF' : 'all selected PDFs'}
          {!isManual && extreme ? ' and authorize extreme compression' : ''}.
        </span>
      </label>
      {children}
      <button
        type="button"
        className="cta"
        disabled={!canRun}
        aria-describedby="image-only-consent"
        onClick={run}
      >
        <FileDown size={16} /> Create image-only {stagedFiles.length === 1 ? 'PDF' : 'PDFs'}
      </button>
    </>
  );
}
