const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, screen, session, shell } = require('electron');
// AppRun can silently add --no-sandbox if its user namespace probe fails.
if (process.platform === 'linux' && app.isPackaged && process.env.APPIMAGE &&
    app.commandLine.hasSwitch('no-sandbox')) {
  console.error('InTabPDF requires the Chromium sandbox. Check Linux user namespace support.');
  app.exit(1);
}

const path = require('path');
const { fileURLToPath } = require('url');
const fs = require('fs');
const {
  isAllowedPermission,
  isViewerUrl,
  buildContextMenuTemplate,
  isAllowedExternalUrl,
  createOpenPdfExternalUrlHandler,
} = require('./security.cjs');
const {
  resolveWindowState,
  getWindowStatePath,
  loadSavedWindowState,
  attachWindowStatePersistence,
} = require('./window-state.cjs');

const isDev = !app.isPackaged && process.argv.includes('--dev');
// INTAB_TEST_DIST lets the automated tests load a fixture page instead of the
// real frontend. It is ignored in packaged builds.
const frontendDir =
  !app.isPackaged && process.env.INTAB_TEST_DIST
    ? path.resolve(process.env.INTAB_TEST_DIST)
    : path.resolve(__dirname, '../dist');

// Refuse to load absurdly large files into memory / over IPC.
const MAX_PDF_BYTES = 200 * 1024 * 1024; // 200 MB

const appWindows = new WeakSet();
let win = null;
let rendererReady = false;
let drainingQueue = false;
let viewerCopyAllowed = true;
const pendingFiles = [];
const { resolvePdfArg, findPdf } = require('./args.cjs');

// Queue an incoming PDF until the frontend is ready.
function queuePdf(filePath) {
  if (!filePath) return;
  const resolved = resolvePdfArg(filePath) || path.resolve(filePath);
  if (!pendingFiles.includes(resolved)) {
    pendingFiles.push(resolved);
  }
  flushPendingFiles().catch(logQueueFailure);
}

function logQueueFailure() {
  console.error('Failed to process pending PDFs.');
}

// Deliver queued PDFs in order.
async function flushPendingFiles() {
  if (drainingQueue || !rendererReady || !win || win.isDestroyed()) {
    return;
  }
  drainingQueue = true;
  try {
    while (
      rendererReady &&
      pendingFiles.length > 0 &&
      win &&
      !win.isDestroyed()
    ) {
      const filePath = pendingFiles[0];
      const fileName = path.basename(filePath);
      try {
        win.webContents.send('open-pdf-start', { name: fileName });

        const stats = await fs.promises.stat(filePath);

        if (!stats.isFile()) {
          throw new Error('Not a regular file');
        }
        if (stats.size > MAX_PDF_BYTES) {
          throw new Error(
            `File too large (${stats.size} bytes, limit ${MAX_PDF_BYTES})`,
          );
        }

        const bytes = await fs.promises.readFile(filePath);

        // The renderer may have reloaded while the file was being read.
        if (!rendererReady || !win || win.isDestroyed()) {
          break;
        }
        pendingFiles.shift();
        win.webContents.send('open-pdf', {
          name: fileName,
          bytes,
        });
      } catch (error) {
        pendingFiles.shift();
        console.error('Could not open PDF.');
        if (win && !win.isDestroyed()) {
          let userError =
            'Could not open this PDF. Check whether the file is damaged, unsupported, or accessible.';
          if (error && error.code === 'ENOENT') {
            userError =
              'Could not find this PDF file. It may have been moved, renamed, or deleted.';
          } else if (error && error.code === 'EACCES') {
            userError =
              'Permission denied while trying to access this PDF file.';
          } else if (
            error &&
            error.message &&
            error.message.includes('File too large')
          ) {
            userError = `This PDF exceeds the maximum file size limit (${Math.round(
              MAX_PDF_BYTES / (1024 * 1024),
            )} MB).`;
          } else if (
            error &&
            error.message &&
            error.message.includes('Not a regular file')
          ) {
            userError =
              'The selected path is a folder or special file, not a standard PDF document.';
          }
          win.webContents.send('open-pdf-error', {
            name: fileName,
            error: userError,
          });
        }
      }
    }
  } finally {
    drainingQueue = false;
    // Resume if new files arrived while the queue was being processed.
    if (rendererReady && pendingFiles.length > 0) {
      queueMicrotask(() => {
        flushPendingFiles().catch(logQueueFailure);
      });
    }
  }
}
// Navigation / IPC origin check: only the packaged frontend, or the local
// Vite dev server. blob: and data: are NOT acceptable here.
function isAllowedNavigation(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (isDev) {
      return (
        (url.protocol === 'http:' || url.protocol === 'ws:') &&
        url.hostname === 'localhost' &&
        url.port === '5173'
      );
    }
    if (url.protocol !== 'file:') return false;
    const requestedPath = path.resolve(fileURLToPath(url));
    const relativePath = path.relative(frontendDir, requestedPath);
    return (
      relativePath !== '..' &&
      !relativePath.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relativePath)
    );
  } catch {
    return false;
  }
}

// Network request check: same as above, plus blob:/data: which pdf.js and
// rendering need for workers, canvases and images.
function isAllowedRequest(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol === 'blob:' || url.protocol === 'data:') return true;
  } catch {
    return false;
  }
  return isAllowedNavigation(rawUrl);
}
function configureSessionSecurity() {
  const ses = session.defaultSession;
  ses.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !isAllowedRequest(details.url) });
  });
  // Allow only narrowly scoped clipboard permissions from the trusted app origin.
  // Deny camera, microphone, geolocation, notifications, and unrelated requests.
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const requestUrl = (details && details.requestingUrl) || (webContents && webContents.getURL()) || '';
    callback(isAllowedPermission(permission, requestUrl, isAllowedNavigation));
  });
  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    const checkUrl = requestingOrigin || (webContents && webContents.getURL()) || '';
    return isAllowedPermission(permission, checkUrl, isAllowedNavigation);
  });
}

function createWindow() {
  rendererReady = false;

  const statePath = getWindowStatePath(app);
  const savedState = loadSavedWindowState(statePath);
  const primaryWorkArea =
    screen && typeof screen.getPrimaryDisplay === 'function'
      ? screen.getPrimaryDisplay().workArea
      : undefined;
  const displays =
    screen && typeof screen.getAllDisplays === 'function' ? screen.getAllDisplays() : [];
  const windowState = resolveWindowState({ saved: savedState, primaryWorkArea, displays });

  win = new BrowserWindow({
    width: windowState.width,
    height: windowState.height,
    ...(Number.isFinite(windowState.x) && Number.isFinite(windowState.y)
      ? { x: windowState.x, y: windowState.y }
      : {}),
    minWidth: windowState.minWidth,
    minHeight: windowState.minHeight,
    autoHideMenuBar: true,
    title: 'InTabPDF',
    icon: path.join(__dirname, 'icon.png'),
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });
  attachWindowStatePersistence(win, statePath, windowState);
  if (windowState.maximized && typeof win.maximize === 'function') {
    win.maximize();
  }
  win.setMenuBarVisibility(false);
  win.removeMenu();
  win.setTitle('InTabPDF');
  win.on('page-title-updated', (event) => {
    event.preventDefault();
  });
  const owner = win;
  appWindows.add(owner);
  const wc = owner.webContents;
  // Reset readiness and viewer permission state on top-level navigation.
  // Do NOT listen to 'did-start-loading' because it fires for sub-resources and lazy chunks.
  wc.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) {
      if (!owner.isDestroyed()) owner.setTitle('InTabPDF');
      rendererReady = false;
      viewerCopyAllowed = true;
    }
  });
  // Register native right-click menu supporting Copy and viewer-scoped Select All on Page cleanly.
  wc.on('context-menu', (_event, params) => {
    if (!owner || owner.isDestroyed()) return;
    if (!isAllowedNavigation(wc.getURL())) return;
    const isViewerRoute = isViewerUrl(wc.getURL());
    const template = buildContextMenuTemplate({
      selectionText: params.selectionText || '',
      isEditable: params.isEditable,
      isViewerRoute,
      viewerCopyAllowed: isViewerRoute ? viewerCopyAllowed : true,
      onCopy: (text) => clipboard.writeText(text),
      onSelectAll: () => {
        if (owner && !owner.isDestroyed()) {
          owner.webContents.send('context-select-all');
        }
      },
    });
    if (template.length > 0) {
      Menu.buildFromTemplate(template).popup({ window: owner });
    }
  });
  // If the renderer crashes, reset readiness and reload so queued files
  // can be delivered again.
  wc.on('render-process-gone', (_event, details) => {
    if (!owner.isDestroyed()) owner.setTitle('InTabPDF');
    console.error('Renderer process gone:', details.reason);
    rendererReady = false;
    if (details.reason !== 'clean-exit' && owner && !owner.isDestroyed()) {
      owner.reload();
    }
  });
  wc.on('will-prevent-unload', (event) => {
    if (!owner || owner.isDestroyed()) return;
    const choice = dialog.showMessageBoxSync(owner, {
      type: 'warning',
      buttons: ['Stay', 'Close without saving'],
      defaultId: 0,
      cancelId: 0,
      title: 'Unsaved changes',
      message: 'You have unsaved editor changes.',
      detail: 'If you close this window now, your unsaved changes will be lost.',
    });
    if (choice === 1) {
      event.preventDefault();
    }
  });
  // Prevent navigation away from the trusted application.
  wc.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url)) event.preventDefault();
  });
  wc.on('will-redirect', (event, url) => {
    if (!isAllowedNavigation(url)) event.preventDefault();
  });
  // Never allow <webview> tags.
  wc.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  // Do not allow pages to create arbitrary new windows. Only open the trusted
  // canonical repository externally in the system's default browser.
  wc.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      shell.openExternal(url).catch(() => {
        console.error('Failed to open external URL.');
      });
    }
    return { action: 'deny' };
  });
  win.on('closed', () => {
    appWindows.delete(owner);
    if (win !== owner) return;
    win = null;
    rendererReady = false;
    viewerCopyAllowed = true;
  });
  if (isDev) {
    win.loadURL('http://localhost:5173');
  } else {
    win.loadFile(path.join(frontendDir, 'index.html'));
  }
}
// Ensure only one app instance handles PDF-open requests.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  // Capture a PDF passed when the app is launched.
  const initialPdf = findPdf(process.argv);
  if (initialPdf && !pendingFiles.includes(initialPdf)) {
    pendingFiles.push(initialPdf);
  }
  app.on('second-instance', (_event, argv) => {
    const file = findPdf(argv);
    if (file) queuePdf(file);

    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  function isTrustedMainFrame(event) {
    if (!win || win.isDestroyed() || event.sender !== win.webContents) return false;
    const frame = event.senderFrame;
    return Boolean(frame && frame === win.webContents.mainFrame && isAllowedNavigation(frame.url));
  }

  ipcMain.handle('preview-print-pdf', (event, bytes) => {
    if (!isTrustedMainFrame(event) || !isViewerUrl(event.senderFrame.url) ||
        !(bytes instanceof Uint8Array) || bytes.length < 5 || bytes.length > MAX_PDF_BYTES ||
        !Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, 1024)).includes('%PDF-')) return false;
    return require('./pdf-print.cjs').openPrintPreview({ BrowserWindow, session, dialog }, win, bytes);
  });

  ipcMain.on('document-state', (event, state) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const frame = event.senderFrame;
    if (!owner || !appWindows.has(owner) || owner.isDestroyed() ||
        owner.webContents !== event.sender || !frame ||
        frame !== event.sender.mainFrame || !isAllowedNavigation(frame.url)) return;
    if (!state || typeof state !== 'object' || Array.isArray(state)) return;
    const keys = Object.keys(state).sort().join(',');
    const { workspace, name, dirty } = state;
    if (workspace === 'none' && keys === 'workspace') {
      owner.setTitle('InTabPDF');
      return;
    }
    if (workspace === 'viewer' ? keys !== 'name,workspace' :
        workspace !== 'editor' || keys !== 'dirty,name,workspace' || typeof dirty !== 'boolean') return;
    if (typeof name !== 'string' || !name || name.length > 512 || name.trim() !== name ||
        name === '.' || name === '..' || /[\\/\p{Cc}\p{Bidi_Control}]/u.test(name)) return;
    // Isolate RTL basenames so punctuation and the dirty marker keep their order.
    const label = /[\u0590-\u08ff\ufb1d-\ufeff]/u.test(name) ? `\u2068${name}\u2069` : name;
    owner.setTitle(`${dirty ? '* ' : ''}${label} — InTabPDF${workspace === 'editor' ? ' Editor' : ''}`);
  });

  ipcMain.on('has-pending-file', (event) => {
    event.returnValue = isTrustedMainFrame(event) && pendingFiles.length > 0;
  });
  ipcMain.on('clear-pending-file', (event) => {
    if (!isTrustedMainFrame(event)) return;
    pendingFiles.length = 0;
  });

  // Safely open the canonical repository externally via IPC from our trusted main frame.
  ipcMain.on('open-external-url', (event, rawUrl) => {
    if (!isTrustedMainFrame(event)) return;
    if (typeof rawUrl === 'string' && isAllowedExternalUrl(rawUrl)) {
      shell.openExternal(rawUrl).catch(() => {
        console.error('Failed to open external URL.');
      });
    }
  });

  // Open user-clicked PDF HTTP/HTTPS links externally only after explicit main-process confirmation.
  ipcMain.handle(
    'open-pdf-external-url',
    createOpenPdfExternalUrlHandler({
      getWindow: () => win,
      isAllowedNavigation,
      dialog,
      shell,
      logger: console,
    }),
  );

  // Scoped clipboard write IPC from verified main frame of the application.
  ipcMain.handle('copy-text', (event, rawText) => {
    if (!isTrustedMainFrame(event)) return false;
    if (typeof rawText !== 'string') return false;
    clipboard.writeText(rawText);
    return true;
  });

  // Synchronize viewer copy-permission status for native context menus.
  ipcMain.on('set-viewer-copy-allowed', (event, allowed) => {
    if (!isTrustedMainFrame(event)) return;
    viewerCopyAllowed = Boolean(allowed);
  });

  // Only accept readiness messages from our own renderer's main frame,
  // loaded from an allowed origin.
  ipcMain.on('renderer-ready', (event) => {
    if (!isTrustedMainFrame(event)) return;
    rendererReady = true;
    flushPendingFiles().catch(logQueueFailure);
  });
  app.whenReady().then(() => {
    configureSessionSecurity();
    createWindow();
  });
  app.on('window-all-closed', () => {
    app.quit();
  });
}
