// Top document workspace header for the PDF viewer.
import { useWorkspaceMenu } from '../hooks/useWorkspaceMenu';
import { useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import {
  ArrowLeft,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Lock,
  LockOpen,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  MoreVertical,
  PenLine,
  Printer,
  Plus,
  RotateCcw,
  RotateCw,
  Search,
  Share2,
  Sun,
} from 'lucide-react';
import { getPlatformType } from '../platform';
import type { PdfDocument } from './renderPage';
import type { ViewRotation } from './types';
import ThumbnailPanelIcon from './ThumbnailPanelIcon';
import ViewerPageNavigation from './ViewerPageNavigation';

interface ViewerToolbarProps {
  pdfDoc: PdfDocument | null;
  fileName?: string;
  isLoading: boolean;
  onOpenClick: () => void;
  onOpenPalette: () => void;
  onCloseDocument: () => void;
  onSaveCopy?: () => void;
  onEditPdf?: () => void;
  viewRotation?: ViewRotation;
  onRotateViewCw?: () => void;
  onRotateViewCcw?: () => void;
  isDark?: boolean;
  onToggleTheme?: () => void;
  showThumbnails: boolean;
  usesThumbnailDrawer?: boolean;
  mobileThumbnailsOpen?: boolean;
  onToggleThumbnails: () => void;
  currentPage: number;
  numPages: number;
  onJumpToPage: (page: number) => void;
  isEditingPage: boolean;
  setIsEditingPage: (editing: boolean) => void;
  pageInputRef: RefObject<HTMLInputElement | null>;
  pageInputValue: string;
  setPageInputValue: (value: string) => void;
  onPageJumpSubmit: () => void;
  onStartPageEdit: () => void;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  isFitToWidth: boolean;
  fitScale: number;
  onToggleFitOrZoom: () => void;
  isSearchOpen: boolean;
  onToggleSearch: () => void;
  onPrint?: () => void;
  onSharePdf?: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  autoHideControls: boolean;
  onToggleAutoHide: () => void;
  isDistractionFree: boolean;
  onToggleDistractionFree: () => void;
}

export default function ViewerToolbar({
  pdfDoc,
  fileName = '',
  isLoading,
  onOpenClick,
  onOpenPalette,
  onCloseDocument,
  onSaveCopy,
  onEditPdf,
  viewRotation = 0,
  onRotateViewCw,
  onRotateViewCcw,
  isDark = false,
  onToggleTheme,
  showThumbnails,
  usesThumbnailDrawer = false,
  mobileThumbnailsOpen = false,
  onToggleThumbnails,
  currentPage,
  numPages,
  onJumpToPage,
  isEditingPage,
  setIsEditingPage,
  pageInputRef,
  pageInputValue,
  setPageInputValue,
  onPageJumpSubmit,
  onStartPageEdit,
  zoom,
  onZoomIn,
  onZoomOut,
  isFitToWidth,
  fitScale,
  onToggleFitOrZoom,
  isSearchOpen,
  onToggleSearch,
  onPrint,
  onSharePdf,
  isFullscreen,
  onToggleFullscreen,
  autoHideControls,
  onToggleAutoHide,
  isDistractionFree,
  onToggleDistractionFree,
}: ViewerToolbarProps): ReactNode {
  const [moreOpen, setMoreOpen] = useState(false);
  const { trigger, menu } = useWorkspaceMenu(moreOpen, setMoreOpen);

  const thumbnailsVisible = showThumbnails || mobileThumbnailsOpen;
  const thumbnailsLabel = thumbnailsVisible ? 'Hide page thumbnails' : 'Show page thumbnails';
  const rotateTitleSuffix = viewRotation ? ` (${viewRotation}°)` : '';
  return (
    <div className={`vtb${!pdfDoc ? ' vtb-empty' : ''}`} role="toolbar" aria-label="Document workspace toolbar">
      {!pdfDoc ? (
        <>
          {isLoading ? (
            <span className="vtb-status-msg">Opening PDF…</span>
          ) : (
            <button
              type="button"
              className="vtb-open-btn"
              onClick={onOpenClick}
              aria-label="Open PDF"
            >
              <FolderOpen size={15} />
              <span>Open PDF</span>
            </button>
          )}
          <i className="sp" />
          <button
            type="button"
            className="ib sm"
            onClick={onOpenPalette}
            aria-label="Search tools catalog (Ctrl+K)"
            title="Search tools catalog (Ctrl+K)"
          >
            <Search size={16} />
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            className="ib sm vtb-close-btn"
            onClick={onCloseDocument}
            aria-label="Close PDF"
            title="Back to tools (Close PDF)"
          >
            <ArrowLeft size={17} strokeWidth={2} />
          </button>

          <button
            type="button"
            className={`ib sm ${thumbnailsVisible ? 'active' : ''}`}
            onClick={onToggleThumbnails}
            aria-expanded={thumbnailsVisible}
            aria-label={thumbnailsLabel}
            title={thumbnailsLabel}
          >
            <ThumbnailPanelIcon size={16} right={usesThumbnailDrawer} />
          </button>

          {fileName && (typeof window === 'undefined' || !window.intab?.setDocumentState) && (
            <span className="vtb-doc-name" title={fileName}>
              <bdi>{fileName}</bdi>
            </span>
          )}

          <i className="sep vtb-desktop-toggle" />

          <ViewerPageNavigation
            currentPage={currentPage}
            numPages={numPages}
            onJumpToPage={onJumpToPage}
            isEditingPage={isEditingPage}
            setIsEditingPage={setIsEditingPage}
            pageInputRef={pageInputRef}
            pageInputValue={pageInputValue}
            setPageInputValue={setPageInputValue}
            onPageJumpSubmit={onPageJumpSubmit}
            onStartPageEdit={onStartPageEdit}
          />

          <i className="sep vtb-desktop-toggle" />

          <button
            type="button"
            className="ib sm vtb-desktop-toggle"
            onClick={onZoomOut}
            disabled={isFitToWidth ? Math.round(fitScale * 100) <= 25 : zoom <= 25}
            aria-label="Zoom out"
            title="Zoom out"
          >
            <Minus size={16} strokeWidth={1.8} />
          </button>
          <button
            type="button"
            className={`zoom-badge ${isFitToWidth ? 'is-fit' : ''}`}
            onClick={onToggleFitOrZoom}
            aria-label={
              isFitToWidth
                ? `Fit to width (${Math.round(fitScale * 100)}%) active. Click to zoom 100%`
                : `Current zoom ${zoom}%. Click to fit to width`
            }
            title={
              isFitToWidth
                ? `Fit to width (${Math.round(fitScale * 100)}%) - click for 100%`
                : `Zoom level: ${zoom}% - click to fit to width`
            }
          >
            <span className="zoom-label-full">
              {isFitToWidth ? `Fit (${Math.round(fitScale * 100)}%)` : `${zoom}%`}
            </span>
            <span className="zoom-label-compact">
              {isFitToWidth && <span>Fit</span>}
              {isFitToWidth ? Math.round(fitScale * 100) : zoom}%
            </span>
          </button>
          <button
            type="button"
            className="ib sm vtb-desktop-toggle"
            onClick={onZoomIn}
            disabled={isFitToWidth ? Math.round(fitScale * 100) >= 400 : zoom >= 400}
            aria-label="Zoom in"
            title="Zoom in"
          >
            <Plus size={16} strokeWidth={1.8} />
          </button>

          {onRotateViewCcw && onRotateViewCw && (
            <>
              <i className="sep vtb-wide-only" />
              <button
                type="button"
                className={`ib sm vtb-wide-only${viewRotation ? ' active' : ''}`}
                onClick={onRotateViewCcw}
                aria-label="Rotate view counterclockwise"
                title={`Rotate view counterclockwise (temporary view only)${rotateTitleSuffix}`}
              >
                <RotateCcw size={15} strokeWidth={1.8} />
              </button>
              <button
                type="button"
                className={`ib sm vtb-wide-only${viewRotation ? ' active' : ''}`}
                onClick={onRotateViewCw}
                aria-label="Rotate view clockwise"
                title={`Rotate view clockwise (temporary view only)${rotateTitleSuffix}`}
              >
                <RotateCw size={15} strokeWidth={1.8} />
              </button>
            </>
          )}

          <i className="sp" />

          <button
            type="button"
            className={`ib sm ${isSearchOpen ? 'active' : ''}`}
            onClick={onToggleSearch}
            aria-label="Find text in document (Ctrl+F)"
            title="Find in document (Ctrl+F)"
          >
            <Search size={16} strokeWidth={1.8} />
          </button>

          {onSharePdf && getPlatformType() !== 'electron' && (
            <button
              type="button"
              className="ib sm vtb-share"
              onClick={onSharePdf}
              aria-label="Share PDF"
              title="Share PDF"
            >
              <Share2 size={16} strokeWidth={1.8} />
            </button>
          )}

          {import.meta.env.DEV && onEditPdf && (
            <button
              type="button"
              className="ib sm vtb-edit-btn"
              onClick={onEditPdf}
              aria-label="Open in Editor"
              title="Open in Editor"
            >
              <PenLine size={15} strokeWidth={1.9} />
              <span className="vtb-edit-label">Open in Editor</span>
            </button>
          )}

          {onSaveCopy && (
            <button
              type="button"
              className="ib sm vtb-wide-only"
              onClick={onSaveCopy}
              aria-label="Save a copy"
              title="Save a copy"
            >
              <Download size={16} strokeWidth={1.8} />
            </button>
          )}

          <button
            type="button"
            className="ib sm vtb-wide-only"
            onClick={onOpenClick}
            aria-label="Open another PDF"
            title="Open another PDF"
          >
            <FolderOpen size={16} strokeWidth={1.8} />
          </button>

          <button
            type="button"
            className="ib sm"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? 'Exit full screen (F)' : 'Enter full screen (F)'}
            title={isFullscreen ? 'Exit full screen (F)' : 'Enter full screen (F)'}
          >
            {isFullscreen ? (
              <Minimize2 size={16} strokeWidth={1.8} />
            ) : (
              <Maximize2 size={16} strokeWidth={1.8} />
            )}
          </button>

          <button
            type="button"
            className={`ib sm vtb-preference ${autoHideControls ? 'active' : ''}`}
            onClick={onToggleAutoHide}
            aria-label={
              autoHideControls
                ? 'Auto-hide fullscreen controls: ON'
                : 'Auto-hide fullscreen controls: OFF'
            }
            title={
              autoHideControls
                ? 'Auto-hide controls in fullscreen: ON (Click to keep controls visible)'
                : 'Auto-hide controls in fullscreen: OFF (Click to auto-hide controls)'
            }
          >
            {autoHideControls ? <EyeOff size={16} strokeWidth={1.8} /> : <Eye size={16} strokeWidth={1.8} />}
          </button>

          <button
            type="button"
            className={`ib sm vtb-preference ${isDistractionFree ? 'active' : ''}`}
            onClick={onToggleDistractionFree}
            aria-label={
              isDistractionFree ? 'Exit distraction-free mode (Esc)' : 'Enter distraction-free mode'
            }
            title={
              isDistractionFree
                ? 'Exit distraction-free mode (Esc)'
                : 'Distraction-free reading (Lock UI)'
            }
          >
            {isDistractionFree ? (
              <LockOpen size={16} strokeWidth={1.8} />
            ) : (
              <Lock size={16} strokeWidth={1.8} />
            )}
          </button>

          <button
            ref={trigger} aria-haspopup="menu"
            type="button"
            className={`ib sm vtb-more-trigger ${moreOpen ? 'active' : ''}`}
            onClick={() => setMoreOpen(v => !v)}
            aria-label="More document actions"
            aria-expanded={moreOpen}
            title="More document actions"
          >
            <MoreVertical size={16} strokeWidth={1.8} />
          </button>

          {moreOpen && (
            <div
              ref={menu} aria-label="Document actions"
              className="vtb-more-menu"
              role="menu"
            >
              {fileName && (
                <div className="vtb-more-file" title={fileName}>
                  <bdi>{fileName}</bdi>
                </div>
              )}
              {onRotateViewCcw && onRotateViewCw && (
                <>
                  <button className="menu-secondary"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onRotateViewCcw();
                      setMoreOpen(false);
                    }}
                  >
                    <RotateCcw size={15} />
                    <span>Rotate view left{rotateTitleSuffix}</span>
                  </button>
                  <button className="menu-secondary"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onRotateViewCw();
                      setMoreOpen(false);
                    }}
                  >
                    <RotateCw size={15} />
                    <span>Rotate view right{rotateTitleSuffix}</span>
                  </button>
                </>
              )}
              <button className="menu-secondary"
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  onOpenClick();
                }}
              >
                <FolderOpen size={15} />
                <span>Open another PDF</span>
              </button>
              {onPrint && (
                <button type="button" role="menuitem" aria-keyshortcuts="Control+P Meta+P"
                  title="Print the PDF in its saved orientation (Ctrl+P)"
                  onClick={() => { setMoreOpen(false); onPrint(); }}>
                  <Printer size={16} /> Print PDF
                </button>
              )}
              {onSaveCopy && (
                <button className="menu-secondary"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    onSaveCopy();
                  }}
                >
                  <Download size={15} />
                  <span>Save a copy</span>
                </button>
              )}
              {import.meta.env.DEV && onEditPdf && (
                <button className="menu-phone"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    onEditPdf();
                  }}
                >
                  <PenLine size={15} />
                  <span>Open in Editor</span>
                </button>
              )}
              <button type="button" role="menuitem" className="menu-phone" onClick={() => {
                setMoreOpen(false);
                onToggleFitOrZoom();
              }}>{isFitToWidth ? <Plus size={16} /> : <Minus size={16} />}
                {isFitToWidth ? 'Zoom to 100%' : 'Fit to width'}
              </button>
              {onSharePdf && getPlatformType() !== 'electron' && (
                <button type="button" role="menuitem" className="menu-share" onClick={() => {
                  setMoreOpen(false);
                  onSharePdf();
                }}><Share2 size={16} /> Share PDF</button>
              )}
              <button type="button" role="menuitem" onClick={() => {
                setMoreOpen(false);
                onOpenPalette();
              }}><Search size={16} /> Search tools</button>
              {onToggleTheme && (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={isDark}
                  onClick={() => {
                    onToggleTheme();
                    setMoreOpen(false);
                  }}
                >
                  {isDark ? <Sun size={15} /> : <Moon size={15} />}
                  <span>{isDark ? 'Switch to light theme' : 'Switch to dark theme'}</span>
                </button>
              )}
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={autoHideControls}
                onClick={() => {
                  onToggleAutoHide();
                  setMoreOpen(false);
                }}
              >
                {autoHideControls ? <EyeOff size={15} /> : <Eye size={15} />}
                <span>Auto-hide fullscreen controls</span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={isDistractionFree}
                onClick={() => {
                  onToggleDistractionFree();
                  setMoreOpen(false);
                }}
              >
                {isDistractionFree ? <LockOpen size={15} /> : <Lock size={15} />}
                <span>Distraction-free mode</span>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
