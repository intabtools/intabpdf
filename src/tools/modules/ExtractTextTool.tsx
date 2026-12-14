// Tool module for extracting plain text from a PDF document.
import type { ReactNode } from 'react';
import { FileText } from 'lucide-react';
import OutputFilenameInput from '../../components/OutputFilenameInput';
import type { ToolComponentProps } from '../types';
import { extractTextFromPdf } from '../../core/extract-text';
import { executeBatchOperation } from '../batchOperation';
import { getCleanBaseName } from '../filename';

export default function ExtractTextTool({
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

  const toggleOption = (id: string) => {
    onOptionsChange({
      ...optionsState,
      [id]: !optionsState[id],
    });
  };

  const handleRun = async () => {
    if (stagedFiles.length === 0) return;

    await onExecute(async (signal, updateMessage, updateProgress) => {
      const keepLineBreaks = optionsState['line-breaks'] ?? true;

      if (stagedFiles.length === 1) {
        const res = await extractTextFromPdf(stagedFiles[0].bytes, { keepLineBreaks }, signal);
        onExtraStateChange?.('hasImages', res.hasImages ?? false);
        onExtraStateChange?.('wordCount', res.wordCount);
        onExtraStateChange?.('isScanned', Boolean(res.hasImages && res.wordCount === 0));
        return new TextEncoder().encode(res.text);
      }

      let totalWordCount = 0;
      let hasAnyImages = false;

      const zipBytes = await executeBatchOperation({
        actionVerb: 'Extracting text',
        stagedFiles,
        updateMessage,
        updateProgress,
        onExtraStateChange,
        signal,
        processFile: async (curFile) => {
          const res = await extractTextFromPdf(curFile.bytes, { keepLineBreaks }, signal);
          if (!res.wordCount) {
            throw new Error(res.hasImages
              ? 'No selectable text found. Image-only pages require OCR.'
              : 'No selectable text found.');
          }
          totalWordCount += res.wordCount;
          if (res.hasImages) hasAnyImages = true;

          const cleanBase = getCleanBaseName(curFile.name) || 'document';
          return {
            name: `${cleanBase}.txt`,
            bytes: new TextEncoder().encode(res.text),
          };
        },
      });

      onExtraStateChange?.('hasImages', hasAnyImages);
      onExtraStateChange?.('wordCount', totalWordCount);
      return zipBytes;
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
        {stagedFiles.length > 1 && (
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
            {`${stagedFiles.length} files selected`}
          </span>
        )}
      </div>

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

      <div className="opts-filename">
        <OutputFilenameInput
          value={outputBaseName ?? ''}
          onChange={onOutputBaseNameChange ?? (() => {})}
          placeholder={defaultBaseName ?? (stagedFiles.length > 1 ? 'extracted-texts' : 'extracted-text')}
          extension={outputExtension ?? (stagedFiles.length > 1 ? '.zip' : '.txt')}
        />
      </div>

      <button
        type="button"
        className="cta"
        onClick={handleRun}
        disabled={isProcessing || stagedFiles.length === 0}
      >
        <FileText size={16} style={{ flexShrink: 0 }} />
        <span style={{ minWidth: 0, textAlign: 'center', lineHeight: 1.3 }}>
          {isProcessing
            ? stagedFiles.length > 1
              ? `Extracting text (${stagedFiles.length} files)...`
              : 'Extracting text…'
            : stagedFiles.length > 1
            ? `Extract text from ${stagedFiles.length} files`
            : 'Extract text from file'}
        </span>
      </button>
    </div>
  );
}
