// Result card displayed when a PDF tool completes execution, with stats, download, and viewing options.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Check, Copy, Download, Eye, RefreshCw, Share2, XCircle } from 'lucide-react';
import ImageOnlyResults from '../../tools/modules/compress/ImageOnlyResults';
import type { ImageResult } from '../../tools/modules/compress/batchCompress';
import OutputFilenameInput from '../../components/OutputFilenameInput';
import NoticeBanner from '../../components/NoticeBanner';
import { formatBytes } from '../../core/formatBytes';
import { copyTextToClipboard } from '../../platform/clipboard';
import type { PlatformType } from '../../platform';
import type { StagedFile, ToolDefinition } from '../../tools/types';

interface ToolResultCardProps {
  tool: ToolDefinition;
  stagedFiles: StagedFile[];
  outputBytes: Uint8Array;
  extraState: Record<string, unknown>;
  customFileName: string;
  onCustomFileNameChange: (name: string) => void;
  defaultBaseName: string;
  outputExtension: string;
  isSaved: boolean;
  isZipOutput: boolean;
  platformType: PlatformType;
  onDownload: () => void;
  onViewPdf: () => void;
  onSharePdf?: () => void;
  isSharing?: boolean;
  onStartOver: () => void;
  onClearFiles?: () => void;
}

export default function ToolResultCard({
  tool,
  stagedFiles,
  outputBytes,
  extraState,
  customFileName,
  onCustomFileNameChange,
  defaultBaseName,
  outputExtension,
  isSaved,
  isZipOutput,
  platformType,
  onDownload,
  onViewPdf,
  onSharePdf,
  isSharing = false,
  onStartOver,
  onClearFiles,
}: ToolResultCardProps): ReactNode {
  const imageResults = extraState.imageResults as ImageResult[] | undefined;
  const batchStats = extraState.batchStats as
    | {
        total: number;
        successCount: number;
        failureCount: number;
        failures: { fileName: string; reason: string }[];
      }
    | undefined;

  const originalBytesCount =
    typeof extraState.successfulOriginalBytes === 'number' && extraState.successfulOriginalBytes > 0
      ? extraState.successfulOriginalBytes
      : stagedFiles.length > 1
      ? stagedFiles.reduce((acc, f) => acc + f.size, 0)
      : (stagedFiles[0]?.size ?? 0);
  const newBytesCount = outputBytes.byteLength;
  const savedBytesCount = originalBytesCount - newBytesCount;
  const isReduced = savedBytesCount > 0;
  const isLarger = newBytesCount > originalBytesCount;
  const savedPercentStr =
    originalBytesCount > 0 && isReduced
      ? ((savedBytesCount / originalBytesCount) * 100).toFixed(1)
      : '0';

  const targetBytes =
    typeof extraState.targetBytes === 'number' && extraState.targetBytes > 0
      ? extraState.targetBytes
      : undefined;
  const targetLabel =
    typeof extraState.targetLabel === 'string'
      ? extraState.targetLabel
      : targetBytes
      ? formatBytes(targetBytes)
      : undefined;
  const hasTarget = targetBytes !== undefined;
  const targetAchieved = hasTarget ? newBytesCount <= targetBytes : undefined;
  const presetName =
    typeof extraState.presetName === 'string' ? extraState.presetName : undefined;

  const [isCopied, setIsCopied] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const result = resultRef.current;
    if (!result) return;

    result.focus({ preventScroll: true });
    const workspace = result.closest<HTMLElement>('.main, .wscroll');
    if (workspace) {
      const header = workspace.querySelector('.wh');
      const inset = (header?.getBoundingClientRect().height ?? 0) + 12;
      const resultTop = result.getBoundingClientRect().top - workspace.getBoundingClientRect().top;
      // Keep the Website breadcrumb and title when the result fits below them.
      const absoluteTop = workspace.scrollTop + resultTop;
      const fits = absoluteTop + result.offsetHeight <= workspace.clientHeight;
      workspace.scrollTop = header && fits ? 0 : absoluteTop - inset;
    }
  }, []);

  const isTextOutput = !isZipOutput && (outputExtension === '.txt' || tool.id === 'extract-text');
  const isPdfOutput = !isZipOutput && !isTextOutput && outputExtension === '.pdf';
  const textPreview = useMemo(() => {
    if (!isTextOutput || !outputBytes) return '';
    try {
      return new TextDecoder().decode(outputBytes);
    } catch {
      return '';
    }
  }, [isTextOutput, outputBytes]);

  const textTrimmed = textPreview.trim();
  const wordCount = useMemo(() => {
    return textTrimmed ? textTrimmed.split(/\s+/).filter(Boolean).length : 0;
  }, [textTrimmed]);

  const handleCopyText = async () => {
    if (!textPreview || wordCount === 0) return;
    const copied = await copyTextToClipboard(textPreview);
    if (copied) {
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    }
  };

  let cardTitle = `${tool.name} complete!`;
  if (isTextOutput && wordCount === 0 && (!batchStats || batchStats.total <= 1)) {
    cardTitle = 'No text extracted';
  } else if (imageResults) {
    cardTitle = isZipOutput
      ? `Image-only PDFs · ${imageResults.length} of ${stagedFiles.length} created`
      : imageResults[0].targetBytes === undefined
        ? 'Image-only PDF created'
        : imageResults[0].targetMet ? 'Image-only PDF · Target met' : 'Image-only PDF · Target not reached';
  } else if (tool.id === 'compress') {
    if (batchStats && batchStats.failureCount > 0) {
      cardTitle = `Compressed ${batchStats.successCount} of ${batchStats.total} files`;
    } else if (stagedFiles.length > 1 || (batchStats && batchStats.total > 1)) {
      const count = batchStats?.total ?? stagedFiles.length;
      cardTitle = `Compressed ${count} files!`;
    } else if (hasTarget) {
      cardTitle = targetAchieved ? 'Target size achieved!' : 'Target not reached';
    } else {
      cardTitle = isReduced ? 'Compression complete!' : 'Document already optimized';
    }
  } else if (batchStats && batchStats.failureCount > 0) {
    cardTitle = `${tool.name}: ${batchStats.successCount} of ${batchStats.total} files processed`;
  } else if (batchStats && batchStats.total > 1) {
    cardTitle = `${tool.name}: ${batchStats.total} files processed!`;
  } else if (stagedFiles.length > 1 && isZipOutput) {
    cardTitle = `${tool.name}: ${stagedFiles.length} files processed!`;
  }

  return (
    <div
      ref={resultRef}
      tabIndex={-1}
      className="card done"
      role="region"
      aria-label="Processing results"
      aria-live="polite"
    >
      <b>{cardTitle}</b>

      {batchStats && batchStats.failureCount > 0 && (
        <NoticeBanner
          variant="warning"
          role="alert"
          title={`${batchStats.failureCount} of ${batchStats.total} files could not be ${tool.id === 'compress' ? 'compressed' : 'processed'}`}
          style={{ marginTop: '8px', marginBottom: '4px' }}
        >
          <div>
            <p style={{ margin: '0 0 6px 0', fontSize: '12px', color: 'var(--text-muted)' }}>
              {`${batchStats.successCount} file${batchStats.successCount === 1 ? '' : 's'} successfully ${tool.id === 'compress' ? 'compressed' : 'processed'} and included in the ZIP. Failed files were excluded:`}
            </p>
            <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '12px' }}>
              {batchStats.failures.map((f, idx) => (
                <li key={idx} style={{ marginBottom: '2px' }}>
                  <strong>{f.fileName}</strong>: {f.reason}
                </li>
              ))}
            </ul>
          </div>
        </NoticeBanner>
      )}

      {imageResults ? (
        <ImageOnlyResults results={imageResults} output={outputBytes} zip={isZipOutput} />
      ) : tool.id === 'compress' ? (
        <div
          className="meta"
          style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '6px' }}
        >
          {/* Status Badges Row */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {hasTarget && (
              <span
                style={{
                  padding: '3px 10px',
                  borderRadius: 'var(--radius-pill)',
                  background: targetAchieved
                    ? 'var(--success-soft)'
                    : 'var(--warning-soft)',
                  color: targetAchieved ? 'var(--success)' : 'var(--warning)',
                  fontWeight: 600,
                  fontSize: '12px',
                  border: targetAchieved
                    ? '1px solid var(--success)'
                    : '1px solid var(--warning)',
                }}
              >
                {targetAchieved
                  ? `✓ Target met (${formatBytes(newBytesCount)} ≤ ${targetLabel})`
                  : `Target not reached (${formatBytes(newBytesCount)} > ${targetLabel})`}
              </span>
            )}

            {isReduced ? (
              <span
                style={{
                  padding: '3px 10px',
                  borderRadius: 'var(--radius-pill)',
                  background: 'var(--success-soft)',
                  color: 'var(--success)',
                  fontWeight: 600,
                  fontSize: '12px',
                }}
              >
                Saved {formatBytes(savedBytesCount)} ({savedPercentStr}%)
              </span>
            ) : isLarger ? (
              <span
                style={{
                  padding: '3px 10px',
                  borderRadius: 'var(--radius-pill)',
                  background: 'var(--warning-soft)',
                  color: 'var(--warning)',
                  fontWeight: 600,
                  fontSize: '12px',
                  border: '1px solid var(--warning)',
                }}
              >
                Larger by +{formatBytes(newBytesCount - originalBytesCount)}
              </span>
            ) : (
              <span
                style={{
                  padding: '3px 10px',
                  borderRadius: 'var(--radius-pill)',
                  background: 'var(--surface-2)',
                  color: 'var(--text-muted)',
                  fontWeight: 600,
                  fontSize: '12px',
                  border: '1px solid var(--border)',
                }}
              >
                Already optimized
              </span>
            )}

            {presetName && (
              <span
                style={{
                  padding: '3px 10px',
                  borderRadius: 'var(--radius-pill)',
                  background: 'var(--surface-2)',
                  color: 'var(--text-muted)',
                  fontWeight: 500,
                  fontSize: '12px',
                  border: '1px solid var(--border)',
                }}
              >
                Mode: {presetName}
              </span>
            )}
          </div>

          {/* File Size Breakdown */}
          <div style={{ fontSize: '13px', lineHeight: 1.5 }}>
            {hasTarget && (
              <div style={{ display: 'flex', gap: '8px', color: 'var(--text-muted)' }}>
                <span>Target requested:</span>
                <strong style={{ color: 'var(--text)' }}>{targetLabel}</strong>
              </div>
            )}
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <span style={{ color: 'var(--text-muted)' }}>Actual output:</span>
              <strong style={{ color: 'var(--text)' }}>{formatBytes(newBytesCount)}</strong>
              <span style={{ color: 'var(--text-muted)' }}>
                (Original source: {formatBytes(originalBytesCount)})
              </span>
            </div>
          </div>

          {/* Honest Explanatory Guidance */}
          <small style={{ color: 'var(--text-muted)', lineHeight: 1.45 }}>
            {hasTarget
              ? targetAchieved
                ? `The PDF was successfully compressed to fit within your specified target limit of ${targetLabel}.`
                : `The requested target of ${targetLabel} could not be reached without unacceptable quality loss or because the document contains already-compressed content. The smallest safe result (${formatBytes(newBytesCount)}) is provided.`
              : isLarger
              ? `The re-encoded streams or object tables slightly increased the file size (+${formatBytes(newBytesCount - originalBytesCount)}). Retaining your original file is recommended.`
              : isReduced
              ? `Your document was compressed using the ${presetName || 'selected'} strategy while strictly preserving text, fonts, links, and page layouts.`
              : 'This document could not be compressed further without quality degradation. Text, vector drawings, and already-compressed images were preserved.'}
          </small>
        </div>
      ) : (
        <div className="meta">
          {tool.id === 'pdf-to-images' && extraState.imageCount
            ? `${extraState.imageCount} ${extraState.imageCount === 1 ? 'page' : 'pages'} converted to ${extraState.imageFormat || 'images'} • ${formatBytes(outputBytes.byteLength)}`
            : isTextOutput && wordCount === 0
            ? '0 words extracted • 0 B'
            : isTextOutput
            ? `${wordCount} ${wordCount === 1 ? 'word' : 'words'} extracted • ${formatBytes(outputBytes.byteLength)}`
            : isZipOutput && stagedFiles.length > 1
            ? `${batchStats?.successCount ?? stagedFiles.length} files packaged in ZIP • ${formatBytes(outputBytes.byteLength)}`
            : `Ready to save • ${formatBytes(outputBytes.byteLength)}`}
        </div>
      )}

      {isTextOutput && (
        <div style={{ marginTop: '12px', width: '100%', minWidth: 0, boxSizing: 'border-box' }}>
          {wordCount === 0 && (
            <NoticeBanner
              variant={extraState.hasImages ? 'warning' : 'info'}
              role={null}
              title={
                extraState.hasImages
                  ? 'Image-based PDF (OCR required)'
                  : 'No text found in document'
              }
              style={{ marginBottom: '10px' }}
            >
              <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>
                {extraState.hasImages
                  ? 'This PDF appears to contain scanned images rather than selectable text. Optical Character Recognition (OCR) is required to extract text from image-based PDFs, which is not currently supported in InTabPDF.'
                  : 'This document does not contain any selectable text characters or font streams (e.g. blank pages or vector-only artwork).'}
              </p>
            </NoticeBanner>
          )}

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '6px',
              gap: '8px',
              flexWrap: 'wrap',
            }}
          >
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              {wordCount} {wordCount === 1 ? 'word' : 'words'} • {textPreview.length} characters
            </span>
            <button
              type="button"
              className="btn btn-secondary sm"
              onClick={() => void handleCopyText()}
              disabled={!textPreview || wordCount === 0}
              aria-label="Copy extracted text to clipboard"
            >
              {isCopied ? <Check size={13} color="var(--accent)" /> : <Copy size={13} />}
              <span>{isCopied ? 'Copied!' : 'Copy text'}</span>
            </button>
          </div>
          <textarea
            readOnly
            value={textPreview}
            placeholder="(No text found in document)"
            aria-label="Extracted text preview"
            style={{
              width: '100%',
              minHeight: '130px',
              maxHeight: '260px',
              padding: '8px 10px',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border)',
              background: 'var(--surface-2)',
              color: 'var(--text)',
              fontFamily: 'var(--font-mono)',
              fontSize: '12px',
              lineHeight: '1.45',
              resize: 'vertical',
              boxSizing: 'border-box',
            }}
          />
        </div>
      )}

      {/* Output filename input before saving */}
      <div style={{ marginTop: '14px', marginBottom: '8px' }}>
        <OutputFilenameInput
          id="output-filename-done"
          value={customFileName}
          onChange={onCustomFileNameChange}
          placeholder={defaultBaseName}
          extension={outputExtension}
          label="Save as"
        />
      </div>

      {/* Action Buttons */}
      <div
        className="tool-result-actions"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 120px), 1fr))',
          gap: '10px',
          marginTop: '16px',
          width: '100%',
          minWidth: 0,
        }}
      >
        <button
          type="button"
          className="cta"
          onClick={onDownload}
          disabled={isTextOutput && wordCount === 0}
          style={{
            minHeight: '44px',
            ...(isTextOutput && wordCount === 0 ? { opacity: 0.6, cursor: 'not-allowed' } : {}),
          }}
        >
          <Download size={16} style={{ flexShrink: 0 }} />
          <span style={{ minWidth: 0, textAlign: 'center', lineHeight: 1.25 }}>
            {isTextOutput && wordCount === 0
              ? 'No text to save'
              : isSaved
              ? 'Download again'
              : isZipOutput
              ? 'Save ZIP'
              : isTextOutput
              ? 'Save TXT'
              : outputExtension === '.png'
              ? 'Save PNG'
              : outputExtension === '.jpg' || outputExtension === '.jpeg'
              ? 'Save JPEG'
              : 'Save PDF'}
          </span>
        </button>

        {isPdfOutput && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onViewPdf}
            style={{ minHeight: '44px' }}
          >
            <Eye size={16} style={{ flexShrink: 0 }} />
            <span style={{ minWidth: 0, textAlign: 'center', lineHeight: 1.25 }}>
              {platformType === 'web' ? 'View on Web' : 'Open in Viewer'}
            </span>
          </button>
        )}

        {platformType === 'android' && isPdfOutput && onSharePdf && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onSharePdf}
            disabled={isSharing}
            aria-label="Share PDF"
            style={{ minHeight: '44px' }}
          >
            <Share2 size={16} style={{ flexShrink: 0 }} />
            <span style={{ minWidth: 0, textAlign: 'center', lineHeight: 1.25 }}>
              {isSharing ? 'Sharing…' : 'Share PDF'}
            </span>
          </button>
        )}

        <button
          type="button"
          className="btn btn-secondary"
          onClick={onStartOver}
          style={{ minHeight: '44px' }}
        >
          <RefreshCw size={15} style={{ flexShrink: 0 }} />
          <span style={{ minWidth: 0, textAlign: 'center', lineHeight: 1.25 }}>Change settings</span>
        </button>

        <button
          type="button"
          className="btn btn-secondary"
          onClick={onClearFiles || onStartOver}
          style={{
            minHeight: '44px',
            background: 'transparent',
            borderColor: 'transparent',
            color: 'var(--text-muted)',
          }}
        >
          <XCircle size={15} style={{ flexShrink: 0 }} />
          <span style={{ minWidth: 0, textAlign: 'center', lineHeight: 1.25 }}>Choose another PDF</span>
        </button>
      </div>
    </div>
  );
}
