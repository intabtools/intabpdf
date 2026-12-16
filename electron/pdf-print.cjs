// One transient native Chromium PDF viewer. It has no preload, file access,
// network fallback, persistent session, or access to the application origin.
const printUrl = 'https://print.invalid/document.pdf';
let preview;

async function openPrintPreview({ BrowserWindow, session, dialog }, owner, bytes) {
  if (!owner || owner.isDestroyed()) return false;
  if (preview && !preview.isDestroyed()) {
    preview.focus();
    return false;
  }
  const partition = session.fromPartition('pdf-print', { cache: false });
  partition.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
  partition.setPermissionCheckHandler(() => false);
  partition.webRequest.onBeforeRequest((details, reply) => {
    reply({ cancel: details.url !== printUrl &&
      !details.url.startsWith('chrome://resources/') &&
      !details.url.startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/') });
  });
  const window = new BrowserWindow({
    parent: owner, width: 920, height: 760, show: false, title: 'Print PDF — InTabPDF',
    webPreferences: {
      session: partition, sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, plugins: true, spellcheck: false,
    },
  });
  preview = window;
  const contents = window.webContents;
  window.removeMenu();
  window.on('page-title-updated', event => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  contents.on('will-redirect', event => event.preventDefault());
  contents.on('will-attach-webview', event => event.preventDefault());
  const close = () => { if (!window.isDestroyed()) window.destroy(); };
  owner.once('closed', close);
  contents.once('render-process-gone', close);
  window.once('closed', () => {
    owner.removeListener('closed', close);
    partition.protocol.unhandle('https');
    preview = undefined;
  });
  // The native viewer's own Print button is enabled after PDFium finishes
  // loading. Never guess readiness with a timeout or print the app renderer.
  let printing = false;
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta) || input.key.toLowerCase() !== 'p') return;
    event.preventDefault();
    if (printing || input.isAutoRepeat) return;
    printing = true;
    contents.print({ silent: false }, (success, reason) => {
      printing = false;
      if (!success && !/cancel/i.test(reason || '') && !window.isDestroyed()) {
        void dialog.showMessageBox(window, { type: 'error', message: 'Could not print this PDF.' });
      }
    });
  });
  try {
    // Intercept the exact URL in memory. No document path or URL comes from IPC.
    partition.protocol.handle('https', request =>
      request.url === printUrl && request.method === 'GET'
        ? new Response(bytes, { headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store' } })
        : Response.error());
    await window.loadURL(printUrl);
    if (window.isDestroyed()) return false;
    window.show();
    return true;
  } catch {
    close();
    return false;
  }
}
module.exports = { openPrintPreview };
