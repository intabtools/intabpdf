// Tool module for compressing PDF documents to target file sizes or quality presets.
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { FileDown, Gauge, Info, Sparkles, Target, Zap } from 'lucide-react';
import OutputFilenameInput from '../../components/OutputFilenameInput';
import NoticeBanner from '../../components/NoticeBanner';
import SegmentedControl from '../../components/SegmentedControl';
import type { ToolComponentProps } from '../types';
import type { CompressionPreset } from '../../core/compress';
import { analyzePdfDocument } from '../../core/document-analysis';
import { formatBytes } from '../../core/formatBytes';
import { pdfProcessingService } from '../../core/worker/service';
import {
  PRESET_CARDS,
  type CompressionMode,
  type TargetPreset,
} from './compress/compressConfig';
import ImageOnlySettings from './compress/ImageOnlySettings';
import TargetSizeSection from './compress/TargetSizeSection';
import { executeBatchCompression } from './compress/batchCompress';

export default function CompressTool({
  extraState,
  tool,
  stagedFiles,
  optionsState,
  onOptionsChange,
  onExecute,
  isProcessing,
  onExtraStateChange,
  outputBaseName,
  onOutputBaseNameChange,
  defaultBaseName,
  outputExtension,
}: ToolComponentProps): ReactNode {
  const [imageOnly, setImageOnly] = useState(Boolean(extraState?.imageSettings));
  const file = stagedFiles[0];

  // Primary mode: 'recommended' | 'smaller' | 'high-quality' | 'target'
  const [mode, setMode] = useState<CompressionMode>('recommended');
  const [hasSignatures, setHasSignatures] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (stagedFiles.length > 0) {
      // Inspect one source at a time and stop as soon as the warning is needed.
      void (async () => {
        for (const f of stagedFiles) {
          const analysis = await analyzePdfDocument(f.bytes).catch(() => null);
          if (cancelled) return;
          if (analysis?.hasSignatures) {
            setHasSignatures(true);
            return;
          }
        }
        setHasSignatures(false);
      })();
    }
    return () => {
      cancelled = true;
    };
  }, [stagedFiles]);

  const showSignatureWarning = stagedFiles.length > 0 && hasSignatures;

  // Target size inputs
  const [targetValue, setTargetValue] = useState<string>(() => {
    if (!file) return '500';
    // Sensible initial target based on input file size
    if (file.size > 2 * 1024 * 1024) return '1';
    if (file.size > 800 * 1024) return '500';
    if (file.size > 300 * 1024) return '200';
    return '100';
  });
  const [targetUnit, setTargetUnit] = useState<'KB' | 'MB'>(() => {
    return file && file.size > 2 * 1024 * 1024 ? 'MB' : 'KB';
  });

  // Compute numeric target bytes from current inputs
  const numericVal = parseFloat(targetValue);
  const targetBytes =
    !isNaN(numericVal) && numericVal > 0
      ? Math.round(targetUnit === 'MB' ? numericVal * 1024 * 1024 : numericVal * 1024)
      : null;

  const targetLabel = targetBytes ? `${targetValue} ${targetUnit}` : null;

  // Selected preset card configuration
  const activePresetCard =
    PRESET_CARDS.find((c) => c.id === mode) || PRESET_CARDS[0];

  // Inform parent ToolPage of active target/preset so results card can format accurate metrics
  useEffect(() => {
    if (imageOnly) return;
    if (mode === 'target') {
      onExtraStateChange?.('targetBytes', targetBytes);
      onExtraStateChange?.('targetLabel', targetLabel);
      onExtraStateChange?.('presetName', 'Target size');
      onExtraStateChange?.('strategySummary', 'Custom target file size search');
    } else {
      onExtraStateChange?.('targetBytes', undefined);
      onExtraStateChange?.('targetLabel', undefined);
      onExtraStateChange?.('presetName', activePresetCard.name);
      onExtraStateChange?.('strategySummary', activePresetCard.strategySummary);
    }
  }, [imageOnly, mode, targetBytes, targetLabel, activePresetCard, onExtraStateChange]);

  const toggleOption = (id: string) => {
    onOptionsChange({
      ...optionsState,
      [id]: !optionsState[id],
    });
  };

  const handleApplyPreset = (p: TargetPreset) => {
    setTargetValue(p.value);
    setTargetUnit(p.unit);
  };

  const handleRun = async () => {
    if (stagedFiles.length === 0 || isProcessing) return;

    if (mode === 'target' && (!targetBytes || targetBytes <= 0)) {
      return;
    }

    onExtraStateChange?.('imageResults', undefined);
    onExtraStateChange?.('imageSettings', undefined);
    onExtraStateChange?.('batchStats', undefined);
    onExtraStateChange?.('successfulOriginalBytes', undefined);
    onExtraStateChange?.('targetBytes', mode === 'target' ? targetBytes : undefined);
    onExtraStateChange?.('targetLabel', mode === 'target' ? targetLabel : undefined);
    onExtraStateChange?.(
      'presetName',
      mode === 'target' ? 'Target size' : activePresetCard.name
    );
    onExtraStateChange?.(
      'strategySummary',
      mode === 'target'
        ? 'Custom target file size search'
        : activePresetCard.strategySummary
    );

    await onExecute(async (signal, updateMessage, updateProgress) => {
      const corePreset: CompressionPreset | undefined =
        mode === 'target'
          ? undefined
          : (activePresetCard.corePreset as CompressionPreset);

      if (stagedFiles.length === 1) {
        return await pdfProcessingService.execute(
          'compress',
          {
            buffer: stagedFiles[0].bytes,
            options: {
              targetBytes: mode === 'target' ? (targetBytes ?? undefined) : undefined,
              preset: corePreset,
              downsampleImages: optionsState['downsample'] ?? true,
              stripMetadata: optionsState['strip-meta'] ?? false,
            },
          },
          { signal }
        );
      }

      return await executeBatchCompression(
        stagedFiles,
        {
          mode,
          targetBytes: targetBytes ?? undefined,
          corePreset,
          downsampleImages: optionsState['downsample'] ?? true,
          stripMetadata: optionsState['strip-meta'] ?? false,
        },
        {
          updateMessage,
          updateProgress,
          onExtraStateChange,
          signal,
        }
      );
    });
  };

  // Determine active strategy action label
  const actionLabel = isProcessing
    ? mode === 'target'
      ? stagedFiles.length > 1
        ? `Compressing ${stagedFiles.length} files to ${targetLabel}...`
        : `Compressing to ${targetLabel}...`
      : stagedFiles.length > 1
      ? `Compressing ${stagedFiles.length} PDFs (${activePresetCard.name})...`
      : `Compressing PDF (${activePresetCard.name})...`
    : mode === 'target'
    ? stagedFiles.length > 1
      ? `Compress ${stagedFiles.length} files to Target Size (${targetLabel || 'Custom'})`
      : `Compress to Target Size (${targetLabel || 'Custom'})`
    : stagedFiles.length > 1
    ? `Compress ${stagedFiles.length} files (${activePresetCard.name})`
    : `Compress PDF (${activePresetCard.name})`;

  const filename = (
    <div className="opts-filename">
        <OutputFilenameInput
          value={outputBaseName ?? ''}
          onChange={onOutputBaseNameChange ?? (() => {})}
          placeholder={defaultBaseName ?? 'compressed-document'}
          extension={outputExtension ?? '.pdf'}
        />
      </div>
  );

  return (
    <div className="card opts">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '10px',
        }}
      >
        <b>{tool.name} options</b>
        {stagedFiles.length > 0 && (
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
            {stagedFiles.length === 1
              ? `Original: ${formatBytes(stagedFiles[0].size)}`
              : `${stagedFiles.length} files • Total: ${formatBytes(
                  stagedFiles.reduce((acc, f) => acc + f.size, 0)
                )}`}
          </span>
        )}
      </div>

      {showSignatureWarning && (
        <NoticeBanner
          variant="warning"
          role="alert"
          icon={<Info size={16} />}
          style={{ marginBottom: '10px' }}
        >
          <span>
            <strong>Notice:</strong> This document contains digital signatures. Compressing or modifying it will invalidate cryptographic signature seals.
          </span>
        </NoticeBanner>
      )}

      <SegmentedControl<'preserve' | 'image-only'>
        ariaLabel="Compression method"
        size="sm"
        value={imageOnly ? 'image-only' : 'preserve'}
        options={[
          { value: 'preserve', label: 'Preserve text' },
          { value: 'image-only', label: 'Image-only (advanced)' },
        ]}
        onChange={(next) => {
          if (!isProcessing) setImageOnly(next === 'image-only');
        }}
      />
      {imageOnly ? (
        <ImageOnlySettings
          key={JSON.stringify(stagedFiles.map(f => f.id))}
          stagedFiles={stagedFiles} isProcessing={isProcessing} extraState={extraState}
          onExecute={onExecute} onExtraStateChange={onExtraStateChange}
        >{filename}</ImageOnlySettings>
      ) : <>
      {/* Preset & Mode Selection */}
      <div
        role="tablist"
        aria-label="Compression preset modes"
        className="compress-mode-grid"
      >
        {(
          [
            { id: 'recommended', label: 'Recommended', badge: 'Balanced', icon: <Gauge size={14} style={{ flexShrink: 0 }} /> },
            { id: 'smaller', label: 'Smaller file', badge: 'Smallest', icon: <Zap size={14} style={{ flexShrink: 0 }} /> },
            { id: 'high-quality', label: 'High quality', badge: 'Fidelity', icon: <Sparkles size={14} style={{ flexShrink: 0 }} /> },
            { id: 'target', label: 'Target size', badge: 'Custom', icon: <Target size={14} style={{ flexShrink: 0 }} /> },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={mode === item.id}
            className="compress-mode-card"
            onClick={() => setMode(item.id)}
          >
            <div className="compress-mode-title">
              {item.icon}
              <span>{item.label}</span>
            </div>
            <span className="compress-mode-badge">{item.badge}</span>
          </button>
        ))}
      </div>

      {/* Target Size Configuration Mode */}
      {mode === 'target' ? (
        <TargetSizeSection
          file={file}
          targetValue={targetValue}
          onTargetValueChange={setTargetValue}
          targetUnit={targetUnit}
          onTargetUnitChange={(unit) => {
            if (unit === 'KB' || unit === 'MB') setTargetUnit(unit);
          }}
          targetBytes={targetBytes}
          targetLabel={targetLabel}
          onApplyPreset={handleApplyPreset}
        />
      ) : (
        /* Quality Preset Details & Trade-offs */
        <div
          style={{
            display: 'flex',
            gap: '10px',
            alignItems: 'flex-start',
            padding: '10px 12px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--surface-2)',
            color: 'var(--text-muted)',
            fontSize: '12px',
            lineHeight: 1.45,
            marginBottom: '4px',
            minWidth: 0,
            maxWidth: '100%',
            boxSizing: 'border-box',
          }}
        >
          <Info size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0, flex: 1 }}>
            <div style={{ minWidth: 0, wordBreak: 'break-word' }}>
              <b style={{ color: 'var(--text)', display: 'inline', marginRight: '6px' }}>
                {activePresetCard.name}:
              </b>
              <span>{activePresetCard.details}</span>
            </div>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '11px',
                fontWeight: 500,
                color: 'var(--text)',
                marginTop: '2px',
                flexWrap: 'wrap',
                minWidth: 0,
              }}
            >
              <span
                style={{
                  display: 'inline-block',
                  padding: '2px 6px',
                  borderRadius: 'var(--radius-xs)',
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  maxWidth: '100%',
                  wordBreak: 'break-word',
                }}
              >
                {activePresetCard.strategySummary}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Advanced Toggles */}
      <div style={{ marginTop: '10px', width: '100%', minWidth: 0 }}>
        {tool.options.map((opt) => {
          const checked = optionsState[opt.id] ?? opt.defaultValue;
          return (
            <div key={opt.id}>
              <div className="sw">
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
              {opt.id === 'strip-meta' && checked && (
                <p
                  role="note"
                  style={{
                    margin: '6px 0 2px',
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--surface)',
                    border: '1px solid var(--border)',
                    color: 'var(--text-muted)',
                    fontSize: '0.82rem',
                    lineHeight: 1.45,
                  }}
                >
                  Stripping metadata permanently removes saved object-editing records. Previously added text, shapes, or drawings stay visible in the PDF as flattened artwork, but cannot be reopened for editing later.
                </p>
              )}
            </div>
          );
        })}
      </div>

      {filename}
      {/* Primary Action Button */}
      <button
        type="button"
        className="cta"
        onClick={handleRun}
        disabled={
          isProcessing || stagedFiles.length === 0 || (mode === 'target' && (!targetBytes || targetBytes <= 0))
        }
      >
        {mode === 'target' ? <Target size={16} style={{ flexShrink: 0 }} /> : <FileDown size={16} style={{ flexShrink: 0 }} />}
        <span style={{ minWidth: 0, textAlign: 'center', lineHeight: 1.3 }}>{actionLabel}</span>
      </button>
      </>}
    </div>
  );
}
