const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeTheme, screen, session, shell } = require('electron');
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
  isEditorUrl,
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

const windows = new Map();
let lastFocusedWindow = null;
const { resolvePdfArg, findPdfs } = require('./args.cjs');

function getActiveWindowRecord() {
  const focused = typeof BrowserWindow.getFocusedWindow === 'function' ? BrowserWindow.getFocusedWindow() : null;
  if (focused && !focused.isDestroyed() && windows.has(focused)) return windows.get(focused);
  if (lastFocusedWindow && !lastFocusedWindow.isDestroyed() && windows.has(lastFocusedWindow)) {
    return windows.get(lastFocusedWindow);
  }
  for (const record of windows.values()) {
    if (!record.window.isDestroyed()) return record;
  }
  return null;
}

function findReusableEmptyWindow() {
  for (const record of windows.values()) {
    if (!record.window.isDestroyed() && !record.hasDocument && record.pendingFiles.length === 0) {
      return record;
    }
  }
  return null;
}

function logQueueFailure() {
  console.error('Failed to process pending PDFs.');
}

// Queue an incoming PDF for a specific window until its frontend is ready.
function queuePdfForWindow(record, filePath) {
  if (!record || !filePath || record.window.isDestroyed()) return;
  const resolved = resolvePdfArg(filePath) || path.resolve(filePath);
  if (!record.pendingFiles.includes(resolved)) {
    record.pendingFiles.push(resolved);
  }
  record.hasDocument = true;
  flushPendingFiles(record).catch(logQueueFailure);
}

// Deliver queued PDFs in order to the owning window only.
async function flushPendingFiles(record) {
  if (!record || record.drainingQueue || !record.rendererReady || record.window.isDestroyed()) {
    return;
  }
  const owner = record.window;
  record.drainingQueue = true;
  try {
    while (
      record.rendererReady &&
      record.pendingFiles.length > 0 &&
      !owner.isDestroyed()
    ) {
      const filePath = record.pendingFiles[0];
      const fileName = path.basename(filePath);
      try {
        owner.webContents.send('open-pdf-start', { name: fileName });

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
        if (!record.rendererReady || owner.isDestroyed()) {
          break;
        }
        record.pendingFiles.shift();
        owner.webContents.send('open-pdf', {
          name: fileName,
          bytes,
        });
      } catch (error) {
        record.pendingFiles.shift();
        console.error('Could not open PDF.');
        if (!owner.isDestroyed()) {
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
          owner.webContents.send('open-pdf-error', {
            name: fileName,
            error: userError,
          });
        }
      }
    }
  } finally {
    record.drainingQueue = false;
    // Resume if new files arrived while the queue was being processed.
    if (record.rendererReady && record.pendingFiles.length > 0 && !owner.isDestroyed()) {
      queueMicrotask(() => {
        flushPendingFiles(record).catch(logQueueFailure);
      });
    }
  }
}

// Open each supplied PDF path in its own independent window (reusing an unused empty Home window once).
function openPdfPaths(filePaths) {
  let targetRecord = null;
  for (const filePath of filePaths) {
    if (!filePath) continue;
    const reusable = findReusableEmptyWindow();
    const record = reusable || createWindow({ cascade: true });
    queuePdfForWindow(record, filePath);
    targetRecord = record;
  }
  if (targetRecord && !targetRecord.window.isDestroyed()) {
    if (targetRecord.window.isMinimized()) targetRecord.window.restore();
    targetRecord.window.focus();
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
function validDocumentName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 512 && name.trim() === name &&
    name !== '.' && name !== '..' && !/[\\/\p{Cc}\p{Bidi_Control}]/u.test(name);
}

function documentTitle(workspace, name, dirty) {
  // Isolate RTL basenames so punctuation and the dirty marker keep their order.
  const label = /[\u0590-\u08ff\ufb1d-\ufeff]/u.test(name) ? `\u2068${name}\u2069` : name;
  const suffix = workspace === 'combine-pages' ? 'Combine Pages — InTabPDF'
    : workspace === 'editor' ? 'InTabPDF Editor' : 'InTabPDF';
  return name ? `${dirty ? '* ' : ''}${label} — ${suffix}` : suffix;
}

// The renderer starts a download. Only Electron knows whether it completed
// and which basename the owner chose in the native save dialog.
function trackResultDownload(_event, item, contents) {
  if (!contents || !item.getURL().startsWith('blob:')) return;
  const owner = BrowserWindow.fromWebContents(contents);
  const record = windows.get(owner);
  const result = record?.combineResult;
  if (!result || owner.webContents !== contents || item.getFilename() !== result.name) return;
  item.once('done', (_done, state) => {
    if (state !== 'completed' || owner.isDestroyed() || record.combineResult !== result) return;
    const name = path.basename(item.getSavePath());
    if (validDocumentName(name)) owner.setTitle(documentTitle('combine-pages', name, false));
  });
}

function configureSessionSecurity() {
  const ses = session.defaultSession;
  ses.on('will-download', trackResultDownload);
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

function setupApplicationMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'New Window',
          accelerator: 'CmdOrCtrl+N',
          click: () => {
            createWindow({ cascade: true });
          },
        },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow({ cascade = false } = {}) {
  const statePath = getWindowStatePath(app);
  const savedState = loadSavedWindowState(statePath);
  const primaryWorkArea =
    screen && typeof screen.getPrimaryDisplay === 'function'
      ? screen.getPrimaryDisplay().workArea
      : undefined;
  const displays =
    screen && typeof screen.getAllDisplays === 'function' ? screen.getAllDisplays() : [];
  const windowState = resolveWindowState({ saved: savedState, primaryWorkArea, displays });

  let x = windowState.x;
  let y = windowState.y;
  if (cascade && windows.size > 0) {
    const refRecord = getActiveWindowRecord();
    if (refRecord && !refRecord.window.isDestroyed()) {
      const [rx, ry] = refRecord.window.getPosition();
      x = rx + 28;
      y = ry + 28;
      if (primaryWorkArea) {
        const maxX = primaryWorkArea.x + Math.max(0, primaryWorkArea.width - windowState.width);
        const maxY = primaryWorkArea.y + Math.max(0, primaryWorkArea.height - windowState.height);
        if (x > maxX || y > maxY) {
          x = primaryWorkArea.x + 28;
          y = primaryWorkArea.y + 28;
        }
      }
    }
  }

  const owner = new BrowserWindow({
    width: windowState.width,
    height: windowState.height,
    ...(Number.isFinite(x) && Number.isFinite(y) ? { x, y } : {}),
    minWidth: windowState.minWidth,
    minHeight: windowState.minHeight,
    autoHideMenuBar: true,
    title: 'InTabPDF',
    icon: path.join(__dirname, 'icon.png'),
    backgroundColor: nativeTheme?.shouldUseDarkColors ? '#0C0E18' : '#F2F4FA',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });
  if (windows.size === 0) {
    attachWindowStatePersistence(owner, statePath, windowState);
    if (windowState.maximized && typeof owner.maximize === 'function') {
      owner.maximize();
    }
  }
  owner.setMenuBarVisibility(false);
  owner.setTitle('InTabPDF');
  owner.on('page-title-updated', (event) => {
    event.preventDefault();
  });

  const record = {
    window: owner,
    rendererReady: false,
    drainingQueue: false,
    viewerCopyAllowed: true,
    hasDocument: false,
    combineResult: null,
    pendingFiles: [],
    openPdfExternalUrl: createOpenPdfExternalUrlHandler({
      getWindow: () => owner,
      isAllowedNavigation,
      dialog,
      shell,
      logger: console,
    }),
  };
  windows.set(owner, record);
  lastFocusedWindow = owner;

  owner.on('focus', () => {
    lastFocusedWindow = owner;
  });

  const wc = owner.webContents;
  // Reset readiness and viewer permission state on top-level navigation.
  // Do NOT listen to 'did-start-loading' because it fires for sub-resources and lazy chunks.
  wc.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) {
      record.combineResult = null;
      if (!owner.isDestroyed()) owner.setTitle('InTabPDF');
      record.rendererReady = false;
      record.viewerCopyAllowed = true;
    }
  });
  // Register native right-click menu supporting Copy and viewer-scoped Select All on Page cleanly.
  wc.on('context-menu', (_event, params) => {
    if (owner.isDestroyed()) return;
    if (!isAllowedNavigation(wc.getURL())) return;
    const isViewerRoute = isViewerUrl(wc.getURL());
    const template = buildContextMenuTemplate({
      selectionText: params.selectionText || '',
      isEditable: params.isEditable,
      isViewerRoute,
      viewerCopyAllowed: isViewerRoute ? record.viewerCopyAllowed : true,
      onCopy: (text) => clipboard.writeText(text),
      onSelectAll: () => {
        if (!owner.isDestroyed()) {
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
    record.combineResult = null;
    if (!owner.isDestroyed()) owner.setTitle('InTabPDF');
    console.error('Renderer process gone:', details.reason);
    record.rendererReady = false;
    if (details.reason !== 'clean-exit' && !owner.isDestroyed()) {
      owner.reload();
    }
  });
  wc.on('will-prevent-unload', (event) => {
    if (owner.isDestroyed()) return;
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
  owner.on('closed', () => {
    windows.delete(owner);
    record.pendingFiles.length = 0;
    if (lastFocusedWindow === owner) {
      lastFocusedWindow = null;
      const fallback = getActiveWindowRecord();
      lastFocusedWindow = fallback ? fallback.window : null;
    }
  });
  if (isDev) {
    owner.loadURL('http://localhost:5173');
  } else {
    owner.loadFile(path.join(frontendDir, 'index.html'));
  }
  return record;
}
// Ensure only one app instance handles PDF-open requests.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  // Capture any PDFs passed when the app is launched.
  const initialPdfs = findPdfs(process.argv);
  app.on('second-instance', (_event, argv) => {
    const files = findPdfs(argv);
    if (files.length > 0) {
      openPdfPaths(files);
      return;
    }
    const active = getActiveWindowRecord();
    if (active && !active.window.isDestroyed()) {
      if (active.window.isMinimized()) active.window.restore();
      active.window.focus();
    } else if (app.isReady()) {
      createWindow();
    }
  });

  function getTrustedRecord(event) {
    const owner = BrowserWindow.fromWebContents(event.sender);
    if (!owner || owner.isDestroyed()) return null;
    const record = windows.get(owner);
    if (!record || owner.webContents !== event.sender) return null;
    const frame = event.senderFrame;
    if (!frame || frame !== event.sender.mainFrame || !isAllowedNavigation(frame.url)) return null;
    return record;
  }

  ipcMain.handle('preview-print-pdf', (event, bytes) => {
    const record = getTrustedRecord(event);
    if (!record || (!isViewerUrl(event.senderFrame.url) && !isEditorUrl(event.senderFrame.url)) ||
        !(bytes instanceof Uint8Array) || bytes.length < 5 || bytes.length > MAX_PDF_BYTES ||
        !Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, 1024)).includes('%PDF-')) return false;
    return require('./pdf-print.cjs').openPrintPreview({ BrowserWindow, session, dialog }, record.window, bytes);
  });

  ipcMain.on('document-state', (event, state) => {
    const record = getTrustedRecord(event);
    if (!record) return;
    if (!state || typeof state !== 'object' || Array.isArray(state)) return;
    const keys = Object.keys(state).sort().join(',');
    const { workspace, name, dirty } = state;
    const combine = workspace === 'combine-pages';
    if ((workspace === 'none' || combine) && keys === 'workspace') {
      record.hasDocument = false;
      record.combineResult = null;
      record.window.setTitle(documentTitle(workspace, '', false));
      return;
    }
    if (!validDocumentName(name)) return;
    if (combine) {
      if (keys !== 'dirty,name,result,workspace' || typeof dirty !== 'boolean' ||
          typeof state.result !== 'boolean') return;
    } else if (workspace === 'viewer' ? keys !== 'name,workspace' :
        workspace !== 'editor' || keys !== 'dirty,name,workspace' || typeof dirty !== 'boolean') return;
    record.hasDocument = true;
    record.combineResult = combine && state.result ? { name } : null;
    record.window.setTitle(documentTitle(workspace, name, dirty));
  });

  ipcMain.on('has-pending-file', (event) => {
    const record = getTrustedRecord(event);
    event.returnValue = Boolean(record && record.pendingFiles.length > 0);
  });
  ipcMain.on('clear-pending-file', (event) => {
    const record = getTrustedRecord(event);
    if (!record) return;
    record.pendingFiles.length = 0;
  });

  // Safely open the canonical repository externally via IPC from our trusted main frame.
  ipcMain.on('open-external-url', (event, rawUrl) => {
    if (!getTrustedRecord(event)) return;
    if (typeof rawUrl === 'string' && isAllowedExternalUrl(rawUrl)) {
      shell.openExternal(rawUrl).catch(() => {
        console.error('Failed to open external URL.');
      });
    }
  });

  // Open Windows Default Apps settings so the user explicitly chooses any default PDF handler.
  ipcMain.handle('open-default-apps-settings', async (event) => {
    if (!getTrustedRecord(event) || process.platform !== 'win32') return false;
    try {
      await shell.openExternal('ms-settings:defaultapps');
      return true;
    } catch {
      console.error('Failed to open system default apps settings.');
      return false;
    }
  });

  // Open user-clicked PDF HTTP/HTTPS links externally only after explicit main-process confirmation.
  ipcMain.handle(
    'open-pdf-external-url',
    (event, rawUrl) => {
      const record = getTrustedRecord(event);
      if (!record) return { status: 'blocked', reason: 'Untrusted origin.' };
      return record.openPdfExternalUrl(event, rawUrl);
    },
  );

  // Scoped clipboard write IPC from verified main frame of the application.
  ipcMain.handle('copy-text', (event, rawText) => {
    if (!getTrustedRecord(event)) return false;
    if (typeof rawText !== 'string') return false;
    clipboard.writeText(rawText);
    return true;
  });

  // Synchronize viewer copy-permission status for native context menus per window.
  ipcMain.on('set-viewer-copy-allowed', (event, allowed) => {
    const record = getTrustedRecord(event);
    if (!record) return;
    record.viewerCopyAllowed = Boolean(allowed);
  });

  // Only accept readiness messages from our own renderer's main frame,
  // loaded from an allowed origin.
  ipcMain.on('renderer-ready', (event) => {
    const record = getTrustedRecord(event);
    if (!record) return;
    record.rendererReady = true;
    flushPendingFiles(record).catch(logQueueFailure);
  });
  app.whenReady().then(() => {
    configureSessionSecurity();
    setupApplicationMenu();
    if (initialPdfs.length > 0) {
      openPdfPaths(initialPdfs);
    } else {
      createWindow();
    }
  });
  app.on('window-all-closed', () => {
    app.quit();
  });
}
