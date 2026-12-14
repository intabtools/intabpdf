import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';

const dir = resolve(__dirname, '../../electron');
const entry = resolve(dir, 'main.cjs');
const localRequire = createRequire(entry);
const bundled = resolve(dir, '../dist/index.html');

async function start(isPackaged: boolean, dev: boolean) {
  const mainFrame = { url: pathToFileURL(bundled).href };
  const webContents = { mainFrame, on: vi.fn(), setWindowOpenHandler: vi.fn(), send: vi.fn() };
  const loadFile = vi.fn(), loadURL = vi.fn(), log = vi.fn();
  const ipc = new Map<string, (event: unknown) => void>();
  const onBeforeRequest = vi.fn();
  const electron = {
    app: { isPackaged, requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), on: vi.fn() },
    ipcMain: { on: ipc.set.bind(ipc), handle: vi.fn() },
    session: { defaultSession: {
      webRequest: { onBeforeRequest }, setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(),
    } },
    BrowserWindow: class {
      webContents = webContents;
      loadFile = loadFile;
      loadURL = loadURL;
      isDestroyed = () => false;
      on = vi.fn();
      setMenuBarVisibility = vi.fn();
      removeMenu = vi.fn();
      setTitle = vi.fn();
    },
  };
  const fs = { promises: { stat: vi.fn().mockRejectedValue(new Error('private-fixture.pdf')) } };
  runInNewContext(readFileSync(entry, 'utf8'), {
    __dirname: dir, URL, console: { error: log }, queueMicrotask,
    process: { argv: ['reader', ...(dev ? ['--dev'] : []), 'private-fixture.pdf'], env: { INTAB_TEST_DIST: 'fixture' } },
    require: (id: string) => id === 'electron' ? electron : id === 'fs' ? fs : localRequire(id),
  });
  await Promise.resolve();
  const event = { sender: webContents, senderFrame: mainFrame, returnValue: false };
  return { loadFile, loadURL, event, ipc, log, onBeforeRequest };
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
