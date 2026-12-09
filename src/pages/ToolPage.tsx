// Screen component for staging files, executing operations, and downloading results for PDF tools.
import { Suspense, createElement, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import DropZone from '../components/DropZone';

const ImagePreviewModal = lazy(() => import('../components/ImagePreviewModal'));
import { useShell } from '../hooks/useShell';
import { useToast } from '../hooks/useToast';
import { useViewer } from '../hooks/useViewer';
import { resolveViewerNavigationTarget } from '../viewer/viewerContextDef';
import { useProcessing } from '../hooks/useProcessing';
import { getPlatformType, openPdfInNewTab, platform } from '../platform';
import { useSaveRecovery } from '../hooks/useSaveRecovery';
import type { OpenedFile } from '../platform';
import {
  getDefaultOutputBaseName,
  getOutputExtension,
  sanitizeOutputFileName,
} from '../tools/filename';
import { TOOLS, getToolById, getToolComponent, isToolImplemented } from '../tools/registry';
import type { StagedFile } from '../tools/types';
import type { NormalizedRect } from '../tools/modules/imagesToPdf/imageFilters';
import StagedFileList from './tool/StagedFileList';
import ToolMissingState from './tool/ToolMissingState';
import ToolResultCard from './tool/ToolResultCard';
import ToolStatusCards from './tool/ToolStatusCards';
import ToolWebLayout from './tool/ToolWebLayout';
import { useFileReorder } from './tool/useFileReorder';

function getOperationMessage(toolId: string, count = 1): string {
  switch (toolId) {
    case 'images-to-pdf':
    case 'text-to-pdf':
      return 'Creating PDF…';
    case 'compress':
      return count > 1 ? `Compressing ${count} PDFs…` : 'Compressing PDF…';
    case 'merge':
      return 'Merging PDFs…';
    case 'split':
      return 'Splitting PDF…';
    case 'rotate':
      return count > 1 ? `Rotating ${count} PDFs…` : 'Rotating pages…';
    case 'remove-pages':
      return 'Removing pages…';
    case 'extract-text':
      return count > 1 ? `Extracting text from ${count} PDFs…` : 'Extracting text…';
    case 'pdf-to-images':
      return count > 1 ? `Converting ${count} PDFs to images…` : 'Converting to images…';
    default:
      return 'Processing PDF…';
  }
}

export default function ToolPage(): ReactNode {
  const { toolId } = useParams<{ toolId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { loadFile } = useViewer();
  const { shell } = useShell();
  const { showToast } = useToast();
  const { startProcessing, stopProcessing, runWithProcessing } = useProcessing();
  const saveRecovery = useSaveRecovery();
  const activeImportReqRef = useRef<number | null>(null);
  const isSavingRef = useRef(false);

  const tool = getToolById(toolId || '');
  const isImplemented = tool ? isToolImplemented(tool.id) : false;
  const isSingleFileTool = tool ? !tool.multipleFiles : false;
  const isDirectInputTool = tool?.id === 'text-to-pdf';

  const [stagedFiles, setStagedFiles] = useState<StagedFile[]>([]);
  const [optionsState, setOptionsState] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    tool?.options.forEach((opt) => {
      initial[opt.id] = opt.defaultValue;
    });
    return initial;
  });
  const [status, setStatus] = useState<'idle' | 'busy' | 'done'>('idle');
  const [outputBytes, setOutputBytes] = useState<Uint8Array | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaved, setIsSaved] = useState(false);
  const [extraState, setExtraState] = useState<Record<string, unknown>>({});
  const [customFileName, setCustomFileName] = useState('');
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const {
    draggedIndex,
    dragOver,
    handleMoveFile,
    handleDragStart,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handleDragEnd,
    handleTouchStartGrip,
    handleTouchMoveGrip,
    handleTouchEndGrip,
    handleGripKeyDown,
  } = useFileReorder({ stagedFiles, setStagedFiles });

  const defaultBaseName = useMemo(() => {
    return tool ? getDefaultOutputBaseName(tool.id, stagedFiles) : 'document';
  }, [tool, stagedFiles]);

  const outputExtension = useMemo(() => {
    if (typeof extraState.outputExtension === 'string') {
      return extraState.outputExtension;
    }
    return tool ? getOutputExtension(tool.id, tool.outputName, stagedFiles.length) : '.pdf';
  }, [tool, stagedFiles.length, extraState.outputExtension]);

  const acceptTypes = useMemo(() => {
    if (tool?.fileType === 'img') return 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';
    if (tool?.fileType === 'txt') return '.txt,text/plain';
    return 'application/pdf,.pdf';
  }, [tool?.fileType]);

  const isZipOutput = outputExtension === '.zip';

  const resolvedBaseName = customFileName.trim() ? customFileName : defaultBaseName;
  const finalFileName = sanitizeOutputFileName(resolvedBaseName, defaultBaseName, outputExtension);

  const handleExtraStateChange = useCallback((key: string, value: unknown) => {
    setExtraState((prev) => ({ ...prev, [key]: value }));
  }, []);

  // Lazily load the tool implementation module on demand
  const ToolComponent = tool ? getToolComponent(tool) : null;

  useEffect(() => {
    if (tool && !isImplemented) {
      showToast('Coming soon');
    }
  }, [tool, isImplemented, showToast]);

  if (!tool || !isImplemented) {
    return <ToolMissingState tool={tool} onNavigateHome={() => navigate('/')} />;
  }

  const handleFilesSelectedStart = (files: FileList | File[]) => {
    const isImageTool = tool?.id === 'images-to-pdf' || tool?.fileType === 'img';
    const message = isImageTool
      ? files.length > 1
        ? 'Importing photos…'
        : 'Preparing images…'
      : files.length > 1
      ? 'Importing files…'
      : 'Preparing file…';
    activeImportReqRef.current = startProcessing(message);
  };

  const handleFilesSelectedEnd = () => {
    if (activeImportReqRef.current !== null) {
      stopProcessing(activeImportReqRef.current);
      activeImportReqRef.current = null;
    }
  };

  const handleFilesAdded = (files: OpenedFile[]) => {
    handleFilesSelectedEnd();
    if (isSingleFileTool && files.length > 1) {
      showToast(`${tool?.name || 'This tool'} accepts only one PDF at a time. Please select a single file.`);
      return;
    }
    const newItems: StagedFile[] = files.map((f, i) => ({
      id: `${f.name}-${Date.now()}-${i}`,
      name: f.name,
      size: f.bytes.byteLength,
      bytes: f.bytes,
    }));
    setStagedFiles((prev) => (isSingleFileTool ? newItems : [...prev, ...newItems]));
    setStatus('idle');
    setOutputBytes(null);
    setErrorMessage(null);
    setIsSaved(false);
    setExtraState({});
    setCustomFileName('');
    setPreviewIndex(null);
  };

  const handleRemoveFile = (id: string) => {
    setStagedFiles((prev) => prev.filter((f) => f.id !== id));
    setPreviewIndex(null);
  };

  const handleExecuteRunner = async (runner: (signal: AbortSignal) => Promise<Uint8Array>) => {
    setStatus('busy');
    setOutputBytes(null);
    setErrorMessage(null);
    setIsSaved(false);

    const message = tool ? getOperationMessage(tool.id, stagedFiles.length) : 'Processing PDF…';

    try {
      const result = await runWithProcessing(message, (signal) => runner(signal));
      setOutputBytes(result);
      setStatus('done');
    } catch (err) {
      console.error('PDF tool processing failed:', err);
      const isCancelled =
        err instanceof Error &&
        (err.name === 'AbortError' ||
          err.name === 'RenderingCancelledException' ||
          err.message.toLowerCase().includes('cancel') ||
          err.message.toLowerCase().includes('aborted'));
      if (!isCancelled) {
        setErrorMessage(err instanceof Error ? err.message : 'Processing failed');
      }
      setStatus('idle');
    }
  };

  const handleDownload = async () => {
    if (!outputBytes || isSavingRef.current) return;
    isSavingRef.current = true;
    try {
      const mimeType = isZipOutput
        ? 'application/zip'
        : outputExtension === '.txt'
        ? 'text/plain;charset=utf-8'
        : outputExtension === '.png'
        ? 'image/png'
        : outputExtension === '.jpg' || outputExtension === '.jpeg'
        ? 'image/jpeg'
        : 'application/pdf';

      const res = await platform.saveFile?.(
        outputBytes,
        finalFileName,
        mimeType
      );
      if (res && res.saved === false) {
        if (res.outcome === 'failed_recovery_available' && res.recovery) {
          saveRecovery?.attachRetrySave?.(() => handleDownload());
        } else if (res.outcome === 'failed_original_intact') {
          showToast(res.message || 'Replacement did not finish; original file remains intact.', 4000);
        }
        return;
      }
      const savedName = (res && res.fileName) || finalFileName;
      setIsSaved(true);
      showToast(res?.displayPath ? `Saved ${savedName} to ${res.displayPath}` : `Saved ${savedName}`);
    } catch (err) {
      console.error('Failed to save file:', err);
      const message = err instanceof Error && err.message.trim() ? err.message : 'Failed to save file';
      showToast(message);
    } finally {
      isSavingRef.current = false;
    }
  };

  const platformType = getPlatformType();

  const handleViewPdf = () => {
    if (!outputBytes) return;

    if (platformType === 'web') {
      const opened = openPdfInNewTab(outputBytes, finalFileName);
      if (!opened) {
        showToast('Pop-up was blocked. Please allow pop-ups for this site, or use Save PDF.');
      }
    } else {
      loadFile({
        name: finalFileName,
        bytes: outputBytes,
      });
      const target = resolveViewerNavigationTarget(
        location.pathname,
        location.search,
        typeof window !== 'undefined' ? window.location.search : '',
      );
      if (target) {
        navigate(target);
      }
    }
  };

  const otherTools = TOOLS.filter((t) => t.id !== tool.id).slice(0, 8);

  const imageEdits =
    (extraState.imageEdits as Record<
      string,
      { rotation?: number; crop?: NormalizedRect }
    >) || {};

  const handleRotateImage = (index: number) => {
    const file = stagedFiles[index];
    if (!file) return;
    const current = imageEdits[file.id] || { rotation: 0 };
    const updated = {
      ...imageEdits,
      [file.id]: {
        ...current,
        rotation: (((current.rotation || 0) + 90) % 360),
      },
    };
    handleExtraStateChange('imageEdits', updated);
  };

  const handleCropImage = (index: number, crop: NormalizedRect | null) => {
    const file = stagedFiles[index];
    if (!file) return;
    const current = imageEdits[file.id] || { rotation: 0 };
    const updated = {
      ...imageEdits,
      [file.id]: {
        ...current,
        crop: crop ?? undefined,
      },
    };
    handleExtraStateChange('imageEdits', updated);
  };

  const mainToolContent = (
    <>
      {previewIndex !== null && (
        <Suspense fallback={null}>
          <ImagePreviewModal
            files={stagedFiles}
            currentIndex={previewIndex ?? 0}
            isOpen={previewIndex !== null}
            imageEdits={imageEdits}
            onRotate={handleRotateImage}
            onCrop={handleCropImage}
            onClose={() => setPreviewIndex(null)}
            onNavigate={(idx) => setPreviewIndex(idx)}
          />
        </Suspense>
      )}

      <ToolStatusCards
        status={status}
        errorMessage={errorMessage}
        onClearError={() => setStatus('idle')}
      />

      {status === 'done' && outputBytes && (
        <ToolResultCard
          tool={tool}
          stagedFiles={stagedFiles}
          outputBytes={outputBytes}
          extraState={extraState}
          customFileName={customFileName}
          onCustomFileNameChange={setCustomFileName}
          defaultBaseName={defaultBaseName}
          outputExtension={outputExtension}
          isSaved={isSaved}
          isZipOutput={isZipOutput}
          platformType={platformType}
          onDownload={() => void handleDownload()}
          onViewPdf={() => void handleViewPdf()}
          onStartOver={() => {
            setStatus('idle');
            setOutputBytes(null);
          }}
          onClearFiles={() => {
            setStagedFiles([]);
            setStatus('idle');
            setOutputBytes(null);
            setErrorMessage(null);
            setIsSaved(false);
            setExtraState({});
            setCustomFileName('');
            setPreviewIndex(null);
          }}
        />
      )}

      {status === 'idle' && stagedFiles.length === 0 && !isDirectInputTool && (
        <DropZone
          title={tool.name}
          subtitle={tool.description}
          multiple={!isSingleFileTool}
          accept={acceptTypes}
          onFilesSelectedStart={handleFilesSelectedStart}
          onFilesSelected={handleFilesAdded}
          onMultipleRejected={() => {
            showToast(`${tool.name} accepts only one PDF at a time. Please select a single file.`);
          }}
          onFileRejected={(message) => {
            showToast(message);
          }}
        />
      )}

      {status !== 'done' && (stagedFiles.length > 0 || isDirectInputTool) && (
        <div className="tp">
          {stagedFiles.length > 0 && !isDirectInputTool && (
            <div className="tp-staged">
              <StagedFileList
                toolId={tool.id}
                stagedFiles={stagedFiles}
                draggedIndex={draggedIndex}
                dragOver={dragOver}
                imageEdits={imageEdits}
                onRotateFile={tool.fileType === 'img' ? handleRotateImage : undefined}
                onDragStart={handleDragStart}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onDragEnd={handleDragEnd}
                onTouchStartGrip={handleTouchStartGrip}
                onTouchMoveGrip={handleTouchMoveGrip}
                onTouchEndGrip={handleTouchEndGrip}
                onGripKeyDown={handleGripKeyDown}
                onPreviewImage={setPreviewIndex}
                onMoveFile={handleMoveFile}
                onRemoveFile={handleRemoveFile}
              />

              {!isSingleFileTool && (
                <DropZone
                  title="Add more files"
                  subtitle="Choose additional files"
                  ctaText="Add"
                  multiple={true}
                  accept={acceptTypes}
                  onFilesSelectedStart={handleFilesSelectedStart}
                  onFilesSelected={handleFilesAdded}
                  onFileRejected={(message) => {
                    showToast(message);
                  }}
                  className="add"
                />
              )}
            </div>
          )}

          <Suspense fallback={<div className="card opts"><div className="spin" /></div>}>
            {ToolComponent &&
              createElement(ToolComponent, {
                tool,
                stagedFiles,
                onFilesChange: setStagedFiles,
                optionsState,
                onOptionsChange: setOptionsState,
                onExecute: handleExecuteRunner,
                isProcessing: status === 'busy',
                extraState,
                onExtraStateChange: handleExtraStateChange,
                outputBaseName: customFileName,
                onOutputBaseNameChange: setCustomFileName,
                defaultBaseName,
                outputExtension,
              })}
          </Suspense>
        </div>
      )}
    </>
  );

  if (shell === 'web') {
    return (
      <ToolWebLayout
        toolName={tool.name}
        otherTools={otherTools}
        onComingSoonClick={(e: ReactMouseEvent) => {
          e.preventDefault();
          showToast('Coming soon');
        }}
      >
        {mainToolContent}
      </ToolWebLayout>
    );
  }

  return <div className="cnt">{mainToolContent}</div>;
}
