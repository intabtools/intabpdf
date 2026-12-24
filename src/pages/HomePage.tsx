import type { MouseEvent, ReactNode } from 'react';
import { Check, Code2, Download, Lock } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import DropZone from '../components/DropZone';
import { ScanDocumentFab } from '../components/ScanDocumentFab';
import ToolIcon from '../components/ToolIcon';
import { useScanDocument, isAndroidScannerSupported } from '../hooks/useScanDocument';
import { useShell } from '../hooks/useShell';
import { useToast } from '../hooks/useToast';
import { useViewer } from '../hooks/useViewer';
import { getDestinationLabel, useWebToolNavigation } from '../components/webToolNavigationDef';
import { resolveViewerNavigationTarget } from '../viewer/viewerContextDef';
import { getPlatformType, openPdfInNewTab } from '../platform';
import { EDITOR_ENABLED } from '../config/features';
import type { OpenedFile } from '../platform';
import { TOOL_CATEGORIES, getToolsByCategory, isToolImplemented } from '../tools/registry';

export default function HomePage(): ReactNode {
  const location = useLocation();
  const navigate = useNavigate();
  const { loadFile, setIsLoading } = useViewer();
  const { shell } = useShell();
  const { showToast } = useToast();
  const { isScanning, launchScanner } = useScanDocument();
  const webNav = useWebToolNavigation();

  const navigateToViewerRoute = () => {
    const target = resolveViewerNavigationTarget(
      location.pathname,
      location.search,
      typeof window !== 'undefined' ? window.location.search : '',
    );
    if (target) {
      navigate(target);
    }
  };

  const handleToolClick = (e: MouseEvent, toolId: string) => {
    if (!isToolImplemented(toolId)) {
      e.preventDefault();
      showToast('Coming soon: tool is under development');
      return;
    }
    if (
      webNav.enabled &&
      e.button === 0 &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.shiftKey &&
      !e.altKey
    ) {
      const path = `/tool/${toolId}`;
      if (webNav.navigateToTool(path, getDestinationLabel(path))) {
        e.preventDefault();
      }
    }
  };

  const handleEditorCardClick = (e: MouseEvent) => {
    if (
      webNav.enabled &&
      e.button === 0 &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.shiftKey &&
      !e.altKey
    ) {
      if (webNav.navigateToTool('/editor', 'PDF Editor')) {
        e.preventDefault();
      }
    }
  };

  const handleFilesSelected = (files: OpenedFile[]) => {
    if (files.length > 0) {
      if (getPlatformType() === 'web') {
        const opened = openPdfInNewTab(files[0].bytes, files[0].name);
        if (!opened) {
          showToast('Pop-up was blocked. Please allow pop-ups for this site.', undefined, 'warning');
        }
        setIsLoading(false);
      } else {
        loadFile(files[0]);
        navigateToViewerRoute();
      }
    } else {
      setIsLoading(false);
    }
  };

  if (shell === 'web') {
    return (
      <div className="wp">
        {/* Web Hero Section */}
        <section className="hero">
          <div>
            <h1>PDF tools that never leave your device</h1>
            <p className="sub2">
              Merge, split, compress and sign PDFs in your browser. No uploads and no account.
            </p>
            <div className="pills">
              <span>
                <Check size={14} strokeWidth={2.5} />
                No uploads
              </span>
              <span>
                <Check size={14} strokeWidth={2.5} />
                No account
              </span>
              <span>
                <Check size={14} strokeWidth={2.5} />
                No ads
              </span>
              <span>
                <Check size={14} strokeWidth={2.5} />
                Open source
              </span>
            </div>
          </div>
        </section>

        {/* All Tools Catalog */}
        <h2 className="wsec">All tools</h2>
        <p className="wsub">Pick a tool, add your files, save the result.</p>

        {TOOL_CATEGORIES.map((category) => {
          const tools = getToolsByCategory(category);
          return (
            <div key={category}>
              <h3 className="wgl">{category}</h3>
              <div className="wgrid">
                {EDITOR_ENABLED && category === 'Sign and convert' && (() => {
                  const isPending = webNav.enabled && webNav.pending?.path === '/editor';
                  const showSpinner = isPending && webNav.pending?.stage === 'spinner';
                  return (
                    <Link
                      to="/editor"
                      onClick={handleEditorCardClick}
                      className={`tc${isPending ? ' tc-pending' : ''}`}
                      aria-busy={isPending || undefined}
                      aria-label="PDF Editor: Add text boxes, shapes and drawings locally"
                    >
                      <span className="tci">
                        {showSpinner ? (
                          <span className="tc-spinner" aria-hidden="true" />
                        ) : (
                          <ToolIcon name="pen" size={22} />
                        )}
                      </span>
                      <span className="tc-copy-stack">
                        <span className={showSpinner ? 'tc-copy-hidden' : undefined} aria-hidden={showSpinner || undefined}>
                          <b>PDF Editor</b>
                          <small>Add text boxes, shapes and drawings locally</small>
                        </span>
                        {showSpinner && (
                          <span className="tc-copy-opening">
                            <b>PDF Editor</b>
                            <small>Opening PDF Editor…</small>
                          </span>
                        )}
                      </span>
                    </Link>
                  );
                })()}
                {tools.map((tool) => {
                  const path = `/tool/${tool.id}`;
                  const label = getDestinationLabel(path);
                  const isPending = webNav.enabled && webNav.pending?.path === path;
                  const showSpinner = isPending && webNav.pending?.stage === 'spinner';
                  return (
                    <Link
                      key={tool.id}
                      to={path}
                      onClick={(e) => handleToolClick(e, tool.id)}
                      className={`tc${isPending ? ' tc-pending' : ''}`}
                      aria-busy={isPending || undefined}
                      aria-label={`${tool.name}: ${tool.description}`}
                    >
                      <span className="tci">
                        {showSpinner ? (
                          <span className="tc-spinner" aria-hidden="true" />
                        ) : (
                          <ToolIcon name={tool.icon} size={22} />
                        )}
                      </span>
                      <span className="tc-copy-stack">
                        <span className={showSpinner ? 'tc-copy-hidden' : undefined} aria-hidden={showSpinner || undefined}>
                          <b>{tool.name}</b>
                          <small>{tool.description}</small>
                          {tool.availability === 'coming-soon' && (
                            <span className="badge-cs">Coming soon</span>
                          )}
                        </span>
                        {showSpinner && (
                          <span className="tc-copy-opening">
                            <b>{tool.name}</b>
                            <small>Opening {label}…</small>
                          </span>
                        )}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}

        {/* Feature Highlights */}
        <div className="feat">
          <div>
            <span className="tci">
              <Lock size={22} />
            </span>
            <b>Stays on your device</b>
            <p>Files are processed in your browser. Nothing is uploaded to any server.</p>
          </div>
          <div>
            <span className="tci">
              <Code2 size={22} />
            </span>
            <b>Open source</b>
            <p>MIT licensed. Inspect every line of code on GitHub.</p>
          </div>
          <div>
            <span className="tci">
              <Check size={22} />
            </span>
            <b>Free and ad-free</b>
            <p>No account, no tracking, no subscription, and no sign-up required.</p>
          </div>
        </div>

        {/* Prefer an app download card */}
        <section className="dl wide">
          <div>
            <h2>Prefer an app?</h2>
            <p>Get InTab PDF for offline use on Windows, Linux or Android.</p>
          </div>
          <div className="dlb">
            <a
              href="https://github.com/intabtools/intabpdf/releases"
              target="_blank"
              rel="noopener noreferrer"
              className="cta o"
            >
              <Download size={16} />
              <span>Android APK</span>
            </a>
            <a
              href="https://github.com/intabtools/intabpdf/releases"
              target="_blank"
              rel="noopener noreferrer"
              className="cta o"
            >
              <Download size={16} />
              <span>Windows installer</span>
            </a>
            <a
              href="https://github.com/intabtools/intabpdf/releases"
              target="_blank"
              rel="noopener noreferrer"
              className="cta o"
            >
              <Download size={16} />
              <span>Linux</span>
            </a>
          </div>
        </section>
      </div>
    );
  }

  // App Shell Layout (Desktop Electron, Android, Tablet)
  const platform = getPlatformType();
  const isMobilePlatform = platform === 'android';
  const showAndroidScanner = isAndroidScannerSupported(platform);

  return (
    <div className={showAndroidScanner ? 'cnt cnt-with-scan-fab' : 'cnt'}>
      <DropZone
        title="Open PDF files"
        subtitle={isMobilePlatform ? 'Tap to select files from device' : 'Choose files or drop them here.'}
        ctaText="Choose files"
        accept="application/pdf,.pdf"
        multiple={false}
        onFilesSelectedStart={() => {
          setIsLoading(true);
          navigateToViewerRoute();
        }}
        onFilesSelected={handleFilesSelected}
        onFileRejected={(message) => {
          showToast(message, undefined, 'warning');
        }}
      />

      {TOOL_CATEGORIES.map((category) => {
        const categoryTools = getToolsByCategory(category);
        return (
          <section key={category}>
            <h2 className="sec">{category}</h2>
            <div className="idx">
              <div className="grid">
                {showAndroidScanner && category === 'Create' && (
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={() => {
                      void launchScanner();
                    }}
                    className="cell"
                    aria-label="Scan Document: Turn paper pages into a PDF"
                  >
                    <ToolIcon name="scan" size={24} />
                    <span>
                      <b>Scan Document</b>
                      <small>Turn paper pages into a PDF</small>
                    </span>
                  </button>
                )}
                {EDITOR_ENABLED && category === 'Sign and convert' && (
                  <Link
                    to="/editor"
                    className="cell"
                    aria-label="PDF Editor: Add text boxes, shapes and drawings locally"
                  >
                    <ToolIcon name="pen" size={24} />
                    <span>
                      <b>PDF Editor</b>
                      <small>Add text boxes, shapes and drawings locally</small>
                    </span>
                  </Link>
                )}
                {categoryTools.map((tool) => (
                  <Link
                    key={tool.id}
                    to={`/tool/${tool.id}`}
                    onClick={(e) => handleToolClick(e, tool.id)}
                    className="cell"
                    aria-label={`${tool.name}: ${tool.description}`}
                  >
                    <ToolIcon name={tool.icon} size={24} />
                    <span>
                      <b>{tool.name}</b>
                      <small>{tool.description}</small>
                      {tool.availability === 'coming-soon' && (
                        <span className="badge-cs">Coming soon</span>
                      )}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          </section>
        );
      })}

      <ScanDocumentFab
        isScanning={isScanning}
        onScan={() => {
          void launchScanner();
        }}
        platform={platform}
      />
    </div>
  );
}
