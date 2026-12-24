// PDF link resolution, URL validation, and internal destination navigation service.
import { openPdfExternalUrl, type PdfExternalLinkResult } from '../platform';
import type { ToastTone } from '../components/toastContextDef';
import type { PdfDocument } from './renderPage';

export interface PdfLinkService {
  doc: PdfDocument;
  onNavigate: (pageNumber: number) => void;
  setCurrentPage: (pageNumber: number) => void;
  setExternalLinkOutcomeHandler?: (
    handler?: (result: PdfExternalLinkResult, url: string) => void,
  ) => void;
  addLinkAttributes: (link: HTMLAnchorElement, url: string, newWindow?: boolean) => void;
  getDestinationHash: (destination: unknown) => string;
  goToDestination: (destination: unknown) => Promise<void>;
  getAnchorUrl: (hash?: string) => string;
  executeNamedAction: (action: string) => void;
  eventBus?: { dispatch: (eventName: string, data: unknown) => void };
}

export interface CreatePdfLinkServiceOptions {
  onExternalLinkOutcome?: (result: PdfExternalLinkResult, url: string) => void;
}

/**
 * Surfaces user feedback for blocked or failed external PDF link outcomes while
 * staying quiet when the link opened or the user intentionally cancelled.
 */
export function notifyPdfExternalLinkOutcome(
  result: PdfExternalLinkResult,
  showToast: (message: string, duration?: number, tone?: ToastTone) => void,
): void {
  if (result.status === 'blocked' || result.status === 'failed') {
    showToast(result.reason, 4000, result.status === 'failed' ? 'error' : 'warning');
  }
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Validates that an external URL is an http:// or https:// URL without embedded
 * credentials or control characters. Blocks javascript:, file:, data:, intent:, etc.
 */
export function isValidExternalUrl(url: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || hasControlChars(trimmed)) return false;

  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      Boolean(parsed.hostname) &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

function describeBlockedExternalLink(url: string): string {
  if (!url || typeof url !== 'string') {
    return 'Blocked invalid or empty PDF link.';
  }
  const trimmed = url.trim();
  if (!trimmed || hasControlChars(trimmed)) {
    return 'Blocked unsafe or malformed PDF link.';
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      const scheme = parsed.protocol.replace(/:$/, '');
      return `Blocked unsupported link scheme (${scheme}:). Only HTTP and HTTPS links can be opened.`;
    }
    if (parsed.username || parsed.password) {
      return 'Blocked unsafe PDF link containing embedded credentials.';
    }
  } catch {
    // Fall through to generic invalid URL message
  }
  return 'Blocked unsafe or invalid PDF link.';
}

/**
 * Creates an implementation of the PDF.js link service interface.
 * Handles both external Web navigation and internal PDF page jumps.
 */
export function createPdfLinkService(
  doc: PdfDocument,
  onNavigate: (pageNumber: number) => void,
  initialPage = 1,
  options?: CreatePdfLinkServiceOptions,
): PdfLinkService {
  let activePage = initialPage;
  let externalLinkOutcomeHandler = options?.onExternalLinkOutcome;

  return {
    doc,
    onNavigate,
    setCurrentPage(pageNumber: number) {
      if (typeof pageNumber === 'number' && !isNaN(pageNumber)) {
        activePage = pageNumber;
      }
    },
    setExternalLinkOutcomeHandler(handler) {
      externalLinkOutcomeHandler = handler;
    },

    addLinkAttributes(link: HTMLAnchorElement, url: string, _newWindow?: boolean): void {
      void _newWindow;
      const rawUrl = typeof url === 'string' ? url : '';
      const trimmed = rawUrl.trim();
      if (isValidExternalUrl(trimmed)) {
        link.href = trimmed;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = trimmed;
        link.removeAttribute('aria-disabled');
        link.style.pointerEvents = '';
        link.style.cursor = '';
        link.onkeydown = null;
        link.onclick = (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          void openPdfExternalUrl(trimmed)
            .then((result) => {
              externalLinkOutcomeHandler?.(result, trimmed);
            })
            .catch(() => {
              externalLinkOutcomeHandler?.(
                { status: 'failed', reason: 'Could not open the link in your system browser.' },
                trimmed,
              );
            });
          return false;
        };
      } else {
        // Keep unsafe URLs inert without href, while still informing the user on activation
        const reason = describeBlockedExternalLink(rawUrl);
        link.removeAttribute('href');
        link.removeAttribute('target');
        link.removeAttribute('rel');
        link.setAttribute('role', 'link');
        link.setAttribute('aria-disabled', 'true');
        link.tabIndex = 0;
        link.style.pointerEvents = '';
        link.style.cursor = 'not-allowed';
        link.title = reason;
        const notifyBlocked = (e: { preventDefault(): void; stopPropagation(): void }) => {
          e.preventDefault();
          e.stopPropagation();
          externalLinkOutcomeHandler?.({ status: 'blocked', reason }, trimmed);
          return false;
        };
        link.onclick = (e: MouseEvent) => notifyBlocked(e);
        link.onkeydown = (e: KeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ') {
            notifyBlocked(e);
          }
        };
      }
    },

    getDestinationHash(destination: unknown): string {
      if (typeof destination === 'string') {
        return `#${destination}`;
      }
      return '#';
    },

    getAnchorUrl(hash?: string): string {
      return `#${hash || ''}`;
    },

    async goToDestination(destination: unknown): Promise<void> {
      if (!destination) return;

      try {
        let explicitDest: unknown = destination;

        // Resolve named destination string to explicit destination array
        if (typeof destination === 'string') {
          explicitDest = await doc.getDestination(destination);
        }

        if (!explicitDest) return;

        let pageRef: unknown;
        if (Array.isArray(explicitDest)) {
          pageRef = explicitDest[0];
        } else {
          pageRef = explicitDest;
        }

        let targetPage: number | null = null;

        // PDF reference object: { num, gen }
        if (pageRef && typeof pageRef === 'object' && 'num' in pageRef) {
          const pageIndex = await doc.getPageIndex(pageRef as { num: number; gen: number });
          if (typeof pageIndex === 'number' && !isNaN(pageIndex) && pageIndex >= 0) {
            targetPage = pageIndex + 1;
          }
        } else if (typeof pageRef === 'number') {
          // 0-based page index or 1-based page number
          if (pageRef >= 0 && pageRef < doc.numPages) {
            targetPage = pageRef + 1;
          } else if (pageRef >= 1 && pageRef <= doc.numPages) {
            targetPage = pageRef;
          }
        }

        if (targetPage !== null && targetPage >= 1 && targetPage <= doc.numPages) {
          onNavigate(targetPage);
        }
      } catch {
        console.warn('Failed to resolve internal PDF destination.');
      }
    },

    executeNamedAction(action: string): void {
      if (!action || typeof action !== 'string') return;

      switch (action) {
        case 'NextPage':
          onNavigate(Math.min(doc.numPages, activePage + 1));
          break;
        case 'PrevPage':
          onNavigate(Math.max(1, activePage - 1));
          break;
        case 'FirstPage':
          onNavigate(1);
          break;
        case 'LastPage':
          onNavigate(doc.numPages);
          break;
        default:
          break;
      }
    },

    eventBus: {
      dispatch: () => {},
    },
  };
}
