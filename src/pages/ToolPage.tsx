// Screen component for staging files, executing operations, and downloading results for PDF tools.
import { Suspense, createElement, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useBlocker, useNavigate, useParams } from 'react-router-dom';
import DropZone, { type ReadFailure } from '../components/DropZone';
import ToolIcon from '../components/ToolIcon';
import ModalDialog from '../components/ModalDialog';
import type { Blocker } from 'react-router-dom';

const ImagePreviewModal = lazy(() => import('../components/ImagePreviewModal'));
import { useShell } from '../hooks/useShell';
import { useToast } from '../hooks/useToast';
import { useViewer } from '../hooks/useViewer';
import { useProcessing } from '../hooks/useProcessing';
import { getPlatformType, openPdfInNewTab, platform } from '../platform';
import { useDocumentTitle } from '../platform/useDocumentTitle';
import { sharePdfDocument } from '../platform/share';
import {
  getImportLoadingDescriptor,
  getLoadingOperationDescriptor,
  type LoadingProgress,
} from '../components/loadingOperations';
import { useSaveRecovery } from '../hooks/useSaveRecovery';
import type { OpenedFile } from '../platform';
import {
  getDefaultOutputBaseName,
  getOutputExtension,
  sanitizeOutputFileName,
} from '../tools/filename';
import { TOOLS, getToolById, getToolComponent, isToolImplemented } from '../tools/registry';
import type { StagedFile, ToolComponentProps } from '../tools/types';
import type { NormalizedRect } from '../tools/modules/imagesToPdf/imageFilters';
import StagedFileList from './tool/StagedFileList';
import ToolMissingState from './tool/ToolMissingState';
import ToolResultCard from './tool/ToolResultCard';
import ToolStatusCards from './tool/ToolStatusCards';
import { toolGuides } from '../web/toolGuides';
import { toolCopy } from '../web/pages';
import ToolWebLayout from './tool/ToolWebLayout';
import { useFileReorder } from './tool/useFileReorder';

function ToolOptions(props: ToolComponentProps) {
  const Component = getToolComponent(props.tool);
  return Component ? createElement(Component, props) : null;
}

export default function ToolPage(): ReactNode {
  const { toolId } = useParams<{ toolId: string }>();
  const navigate = useNavigate();
  const { loadFile } = useViewer();
  const { shell } = useShell();
  const { showToast } = useToast();
  const { startProcessing, stopProcessing, runWithProcessing } = useProcessing();
  const saveRecovery = useSaveRecovery();
  const activeImportReqRef = useRef<number | null>(null);
  const isSavingRef = useRef(false);
  const isSharingRef = useRef(false);
  const activeOperation = useRef<AbortController | null>(null);
  const returnFocusTarget = useRef<HTMLElement | null>(null);
  const departing = useRef(false);
  const currentBlocker = useRef<Blocker | null>(null);
  const dismissHistoryPrompt = useRef(false);
  const stayButton = useRef<HTMLButtonElement>(null);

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
  const [hasDraft, setHasDraft] = useState(false);
  const [importStage, setImportStage] = useState<'selection' | 'preparation' | null>(null);
  const [readFailure, setReadFailure] = useState<ReadFailure | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [viewerRequested, setViewerRequested] = useState(false);

  useLayoutEffect(() => {
    if (status !== 'idle' || errorMessage) return;
    const target = returnFocusTarget.current;
    returnFocusTarget.current = null;
    if (target?.isConnected && !departing.current) target.focus();
  }, [status, errorMessage]);

  const busy = status === 'busy' || importStage !== null;
  const unsavedResult = outputBytes !== null && !isSaved;
  const shouldConfirm = busy || unsavedResult || stagedFiles.length > 0 || hasDraft ||
    (isDirectInputTool && customFileName.trim().length > 0);
  const blocker = useBlocker(({ currentLocation, nextLocation, historyAction }) => {
    if (departing.current || !shouldConfirm || currentLocation.pathname === nextLocation.pathname) {
      return false;
    }
    const pending = currentBlocker.current;
    if (historyAction === 'POP' && (pending?.state === 'blocked' || viewerRequested)) {
      dismissHistoryPrompt.current = true;
    }
    return true;
  });
  useEffect(() => {
    currentBlocker.current = blocker;
    if (blocker.state === 'blocked' && dismissHistoryPrompt.current) {
      dismissHistoryPrompt.current = false;
      blocker.reset();
      setViewerRequested(false);
    }
  }, [blocker]);
  useEffect(() => () => {
    if (activeImportReqRef.current !== null) {
      stopProcessing(activeImportReqRef.current);
      activeImportReqRef.current = null;
    }
  }, [stopProcessing]);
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

  const combine = tool?.id === 'combine-pages';
  const sourceName = stagedFiles.length > 1 ? 'Untitled composition' : stagedFiles[0]?.name;
  useDocumentTitle(
    combine ? 'combine-pages' : undefined,
    outputBytes ? finalFileName : sourceName ?? '',
    outputBytes ? unsavedResult : hasDraft,
    !!outputBytes,
  );

  // Keep the same import request through Combine inspection and PDF.js preparation.
  // Unlocking, retrying and reopening a result can also start preparation without a file read.
  const handlePreparationChange = useCallback((preparing: boolean) => {
    if (departing.current) return;
    if (preparing) {
      if (activeImportReqRef.current !== null) return;
      activeImportReqRef.current = startProcessing({ ...getImportLoadingDescriptor(false, 1), immediate: true });
    } else if (activeImportReqRef.current !== null) {
      stopProcessing(activeImportReqRef.current);
      activeImportReqRef.current = null;
    }
    setImportStage(preparing ? 'preparation' : null);
  }, [startProcessing, stopProcessing]);

  const handleExtraStateChange = useCallback((key: string, value: unknown) => {
    setExtraState((prev) => ({ ...prev, [key]: value }));
  }, []);


  useEffect(() => {
    if (tool && !isImplemented) {
      showToast('Coming soon');
    }
  }, [tool, isImplemented, showToast]);

  if (!tool || !isImplemented) {
    return <ToolMissingState tool={tool} onNavigateHome={() => navigate('/')} />;
  }

  const handleFilesSelectedStart = (files: FileList | File[]) => {
    if (activeOperation.current || activeImportReqRef.current !== null || departing.current) return false as const;
    const isImageTool = tool?.id === 'images-to-pdf' || tool?.fileType === 'img';
    const id = startProcessing({
      ...getImportLoadingDescriptor(isImageTool, files.length),
      immediate: tool.id === 'combine-pages',
    });
    activeImportReqRef.current = id;
    setImportStage('selection');
    return id;
  };

  const handleFilesAdded = (files: OpenedFile[], id?: number, failure?: ReadFailure) => {
    if (id === undefined || id !== activeImportReqRef.current || departing.current) return;
    if (tool.id !== 'combine-pages' || failure || files.length !== 1 || activeOperation.current) {
      handlePreparationChange(false);
    }
    if (failure) {
      setReadFailure(failure);
      if (files.length === 0 || isSingleFileTool || activeOperation.current) return;
    }
    if (files.length === 0 || activeOperation.current) return;
    if (isSingleFileTool && files.length > 1) {
      showToast(`${tool?.name || 'This tool'} accepts only one PDF at a time. Please select a single file.`, undefined, 'warning');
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

  const handleExecuteRunner = async (
    runner: (
      signal: AbortSignal,
      updateMessage?: (message: string) => void,
      updateProgress?: (progress: LoadingProgress | null) => void,
    ) => Promise<Uint8Array>,
    onFailure?: (error: unknown) => void,
    destination?: 'save' | ((bytes: Uint8Array) => void),
  ) => {
    if (readFailure || activeOperation.current || activeImportReqRef.current !== null || departing.current) return;
    const initiatingControl = document.activeElement;
    const controller = new AbortController();
    activeOperation.current = controller;
    setStatus('busy');
    setOutputBytes(null);
    setErrorMessage(null);
    setIsSaved(false);

    const descriptor = getLoadingOperationDescriptor(tool.id, stagedFiles.length);

    try {
      const result = await runWithProcessing(descriptor, runner, controller);
      if (departing.current) return;
      if (controller.signal.aborted) {
        setStatus('idle');
        return;
      }
      if (typeof destination === 'function') {
        destination(result);
        setStatus('idle');
        return;
      }
      const showResult = () => {
        setOutputBytes(result);
        setStatus('done');
      };
      // Electron can finish a local download before the next React commit.
      // Publish the result's native title first so the save belongs to it.
      if (combine && destination === 'save' && window.intab?.setDocumentState) flushSync(showResult);
      else showResult();
      if (destination === 'save') void handleDownload(result);
    } catch (err) {
      if (departing.current) return;
      // Batch diagnostics include local filenames. Keep them out of logs.
      const isCancelled =
        controller.signal.aborted ||
        (err instanceof Error && (err.name === 'AbortError' ||
          err.name === 'RenderingCancelledException' || err.message === 'Conversion cancelled'));
      if (initiatingControl instanceof HTMLElement) {
        returnFocusTarget.current = initiatingControl;
      }
      if (!isCancelled && onFailure) {
        onFailure(err);
      } else if (!isCancelled) {
        const reason = err instanceof Error ? err.message : 'Processing failed';
        const position = tool.id === 'merge' && /^File (\d+) — /.exec(reason);
        const file = position ? stagedFiles[Number(position[1]) - 1] : undefined;
        setErrorMessage(file ? `${file.name} — ${reason}` : reason);
      }
      setStatus('idle');
    } finally {
      activeOperation.current = null;
    }
  };

  const handleDownload = async (data = outputBytes) => {
    if (!data || isSavingRef.current) return;
    isSavingRef.current = true;
    const retryMessage = 'Could not save the PDF. Check folder access and free space, then try again.';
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
        data,
        finalFileName,
        mimeType
      );
      if (res && res.saved === false) {
        if (res.outcome === 'failed_recovery_available' && res.recovery) {
          saveRecovery?.attachRetrySave?.(() => handleDownload(data));
        } else if (res.outcome === 'failed_original_intact') {
          const message = res.originalIntact
            ? 'Save failed. The original file is unchanged. Check folder access and try again.'
            : retryMessage;
          showToast(combine ? message : res.message || 'Replacement did not finish; original file remains intact.', 4000, 'warning');
        }
        return;
      }
      const savedName = (res && res.fileName) || finalFileName;
      const confirmed = res?.saved === true && (res.outcome === 'saved' || res.outcome === 'replaced');
      setIsSaved(confirmed);
      showToast(confirmed
        ? res.displayPath ? `Saved ${savedName} to ${res.displayPath}` : `Saved ${savedName}`
        : `Download started for ${savedName}`, undefined, confirmed ? 'success' : 'neutral');
    } catch (err) {
      console.error('Failed to save file.');
      const message = err instanceof Error && err.message.trim() ? err.message : 'Failed to save file';
      showToast(combine ? retryMessage : message, undefined, 'error');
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
        showToast('Pop-up was blocked. Please allow pop-ups for this site, or use Save PDF.', undefined, 'warning');
      }
    } else {
      if (shouldConfirm) {
        setViewerRequested(true);
      } else {
        loadFile({ name: finalFileName, bytes: outputBytes });
      }
    }
  };

  const handleSharePdf = async () => {
    if (
      platformType !== 'android' ||
      !outputBytes ||
      isZipOutput ||
      outputExtension !== '.pdf' ||
      isSharingRef.current
    ) {
      return;
    }
    isSharingRef.current = true;
    setIsSharing(true);
    try {
      const outcome = await sharePdfDocument({
        fileName: finalFileName,
        bytes: outputBytes,
      });
      if (outcome.status !== 'canceled' && outcome.status !== 'shared') {
        showToast(outcome.message, undefined, outcome.ok ? 'info' : 'error');
      }
    } catch (err) {
      console.error('Failed to share output PDF.');
      const message =
        err instanceof Error && err.message.trim() ? err.message : 'Failed to share PDF.';
      showToast(message, undefined, 'error');
    } finally {
      isSharingRef.current = false;
      setIsSharing(false);
    }
  };

  const stayHere = () => {
    blocker.reset?.();
    setViewerRequested(false);
  };

  const leaveTool = () => {
    departing.current = true;
    activeOperation.current?.abort();
    if (activeImportReqRef.current !== null) {
      stopProcessing(activeImportReqRef.current);
      activeImportReqRef.current = null;
    }
    if (blocker.state === 'blocked') {
      blocker.proceed();
    } else if (viewerRequested && outputBytes) {
      loadFile({ name: finalFileName, bytes: outputBytes });
    }
  };

  const copy = import.meta.env.MODE !== 'desktop' && import.meta.env.MODE !== 'android' &&
    shell === 'web' ? toolCopy[tool.id] : undefined;
  const otherTools = TOOLS.filter((t) => t.id !== tool.id && isToolImplemented(t.id))
    .sort((a, b) => Number(b.category === tool.category) - Number(a.category === tool.category))
    .slice(0, 8);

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

  const showPicker = !stagedFiles.length || (combine && importStage === 'selection');
  const mainToolContent = (
    <>
      <ModalDialog
        isOpen={!!readFailure}
        onClose={() => setReadFailure(null)}
        title={(readFailure?.importedCount ?? 0) > 0 ? 'Some files could not be added' : 'Could not add files'}
        description={
          <>
            <p>
              {(readFailure?.importedCount ?? 0) > 0
                ? `Added ${readFailure?.importedCount} ${readFailure?.importedCount === 1 ? 'file' : 'files'}. ${readFailure?.names.length} could not be read and ${readFailure?.names.length === 1 ? 'was' : 'were'} skipped.`
                : 'No files from this selection were added. These files could not be read.'}
            </p>
            <ul style={{ overflowWrap: 'anywhere', maxHeight: '30vh', overflowY: 'auto', marginTop: '8px' }}>
              {(readFailure?.details ?? readFailure?.names.map((name) => ({ name, reason: '' })))?.map((item, i) => (
                <li key={i}>
                  <bdi>{item.name}</bdi>
                  {item.reason ? ` — ${item.reason}` : ''}
                </li>
              ))}
            </ul>
          </>
        }
        dismissOnBackdrop={false}
        showCloseButton={false}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
          <button type="button" className="btn btn-secondary" onClick={() => setReadFailure(null)}>
            {(readFailure?.importedCount ?? 0) > 0 ? 'Keep added files' : 'Cancel import'}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => {
            setReadFailure(null);
            readFailure?.retry();
          }}>
            {(readFailure?.importedCount ?? 0) > 0 ? 'Retry failed files' : 'Try again'}
          </button>
        </div>
      </ModalDialog>
      <ModalDialog
        isOpen={blocker.state === 'blocked' || viewerRequested}
        onClose={stayHere}
        title={busy ? 'Cancel processing and leave?' : 'Leave this tool?'}
        description={busy
          ? 'An operation is currently in progress. Leaving will cancel processing and discard your current work.'
          : unsavedResult
            ? 'Your generated result has not been saved. Leaving will discard your current work.'
            : isDirectInputTool
              ? 'Your text and settings will be lost if you leave this tool.'
              : 'Your selected files and settings will be lost if you leave this tool.'}
        initialFocusRef={stayButton}
        showCloseButton={false}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'flex-end' }}>
          <button ref={stayButton} type="button" className="btn btn-secondary" onClick={stayHere}>
            Stay here
          </button>
          <button type="button" className="btn btn-danger" onClick={leaveTool}>
            {busy ? 'Cancel and leave' : 'Leave tool'}
          </button>
        </div>
      </ModalDialog>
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

      {/* Combine keeps its preview in place under the shared processing overlay. */}
      <ToolStatusCards
        status={tool.id === 'combine-pages' && status === 'busy' ? 'idle' : status}
        errorMessage={errorMessage}
        onClearError={() => setErrorMessage(null)}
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
          onSharePdf={
            platformType === 'android' && !isZipOutput && outputExtension === '.pdf'
              ? () => void handleSharePdf()
              : undefined
          }
          isSharing={isSharing}
          onStartOver={() => {
            setStatus('idle');
            setOutputBytes(null);
          }}
          onClearFiles={() => {
            setStagedFiles([]);
            setHasDraft(false);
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

      {status === 'idle' && showPicker && !isDirectInputTool && (
        <DropZone
          className="tool-file-picker"
          artwork={<ToolIcon name={tool.icon} size={56} />}
          showDropHint
          ctaText={tool.fileType === 'img' ? 'Choose images' : isSingleFileTool ? 'Choose a PDF' : 'Choose PDFs'}
          title={tool.name}
          subtitle={copy?.hint ?? tool.description}
          multiple={!isSingleFileTool}
          accept={acceptTypes}
          onFilesSelectedStart={handleFilesSelectedStart}
          onFilesSelected={handleFilesAdded}
          onMultipleRejected={() => {
            showToast(`${tool.name} accepts only one PDF at a time. Please select a single file.`, undefined, 'warning');
          }}
          onFileRejected={(message) => {
            showToast(message, undefined, 'warning');
          }}
        />
      )}

      {status !== 'done' && (stagedFiles.length > 0 || isDirectInputTool) && (
        <div className="tp">
          {stagedFiles.length > 0 && !isDirectInputTool && !(combine && importStage) && (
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
                    showToast(message, undefined, 'warning');
                  }}
                  className="add"
                />
              )}
            </div>
          )}

          <Suspense fallback={combine ? null : <div className="card opts"><div className="spin" /></div>}>
            <ToolOptions
              tool={tool}
              stagedFiles={stagedFiles}
              onFilesChange={setStagedFiles}
              optionsState={optionsState}
              onOptionsChange={setOptionsState}
              onExecute={handleExecuteRunner}
              onPreparationChange={combine ? handlePreparationChange : undefined}
              onDraftChange={setHasDraft}
              isProcessing={status === 'busy'}
              extraState={extraState}
              onExtraStateChange={handleExtraStateChange}
              outputBaseName={customFileName}
              onOutputBaseNameChange={setCustomFileName}
              defaultBaseName={defaultBaseName}
              outputExtension={outputExtension}
            />
          </Suspense>
        </div>
      )}
    </>
  );

  if (shell === 'web') {
    return (
      <ToolWebLayout
        toolName={copy?.heading ?? tool.name}
        guide={copy && status === 'idle' && !stagedFiles.length && !hasDraft ? toolGuides[tool.id] : undefined}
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
