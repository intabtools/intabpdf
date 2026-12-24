// Tool module for merging multiple PDF documents with custom ordering.
import type { ReactNode } from 'react';
import { Layers } from 'lucide-react';
import OutputFilenameInput from '../../components/OutputFilenameInput';
import type { ToolComponentProps } from '../types';
import { useEditablePdfs } from './useEditablePdfs';
import { pdfProcessingService } from '../../core/worker/service';

export default function MergeTool({
  tool,
  stagedFiles: originals,
  optionsState,
  onOptionsChange,
  onExecute,
  isProcessing,
  outputBaseName,
  onOutputBaseNameChange,
  defaultBaseName,
  outputExtension,
}: ToolComponentProps): ReactNode {
  const { files: stagedFiles, ready, controls } = useEditablePdfs(originals);
  const toggleOption = (id: string) => {
    onOptionsChange({
      ...optionsState,
      [id]: !optionsState[id],
    });
  };

  const handleRun = async () => {
    if (!ready) return;
    await onExecute(async (signal) => {
      const keepBookmarks = optionsState['bookmarks'] ?? true;
      const addPageNumbers = optionsState['page-nums'] ?? false;
      return await pdfProcessingService.execute(
        'merge',
        {
          buffers: stagedFiles.map((f) => f.bytes),
          options: {
            keepBookmarks,
            addPageNumbers,
          },
        },
        { signal }
      );
    });
  };

  return (
    <div className="card opts">
      {controls}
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
          placeholder={defaultBaseName ?? 'merged-document'}
          extension={outputExtension ?? '.pdf'}
        />
      </div>

      <button
        type="button"
        className="cta"
        onClick={handleRun}
        disabled={isProcessing || !ready}
      >
        <Layers size={16} style={{ flexShrink: 0 }} />
        <span style={{ minWidth: 0, textAlign: 'center', lineHeight: 1.3 }}>
          {isProcessing ? 'Merging...' : `Merge ${stagedFiles.length} file${stagedFiles.length === 1 ? '' : 's'}`}
        </span>
      </button>
    </div>
  );
}
