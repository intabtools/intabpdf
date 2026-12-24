// Sub-component for target-size inputs and quick preset buttons in PDF compression.
import type { ReactNode } from 'react';
import { AlertCircle, Info } from 'lucide-react';
import SelectField from '../../../components/SelectField';
import type { StagedFile } from '../../types';
import { formatBytes } from '../../../core/formatBytes';
import { TARGET_PRESETS, type TargetPreset } from './compressConfig';

import { imageUnits, type ImageUnit } from './imageTargetSize';

export interface TargetSizeSectionProps {
  imageOnly?: boolean;
  file: StagedFile | undefined;
  targetValue: string;
  onTargetValueChange: (val: string) => void;
  targetUnit: ImageUnit;
  onTargetUnitChange: (unit: ImageUnit) => void;
  targetBytes: number | null;
  targetLabel: string | null;
  onApplyPreset: (preset: TargetPreset) => void;
}

export default function TargetSizeSection({
  imageOnly,
  file,
  targetValue,
  onTargetValueChange,
  targetUnit,
  onTargetUnitChange,
  targetBytes,
  targetLabel,
  onApplyPreset,
}: TargetSizeSectionProps): ReactNode {
  const numericVal = parseFloat(targetValue);
  const isValid = imageOnly ? targetBytes !== null : !isNaN(numericVal) && numericVal > 0;
  const isTooSmall = isValid && targetBytes !== null && targetBytes < 30 * 1024;
  const isLargerThanOriginal = Boolean(file && targetBytes && targetBytes >= file.size);

  return (
    <div
      style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0, width: '100%' }}
    >
      <div>
        <label
          htmlFor="target-size-input"
          style={{
            display: 'block',
            fontSize: '13px',
            fontWeight: 600,
            color: 'var(--text)',
            marginBottom: '6px',
          }}
        >
          {imageOnly ? 'Target per PDF' : 'Desired output size'}
        </label>

        {/* Input & Unit Selector Group */}
        <div
          style={{ display: 'flex', gap: '8px', alignItems: 'center', minWidth: 0, width: '100%' }}
        >
          <input
            id="target-size-input"
            type="number"
            min={imageOnly ? undefined : '1'}
            inputMode="decimal"
            step="any"
            value={targetValue}
            onChange={(e) => onTargetValueChange(e.target.value)}
            placeholder="e.g. 500"
            aria-invalid={!isValid}
            aria-describedby={!isValid ? 'target-size-error' : 'target-size-hint'}
            style={{
              flex: 1,
              minWidth: 0,
              padding: '9px 12px',
              borderRadius: 'var(--radius-sm)',
              border: !isValid ? '1px solid var(--danger)' : '1px solid var(--border)',
              background: 'var(--surface)',
              color: 'var(--text)',
              fontSize: '14px',
              fontWeight: 600,
              minHeight: '42px',
              boxSizing: 'border-box',
            }}
          />
          <SelectField<ImageUnit>
            ariaLabel="Target size unit"
            variant="compact"
            value={targetUnit}
            onChange={onTargetUnitChange}
            options={
              imageOnly
                ? imageUnits.map((value) => ({ value, label: value }))
                : [
                    { value: 'KB', label: 'KB' },
                    { value: 'MB', label: 'MB' },
                  ]
            }
          />
        </div>

        {/* Validation error message */}
        {!isValid && (
          <div
            id="target-size-error"
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              color: 'var(--danger)',
              fontSize: '12px',
              marginTop: '6px',
              fontWeight: 500,
            }}
          >
            <AlertCircle size={14} style={{ flexShrink: 0 }} />
            <span>
              {imageOnly
                ? 'Enter 1 to 67,108,864 bytes. Use whole bytes or up to six decimal places in larger units.'
                : 'Please enter a valid target size greater than 0.'}
            </span>
          </div>
        )}
      </div>

      {/* Quick Target Presets */}
      <div style={{ minWidth: 0, width: '100%' }}>
        <span
          style={{
            display: 'block',
            fontSize: '11.5px',
            color: 'var(--text-muted)',
            marginBottom: '6px',
            fontWeight: 500,
          }}
        >
          Quick target sizes
        </span>
        <div
          style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', minWidth: 0, maxWidth: '100%' }}
        >
          {(imageOnly
            ? [
                { label: '50 KB', value: '50', unit: 'KB' as const, bytes: 50000 },
                ...TARGET_PRESETS,
              ]
            : TARGET_PRESETS
          ).map((p) => {
            const isActive = targetValue === p.value && targetUnit === p.unit;
            return (
              <button
                key={p.label}
                type="button"
                className="preset-chip"
                aria-pressed={isActive}
                aria-label={`Set target to ${p.label}`}
                onClick={() => onApplyPreset(p)}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Target Feasibility & Process Guidance */}
      <div
        id="target-size-hint"
        style={{
          display: 'flex',
          gap: '8px',
          alignItems: 'flex-start',
          padding: '10px 12px',
          borderRadius: 'var(--radius-sm)',
          background: 'var(--surface-2)',
          color: 'var(--text-muted)',
          fontSize: '12px',
          lineHeight: 1.45,
          minWidth: 0,
          maxWidth: '100%',
          boxSizing: 'border-box',
        }}
      >
        <Info size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
        <div style={{ minWidth: 0, flex: 1, wordBreak: 'break-word' }}>
          {imageOnly ? (
            <span>
              {targetBytes && <strong>{targetBytes.toLocaleString()} bytes per PDF. </strong>}
              KB and MB are decimal. KiB and MiB use powers of 1024. Targets are best effort.
              {isLargerThanOriginal && ' The original already fits.'}
            </span>
          ) : isLargerThanOriginal ? (
            <span>
              The requested target ({targetLabel}) is larger than the original file (
              {formatBytes(file!.size)}). Stream packing will be applied without loss of image
              quality.
            </span>
          ) : isTooSmall ? (
            <span>
              Target size is very small ({targetLabel}). PDFs require structural overhead for fonts,
              page tables, and cross-reference indices, so this target may not be reachable without
              losing content.
            </span>
          ) : (
            <span>
              Iteratively adjusts image downsampling and quality to approach your target of{' '}
              <strong style={{ color: 'var(--text)' }}>{targetLabel || 'specified size'}</strong>.
              Text, vector drawings, fonts, and page layouts are strictly preserved.
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
