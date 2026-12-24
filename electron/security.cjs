const CANONICAL_REPO_PATH = '/intabtools/intabpdf';

const ALLOWED_CLIPBOARD_PERMISSIONS = new Set([
  'clipboard-sanitized-write',
  'clipboard-read',
]);

/**
 * Restricts direct/unprompted external browser opening strictly to the canonical
 * GitHub repository and web search queries.
 */
function isAllowedExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
      return false;
    }
    if (parsed.hostname === 'github.com') {
      return (
        parsed.pathname === CANONICAL_REPO_PATH ||
        parsed.pathname.startsWith(`${CANONICAL_REPO_PATH}/`)
      );
    }
    if (parsed.hostname === 'www.google.com' || parsed.hostname === 'google.com') {
      return parsed.pathname === '/search';
    }
    return false;
  } catch {
    return false;
  }
}

function hasControlCharacters(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Validates a user-clicked external URL from a PDF document.
 * Allows only HTTP/HTTPS URLs without embedded credentials or control characters.
 */
function validatePdfExternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return { ok: false, reason: 'Blocked invalid or empty PDF link.' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Blocked invalid or empty PDF link.' };
  }
  if (hasControlCharacters(trimmed)) {
    return { ok: false, reason: 'Blocked malformed PDF link.' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Blocked malformed PDF link.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    const scheme = parsed.protocol.replace(/:$/, '');
    return {
      ok: false,
      reason: `Blocked unsupported link scheme (${scheme}:). Only HTTP and HTTPS links can be opened.`,
    };
  }

  if (!parsed.hostname) {
    return { ok: false, reason: 'Blocked malformed PDF link.' };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      reason: 'Blocked PDF link containing embedded username or password credentials.',
    };
  }

  return {
    ok: true,
    normalizedUrl: parsed.href,
    protocol: parsed.protocol,
  };
}

/**
 * Builds native confirmation dialog options displaying the complete normalized URL
 * and warning explicitly when the destination uses unencrypted HTTP.
 */
function buildPdfExternalLinkDialogOptions(normalizedUrl, protocol) {
  const isPlainHttp = protocol === 'http:';
  return {
    type: isPlainHttp ? 'warning' : 'question',
    title: isPlainHttp ? 'Open unencrypted HTTP link?' : 'Open external PDF link?',
    message: isPlainHttp
      ? 'This PDF link uses an unencrypted HTTP connection.'
      : 'Open this external PDF link in your system browser?',
    detail: isPlainHttp
      ? `Destination:\n${normalizedUrl}\n\nWarning: http:// links are unencrypted and can be viewed or altered in transit. Only continue if you trust this destination.`
      : `Destination:\n${normalizedUrl}\n\nYour default system browser will open this website.`,
    buttons: ['Cancel', 'Open in Browser'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
}

/**
 * Creates the main-process IPC handler for opening confirmed external PDF links.
 * Verifies window, mainFrame, origin, and URL safety before showing a native dialog.
 */
function createOpenPdfExternalUrlHandler({
  getWindow,
  isAllowedNavigation,
  dialog,
  shell,
  logger = console,
}) {
  let isConfirming = false;

  return async (event, rawUrl) => {
    const currentWin = typeof getWindow === 'function' ? getWindow() : null;
    if (!currentWin || currentWin.isDestroyed()) {
      return { status: 'blocked', reason: 'Application window is unavailable.' };
    }
    if (!event || event.sender !== currentWin.webContents) {
      return { status: 'blocked', reason: 'Untrusted sender for external link request.' };
    }
    const frame = event.senderFrame;
    if (!frame || frame !== currentWin.webContents.mainFrame) {
      return { status: 'blocked', reason: 'External PDF links can only be opened from the main frame.' };
    }
    if (typeof isAllowedNavigation !== 'function' || !isAllowedNavigation(frame.url)) {
      return { status: 'blocked', reason: 'Untrusted origin for external link request.' };
    }

    const validation = validatePdfExternalUrl(rawUrl);
    if (!validation.ok) {
      return { status: 'blocked', reason: validation.reason };
    }

    if (isConfirming) {
      return { status: 'cancelled' };
    }

    isConfirming = true;
    let response = 0;
    try {
      const dialogOptions = buildPdfExternalLinkDialogOptions(
        validation.normalizedUrl,
        validation.protocol,
      );
      const result = await dialog.showMessageBox(currentWin, dialogOptions);
      response = result && typeof result.response === 'number' ? result.response : 0;
    } catch {
      logger?.error?.('Failed to show external link confirmation dialog.');
      return { status: 'failed', reason: 'Could not display external link confirmation.' };
    } finally {
      isConfirming = false;
    }

    if (response !== 1) {
      return { status: 'cancelled' };
    }

    try {
      await shell.openExternal(validation.normalizedUrl);
      return { status: 'opened' };
    } catch {
      logger?.error?.('Failed to open PDF external URL.');
      return { status: 'failed', reason: 'Could not open the link in your system browser.' };
    }
  };
}

/**
 * Allows only strictly scoped clipboard permissions for verified application origins.
 * Unrelated permissions (camera, mic, geolocation, notifications, etc.) and untrusted
 * origins are always denied.
 */
function isAllowedPermission(permission, originUrl, isAllowedOrigin) {
  if (!ALLOWED_CLIPBOARD_PERMISSIONS.has(permission)) {
    return false;
  }
  if (typeof isAllowedOrigin !== 'function' || typeof originUrl !== 'string' || !originUrl) {
    return false;
  }
  return Boolean(isAllowedOrigin(originUrl));
}

/**
 * Determines whether the current renderer URL corresponds to the PDF viewer route
 * across both BrowserRouter (/viewer) and packaged HashRouter (#/viewer) builds.
 */
function isViewerUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.pathname === '/viewer' || parsed.pathname.startsWith('/viewer/')) {
      return true;
    }
    return (
      parsed.hash === '#/viewer' ||
      parsed.hash.startsWith('#/viewer?') ||
      parsed.hash.startsWith('#/viewer/')
    );
  } catch {
    return false;
  }
}

/**
 * Determines whether the current renderer URL corresponds to the PDF editor route
 * across both BrowserRouter (/editor) and packaged HashRouter (#/editor) builds.
 */
function isEditorUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.pathname === '/editor' || parsed.pathname.startsWith('/editor/')) {
      return true;
    }
    return (
      parsed.hash === '#/editor' ||
      parsed.hash.startsWith('#/editor?') ||
      parsed.hash.startsWith('#/editor/')
    );
  } catch {
    return false;
  }
}

/**
 * Builds an Electron context-menu template for editable inputs, viewer pages, or non-viewer routes.
 */
function buildContextMenuTemplate({
  selectionText = '',
  isEditable = false,
  isViewerRoute = false,
  viewerCopyAllowed = true,
  onCopy,
  onSelectAll,
}) {
  const hasSelection = typeof selectionText === 'string' && selectionText.trim().length > 0;

  if (isEditable) {
    return [
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { type: 'separator' },
      { role: 'selectAll' },
    ];
  }

  const items = [];
  if (isViewerRoute && !viewerCopyAllowed) {
    items.push({
      label: 'Copy disabled by PDF permissions',
      enabled: false,
    });
    return items;
  }

  items.push({
    label: 'Copy',
    enabled: hasSelection,
    click: () => {
      if (hasSelection && typeof onCopy === 'function') {
        onCopy(selectionText);
      }
    },
  });

  if (isViewerRoute) {
    items.push({
      label: 'Select All on Page',
      enabled: true,
      click: () => {
        if (typeof onSelectAll === 'function') {
          onSelectAll();
        }
      },
    });
  } else {
    items.push({ role: 'selectAll' });
  }

  return items;
}

module.exports = {
  ALLOWED_CLIPBOARD_PERMISSIONS,
  isAllowedPermission,
  isViewerUrl,
  isEditorUrl,
  buildContextMenuTemplate,
  isAllowedExternalUrl,
  validatePdfExternalUrl,
  buildPdfExternalLinkDialogOptions,
  createOpenPdfExternalUrlHandler,
};
