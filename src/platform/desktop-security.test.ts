import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { documentBasename } from './useDocumentTitle';
import { expect, it, vi } from 'vitest';

const dir = resolve(__dirname, '../../electron');
const entry = resolve(dir, 'main.cjs');
const localRequire = createRequire(entry);
const bundled = resolve(dir, '../dist/index.html');

async function start(isPackaged: boolean, dev: boolean) {
  const mainFrame = { url: pathToFileURL(bundled).href };
  const webContents = { mainFrame, on: vi.fn(), setWindowOpenHandler: vi.fn(), send: vi.fn() };
  const loadFile = vi.fn(), loadURL = vi.fn(), log = vi.fn();
  const ipc = new Map<string, (event: unknown, state?: unknown) => void>();
  const handlers = new Map<string, (event: unknown, data: unknown) => unknown>();
  const owners = new Map<unknown, unknown>();
  const setTitle = vi.fn();
  const onBeforeRequest = vi.fn();
  const onSession = vi.fn();
  const electron = {
    app: { isPackaged, requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), on: vi.fn() },
    ipcMain: { on: ipc.set.bind(ipc), handle: handlers.set.bind(handlers) },
    Menu: {
      buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
      setApplicationMenu: vi.fn(),
    },
    nativeTheme: { shouldUseDarkColors: false },
    session: { defaultSession: {
      on: onSession, webRequest: { onBeforeRequest }, setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(),
    } },
    BrowserWindow: class {
      constructor() { owners.set(webContents, this); }
      static fromWebContents = (sender: unknown) => owners.get(sender) ?? null;
      webContents = webContents;
      loadFile = loadFile;
      loadURL = loadURL;
      isDestroyed = () => false;
      isMinimized = () => false;
      restore = vi.fn();
      focus = vi.fn();
      on = vi.fn();
      setMenuBarVisibility = vi.fn();
      removeMenu = vi.fn();
      setTitle = setTitle;
    },
  };
  const fs = { promises: { stat: vi.fn().mockRejectedValue(new Error('private-fixture.pdf')) } };
  runInNewContext(readFileSync(entry, 'utf8'), {
    __dirname: dir, URL, Uint8Array, Buffer, console: { error: log }, queueMicrotask,
    process: { argv: ['reader', ...(dev ? ['--dev'] : []), 'private-fixture.pdf'], env: { INTAB_TEST_DIST: 'fixture' } },
    require: (id: string) => id === 'electron' ? electron : id === 'fs' ? fs : localRequire(id),
  });
  await Promise.resolve();
  const event = { sender: webContents, senderFrame: mainFrame, returnValue: false };
  return { loadFile, loadURL, event, onSession, ipc, handlers, log, onBeforeRequest, setTitle };
}

it('uses the bundled frontend and rejects dev requests in packaged builds even with --dev', async () => {
  const { loadFile, loadURL, onBeforeRequest } = await start(true, true);
  expect(loadFile).toHaveBeenCalledWith(bundled);
  expect(loadURL).not.toHaveBeenCalled();
  const check = onBeforeRequest.mock.calls[0][0];
  check({ url: 'http://localhost:5173/' }, (result: { cancel: boolean }) => expect(result.cancel).toBe(true));
  check({ url: pathToFileURL(bundled).href }, (result: { cancel: boolean }) => expect(result.cancel).toBe(false));
  expect((await start(false, true)).loadURL).toHaveBeenCalledWith('http://localhost:5173');
  expect((await start(false, false)).loadFile).toHaveBeenCalledWith(resolve('fixture/index.html'));
});

it('only the trusted main frame may inspect or clear pending files', async () => {
  const { ipc, event } = await start(true, false);
  const other = { ...event, senderFrame: { ...event.senderFrame } };
  ipc.get('has-pending-file')!(other);
  expect(other.returnValue).toBe(false);
  ipc.get('clear-pending-file')!(other);
  ipc.get('has-pending-file')!(event);
  expect(event.returnValue).toBe(true);
  event.senderFrame.url = 'https://example.invalid/';
  ipc.get('has-pending-file')!(event);
  expect(event.returnValue).toBe(false);
});

it('keeps local paths and raw errors out of desktop logs on read failure', async () => {
  const { ipc, event, log } = await start(true, false);
  ipc.get('renderer-ready')!(event);
  await vi.waitFor(() => expect(event.sender.send).toHaveBeenCalledWith('open-pdf-error', expect.anything()));
  expect(log.mock.calls.flat().join(' ')).not.toContain('private-fixture');
});

it('restricts native window state to the trusted sending frame and bounded document basenames', async () => {
  const { ipc, event, setTitle } = await start(true, false);
  const update = ipc.get('document-state')!;
  const name = '訂正 & café — (A) 😀.pdf';
  expect(documentBasename('C:\\private\\' + name)).toBe(name);
  expect(documentBasename('/private/\u202e' + name)).toBe(name);
  const long = documentBasename('😀'.repeat(500) + '.pdf');
  expect(long.length).toBeLessThanOrEqual(512);
  expect(long.endsWith('.pdf')).toBe(true);
  const viewer = { workspace: 'viewer', name };
  const editor = { workspace: 'editor', name, dirty: false };
  update(event, viewer);
  expect(setTitle).toHaveBeenLastCalledWith(name + ' — InTabPDF');
  update(event, editor);
  expect(setTitle).toHaveBeenLastCalledWith(name + ' — InTabPDF Editor');
  update(event, { ...editor, dirty: true });
  expect(setTitle).toHaveBeenLastCalledWith('* ' + name + ' — InTabPDF Editor');
  setTitle.mockClear();
  update({ ...event, sender: {} }, viewer);
  update({ ...event, senderFrame: { ...event.senderFrame } }, viewer);
  for (const bad of [null, [], { workspace: 'none', name }, { ...viewer, windowId: 1 },
    { ...viewer, dirty: true }, { ...editor, dirty: 1 }, { workspace: 'custom', name },
    ...['', 'x'.repeat(513), 'a/b.pdf', 'c:\\b.pdf', 'a\nb.pdf', 'a\u202eb.pdf'].map(name => ({ ...viewer, name }))]) {
    update(event, bad);
  }
  expect(setTitle).not.toHaveBeenCalled();
  update(event, { workspace: 'none' });
  expect(setTitle).toHaveBeenCalledWith('InTabPDF');
  event.senderFrame.url = 'https://example.invalid/';
  update(event, viewer);
  expect(setTitle).toHaveBeenCalledTimes(1);
  const navigation = event.sender.on.mock.calls.find(([key]) => key === 'did-start-navigation')![1];
  navigation({}, '', false, true);
  expect(setTitle).toHaveBeenLastCalledWith('InTabPDF');
});

it('accepts print IPC only on trusted Viewer main frames with a bounded PDF payload', async () => {
  const { handlers, event } = await start(true, false);
  const preview = handlers.get('preview-print-pdf')!;
  const bytes = Buffer.from('%PDF-1.7');
  expect(preview(event, bytes)).toBe(false);
  event.senderFrame.url += '#/viewer';
  expect(preview({ ...event, senderFrame: { ...event.senderFrame } }, bytes)).toBe(false);
  expect(preview({ ...event, sender: {} }, bytes)).toBe(false);
  for (const payload of [null, 'file:///document.pdf', new Uint8Array(0), Buffer.from('HTML text')]) {
    expect(preview(event, payload)).toBe(false);
  }
});

it('opens Windows default apps settings only on win32 from trusted main frames', async () => {
  const { handlers, event } = await start(true, false);
  const openDefaults = handlers.get('open-default-apps-settings')!;
  expect(await openDefaults(event, undefined)).toBe(false);
  expect(await openDefaults({ ...event, senderFrame: { ...event.senderFrame } }, undefined)).toBe(false);
});

it('tracks Combine source and saved basenames only for the current trusted window and result', async () => {
  const { ipc, event, setTitle, onSession } = await start(true, false);
  const update = ipc.get('document-state')!;
  const source = { workspace: 'combine-pages', name: 'Notes.pdf', dirty: false, result: false };
  update(event, { workspace: 'combine-pages' });
  expect(setTitle).toHaveBeenLastCalledWith('Combine Pages — InTabPDF');
  update(event, source);
  expect(setTitle).toHaveBeenLastCalledWith('Notes.pdf — Combine Pages — InTabPDF');
  update(event, { ...source, dirty: true });
  expect(setTitle).toHaveBeenLastCalledWith('* Notes.pdf — Combine Pages — InTabPDF');
  setTitle.mockClear();
  update({ ...event, senderFrame: { ...event.senderFrame } }, source);
  for (const bad of [{ ...source, name: 'C:\\private\\a.pdf' }, { ...source, name: '/a.pdf' },
    { ...source, name: 'a\u202eb' }, { ...source, dirty: 1 }, { ...source, result: 1 }, { ...source, id: 3 }]) {
    update(event, bad);
  }
  expect(setTitle).not.toHaveBeenCalled();

  const result = { ...source, result: true, name: 'combined.pdf', dirty: true };
  const download = onSession.mock.calls.find(([key]) => key === 'will-download')![1];
  const begin = () => {
    const once = vi.fn();
    download({}, { getFilename: () => result.name, getURL: () => 'blob:null/fixture',
      getSavePath: () => '/private/renamed.pdf', once }, event.sender);
    return once.mock.calls[0][1];
  };
  update(event, result);
  begin()({}, 'cancelled');
  expect(setTitle).toHaveBeenLastCalledWith('* combined.pdf — Combine Pages — InTabPDF');
  begin()({}, 'completed');
  expect(setTitle).toHaveBeenLastCalledWith('renamed.pdf — Combine Pages — InTabPDF');
  const finish = begin();
  update(event, { workspace: 'none' });
  finish({}, 'completed');
  expect(setTitle).toHaveBeenLastCalledWith('InTabPDF');
});
