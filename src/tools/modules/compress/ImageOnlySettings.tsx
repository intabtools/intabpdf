import { useState, type ReactNode } from 'react';
import { FileDown } from 'lucide-react';
import SelectField from '../../../components/SelectField';
import type { ImageOnlyOptions } from './imageOnly';
import NoticeBanner from '../../../components/NoticeBanner';
import type { ToolComponentProps } from '../../types';
import { executeBatchCompression } from './batchCompress';
import { imageTargetBytes, type ImageUnit } from './imageTargetSize';
import TargetSizeSection from './TargetSizeSection';

type Settings = { value: string; unit: ImageUnit; color: NonNullable<ImageOnlyOptions['color']>; extreme: boolean };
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
        value: '500',
        unit: 'KB',
        color: 'color',
        extreme: false,
      }
  );
  const [accepted, setAccepted] = useState(false);
  const { value, unit, color, extreme } = settings;
  const targetBytes = imageTargetBytes(value, unit);
  const change = (patch: Partial<Settings>) => {
    setSettings({ ...settings, ...patch });
    setAccepted(false);
  };

  function run() {
    if (!accepted || !targetBytes || isProcessing) return;
    void onExecute(async (signal, updateMessage, updateProgress) => {
      const output = await executeBatchCompression(
        stagedFiles,
        {
          mode: 'target',
          imageOnly: {
            targetBytes,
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
      <NoticeBanner variant="warning" title="Every page becomes a picture">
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
          paddingBlock: 12,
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
          {extreme ? ' and authorize extreme compression' : ''}.
        </span>
      </label>
      {children}
      <button
        type="button"
        className="cta"
        disabled={!accepted || !targetBytes || isProcessing}
        aria-describedby="image-only-consent"
        onClick={run}
      >
        <FileDown size={16} /> Create image-only {stagedFiles.length === 1 ? 'PDF' : 'PDFs'}
      </button>
    </>
  );
}
