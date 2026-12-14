import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const electronSecurity = require('../../electron/security.cjs') as {
  isAllowedExternalUrl: (rawUrl: string) => boolean;
  validatePdfExternalUrl: (
    rawUrl: string,
  ) =>
    | { ok: true; normalizedUrl: string; protocol: 'http:' | 'https:' }
    | { ok: false; reason: string };
  buildPdfExternalLinkDialogOptions: (
    normalizedUrl: string,
    protocol: 'http:' | 'https:',
  ) => {
    type: string;
    title: string;
    message: string;
    detail: string;
    buttons: string[];
    defaultId: number;
    cancelId: number;
    noLink: boolean;
  };
  createOpenPdfExternalUrlHandler: (deps: {
    getWindow: () => MockBrowserWindow | null;
    isAllowedNavigation: (url: string) => boolean;
    dialog: { showMessageBox: ReturnType<typeof vi.fn> };
    shell: { openExternal: ReturnType<typeof vi.fn> };
    logger?: { error?: ReturnType<typeof vi.fn> };
  }) => (event: MockIpcEvent | null, rawUrl: unknown) => Promise<{ status: string; reason?: string }>;
};

interface MockWebContents {
  mainFrame: { url: string };
}

interface MockBrowserWindow {
  webContents: MockWebContents;
  isDestroyed: () => boolean;
}

interface MockIpcEvent {
  sender: unknown;
  senderFrame: { url: string } | null;
}

function createHarness(options?: {
  dialogResponse?: number;
  dialogError?: Error;
  openExternalError?: Error;
  windowDestroyed?: boolean;
  missingWindow?: boolean;
}) {
  const mainFrame = { url: 'file:///app/dist/index.html' };
  const webContents: MockWebContents = { mainFrame };
  const win: MockBrowserWindow = {
    webContents,
    isDestroyed: () => Boolean(options?.windowDestroyed),
  };
  const showMessageBox = options?.dialogError
    ? vi.fn().mockRejectedValue(options.dialogError)
    : vi.fn().mockResolvedValue({ response: options?.dialogResponse ?? 0 });
  const openExternal = options?.openExternalError
    ? vi.fn().mockRejectedValue(options.openExternalError)
    : vi.fn().mockResolvedValue(undefined);

  const handler = electronSecurity.createOpenPdfExternalUrlHandler({
    getWindow: () => (options?.missingWindow ? null : win),
    isAllowedNavigation: (url: string) => url.startsWith('file:///app/dist/'),
    dialog: { showMessageBox },
    shell: { openExternal },
    logger: { error: vi.fn() },
  });

  const trustedEvent: MockIpcEvent = {
    sender: webContents,
    senderFrame: mainFrame,
  };

  return { handler, trustedEvent, win, webContents, mainFrame, showMessageBox, openExternal };
}

describe('Electron External PDF Link Security Policy & IPC Handler', () => {
  it('keeps the existing application open-external-url allowlist unchanged', () => {
    expect(electronSecurity.isAllowedExternalUrl('https://github.com/intabtools/intabpdf')).toBe(true);
    expect(electronSecurity.isAllowedExternalUrl('https://github.com/intabtools/intabpdf/releases')).toBe(true);
    expect(electronSecurity.isAllowedExternalUrl('https://www.google.com/search?q=pdf')).toBe(true);
    expect(electronSecurity.isAllowedExternalUrl('https://google.com/search?q=pdf')).toBe(true);

    expect(electronSecurity.isAllowedExternalUrl('https://github.com:8443/intabtools/intabpdf')).toBe(false);
    expect(electronSecurity.isAllowedExternalUrl('https://user:fixture@google.com/search')).toBe(false);
    expect(electronSecurity.isAllowedExternalUrl('https://example.com')).toBe(false);
    expect(electronSecurity.isAllowedExternalUrl('https://github.com/other/repo')).toBe(false);
    expect(electronSecurity.isAllowedExternalUrl('https://google.com')).toBe(false);
    expect(electronSecurity.isAllowedExternalUrl('http://github.com/intabtools/intabpdf')).toBe(false);
    expect(electronSecurity.isAllowedExternalUrl('javascript:alert(1)')).toBe(false);
    expect(electronSecurity.isAllowedExternalUrl('file:///etc/passwd')).toBe(false);
  });

  it('rejects dangerous, unsupported, malformed, and credential-bearing URLs without prompting or opening', async () => {
    const { handler, trustedEvent, showMessageBox, openExternal } = createHarness({ dialogResponse: 1 });

    const rejectedInputs: unknown[] = [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,<script>alert(1)</script>',
      'mailto:user@example.com',
      'intent://open#Intent;scheme=https;end',
      'smb://fileserver/share/doc.pdf',
      'blob:https://example.com/uuid',
      'not a url',
      '',
      '   ',
      null,
      123,
      'https://example.com/\nline-break',
      'https://user:secret@example.com/login',
      'https://admin@example.com/admin',
      'http://:secret@example.com',
    ];

    for (const input of rejectedInputs) {
      const result = await handler(trustedEvent, input);
      expect(result.status).toBe('blocked');
      expect(result.reason).toBeTruthy();
    }

    expect(showMessageBox).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('prompts with the full normalized HTTPS URL, defaults to Cancel, and opens only when confirmed', async () => {
    const cancelledHarness = createHarness({ dialogResponse: 0 });
    const cancelledRes = await cancelledHarness.handler(
      cancelledHarness.trustedEvent,
      '  https://example.com/docs/report?page=2#sec  ',
    );
    expect(cancelledRes).toEqual({ status: 'cancelled' });
    expect(cancelledHarness.showMessageBox).toHaveBeenCalledTimes(1);
    const [dialogWin, dialogOpts] = cancelledHarness.showMessageBox.mock.calls[0];
    expect(dialogWin).toBe(cancelledHarness.win);
    expect(dialogOpts.defaultId).toBe(0);
    expect(dialogOpts.cancelId).toBe(0);
    expect(dialogOpts.buttons[0]).toBe('Cancel');
    expect(dialogOpts.detail).toContain('https://example.com/docs/report?page=2#sec');
    expect(cancelledHarness.openExternal).not.toHaveBeenCalled();

    const confirmedHarness = createHarness({ dialogResponse: 1 });
    const openedRes = await confirmedHarness.handler(
      confirmedHarness.trustedEvent,
      'https://example.com/docs/report?page=2#sec',
    );
    expect(openedRes).toEqual({ status: 'opened' });
    expect(confirmedHarness.openExternal).toHaveBeenCalledTimes(1);
    expect(confirmedHarness.openExternal).toHaveBeenCalledWith(
      'https://example.com/docs/report?page=2#sec',
    );
  });

  it('clearly warns about unencrypted HTTP destinations before opening', async () => {
    const harness = createHarness({ dialogResponse: 1 });
    const res = await harness.handler(harness.trustedEvent, 'http://legacy.example.com/spec');

    expect(res).toEqual({ status: 'opened' });
    expect(harness.showMessageBox).toHaveBeenCalledTimes(1);
    const [, dialogOpts] = harness.showMessageBox.mock.calls[0];
    expect(dialogOpts.type).toBe('warning');
    expect(dialogOpts.title.toLowerCase()).toContain('http');
    expect(dialogOpts.message.toLowerCase()).toContain('unencrypted http');
    expect(dialogOpts.detail).toContain('http://legacy.example.com/spec');
    expect(dialogOpts.detail.toLowerCase()).toContain('unencrypted');
    expect(dialogOpts.defaultId).toBe(0);
    expect(dialogOpts.cancelId).toBe(0);
    expect(harness.openExternal).toHaveBeenCalledWith('http://legacy.example.com/spec');
  });

  it('returns failed if shell.openExternal rejects without throwing an unhandled error', async () => {
    const harness = createHarness({
      dialogResponse: 1,
      openExternalError: new Error('OS handler failed'),
    });

    const res = await harness.handler(harness.trustedEvent, 'https://example.com/fail');
    expect(res.status).toBe('failed');
    expect(res.reason).toBeTruthy();
  });

  it('returns failed and never calls shell.openExternal when dialog.showMessageBox rejects', async () => {
    const harness = createHarness({
      dialogError: new Error('Dialog backend error'),
    });

    const res = await harness.handler(harness.trustedEvent, 'https://example.com/dialog-error');
    expect(res.status).toBe('failed');
    expect(res.reason).toBeTruthy();
    expect(harness.showMessageBox).toHaveBeenCalledTimes(1);
    expect(harness.openExternal).not.toHaveBeenCalled();
  });

  it('treats unexpected dialog responses (e.g., 2, -1, undefined) as cancelled without opening', async () => {
    const unexpectedResults: Array<Record<string, unknown>> = [
      { response: 2 },
      { response: -1 },
      { response: undefined },
      {},
    ];

    for (const rawDialogResult of unexpectedResults) {
      const mainFrame = { url: 'file:///app/dist/index.html' };
      const webContents = { mainFrame };
      const win = { webContents, isDestroyed: () => false };
      const showMessageBox = vi.fn().mockResolvedValue(rawDialogResult);
      const openExternal = vi.fn().mockResolvedValue(undefined);
      const handler = electronSecurity.createOpenPdfExternalUrlHandler({
        getWindow: () => win,
        isAllowedNavigation: (url: string) => url.startsWith('file:///app/dist/'),
        dialog: { showMessageBox },
        shell: { openExternal },
        logger: { error: vi.fn() },
      });

      const res = await handler(
        { sender: webContents, senderFrame: mainFrame },
        'https://example.com/unexpected',
      );
      expect(res).toEqual({ status: 'cancelled' });
      expect(openExternal).not.toHaveBeenCalled();
    }
  });

  it('prevents overlapping confirmation dialogs during concurrent requests and resets afterward', async () => {
    const mainFrame = { url: 'file:///app/dist/index.html' };
    const webContents = { mainFrame };
    const win = { webContents, isDestroyed: () => false };

    let resolveFirstDialog!: (value: { response: number }) => void;
    const firstDialogPromise = new Promise<{ response: number }>((resolve) => {
      resolveFirstDialog = resolve;
    });

    const showMessageBox = vi
      .fn()
      .mockReturnValueOnce(firstDialogPromise)
      .mockResolvedValueOnce({ response: 1 });
    const openExternal = vi.fn().mockResolvedValue(undefined);

    const handler = electronSecurity.createOpenPdfExternalUrlHandler({
      getWindow: () => win,
      isAllowedNavigation: (url: string) => url.startsWith('file:///app/dist/'),
      dialog: { showMessageBox },
      shell: { openExternal },
      logger: { error: vi.fn() },
    });
    const trustedEvent = { sender: webContents, senderFrame: mainFrame };

    const firstCall = handler(trustedEvent, 'https://example.com/first');
    const secondResult = await handler(trustedEvent, 'https://example.com/second');

    expect(secondResult).toEqual({ status: 'cancelled' });
    expect(showMessageBox).toHaveBeenCalledTimes(1);
    expect(openExternal).not.toHaveBeenCalled();

    resolveFirstDialog({ response: 1 });
    const firstResult = await firstCall;
    expect(firstResult).toEqual({ status: 'opened' });
    expect(openExternal).toHaveBeenCalledTimes(1);
    expect(openExternal).toHaveBeenCalledWith('https://example.com/first');

    // Subsequent sequential call prompts cleanly once first dialog finishes
    const thirdResult = await handler(trustedEvent, 'https://example.com/after');
    expect(thirdResult).toEqual({ status: 'opened' });
    expect(showMessageBox).toHaveBeenCalledTimes(2);
    expect(openExternal).toHaveBeenCalledTimes(2);
    expect(openExternal).toHaveBeenLastCalledWith('https://example.com/after');
  });

  it('rejects requests from untrusted senders, subframes, untrusted origins, or destroyed windows', async () => {
    const harness = createHarness({ dialogResponse: 1 });

    // Wrong webContents sender
    expect(
      (
        await harness.handler(
          { sender: {}, senderFrame: harness.mainFrame },
          'https://example.com',
        )
      ).status,
    ).toBe('blocked');

    // Non-mainFrame (e.g. iframe)
    expect(
      (
        await harness.handler(
          { sender: harness.webContents, senderFrame: { url: 'file:///app/dist/index.html' } },
          'https://example.com',
        )
      ).status,
    ).toBe('blocked');

    // Untrusted sender URL
    harness.mainFrame.url = 'https://evil.example/phish.html';
    expect(
      (await harness.handler(harness.trustedEvent, 'https://example.com')).status,
    ).toBe('blocked');

    // Destroyed or missing window
    const destroyedHarness = createHarness({ dialogResponse: 1, windowDestroyed: true });
    expect(
      (await destroyedHarness.handler(destroyedHarness.trustedEvent, 'https://example.com')).status,
    ).toBe('blocked');

    const missingWinHarness = createHarness({ dialogResponse: 1, missingWindow: true });
    expect(
      (await missingWinHarness.handler(missingWinHarness.trustedEvent, 'https://example.com')).status,
    ).toBe('blocked');

    expect(harness.showMessageBox).not.toHaveBeenCalled();
    expect(harness.openExternal).not.toHaveBeenCalled();
  });

  it('wires preload openPdfExternalUrl and main ipcMain handle separately from open-external-url', () => {
    const rootDir = resolve(__dirname, '../..');
    const mainSource = readFileSync(resolve(rootDir, 'electron/main.cjs'), 'utf8');
    const preloadSource = readFileSync(resolve(rootDir, 'electron/preload.cjs'), 'utf8');

    expect(mainSource).toContain("ipcMain.handle(\n    'open-pdf-external-url'");
    expect(mainSource).toContain('createOpenPdfExternalUrlHandler');
    expect(mainSource).toContain("ipcMain.on('open-external-url'");

    expect(preloadSource).toContain("ipcRenderer.invoke('open-pdf-external-url'");
    expect(preloadSource).toContain("ipcRenderer.send('open-external-url'");
  });
});
