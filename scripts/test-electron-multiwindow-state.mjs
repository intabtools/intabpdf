import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import { PDFDocument } from 'pdf-lib';

async function waitForServer(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Vite did not respond at ${url} within ${timeoutMs}ms`);
}

async function makePdf(dir, name, pages, label) {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`${label} Page ${i} of ${pages}`, { x: 60, y: 740, size: 18 });
  }
  const filePath = path.join(dir, name);
  fs.writeFileSync(filePath, await doc.save());
  return filePath;
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intab-mws-'));
const userDataDir = path.join(tmpDir, 'profile');
const vite = spawn('./node_modules/.bin/vite', ['--host', 'localhost', '--port', '5173', '--strictPort'], {
  stdio: 'ignore',
  env: { ...process.env, PATH: `${process.env.HOME}/.local/share/fnm/aliases/default/bin:${process.env.PATH}` },
});

let app;
try {
  await waitForServer('http://localhost:5173');
  const vPdfA = await makePdf(tmpDir, 'viewer-a.pdf', 3, 'Viewer Alpha');
  const vPdfB = await makePdf(tmpDir, 'viewer-b.pdf', 3, 'Viewer Beta');
  const ePdfA = await makePdf(tmpDir, 'editor-a.pdf', 1, 'Editor Alpha');
  const ePdfB = await makePdf(tmpDir, 'editor-b.pdf', 1, 'Editor Beta');

  // Launch Electron in --dev mode (Editor enabled without touching production dist/ gate)
  app = await electron.launch({
    args: [`--user-data-dir=${userDataDir}`, '.', '--dev', vPdfA, vPdfB],
  });

  // 1. Wait for both Viewer windows
  const deadline = Date.now() + 20000;
  while (app.windows().length < 2 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.equal(app.windows().length, 2);

  const getWinTitle = async (pwPage) => {
    const url = pwPage.url();
    const index = app.windows().indexOf(pwPage);
    return app.evaluate(({ BrowserWindow }, { idx }) => {
      const wins = BrowserWindow.getAllWindows();
      return wins[idx]?.getTitle() ?? '';
    }, { idx: index, url });
  };

  const findWin = async (part) => {
    const d = Date.now() + 15000;
    while (Date.now() < d) {
      const wins = app.windows();
      const osTitles = await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().map((w) => w.getTitle()),
      );
      const hit = osTitles.findIndex((t) => t.includes(part));
      if (hit !== -1 && wins[hit]) return wins[hit];
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`Timed out waiting for window titled *${part}*`);
  };

  const wA = await findWin('viewer-a.pdf');
  const wB = await findWin('viewer-b.pdf');

  // Wait for PDFs to render in both Viewer windows
  await wA.locator('.pg-item[data-page="1"]').waitFor();
  await wB.locator('.pg-item[data-page="1"]').waitFor();

  // Independent Viewer state: rotate + search + page jump in A; B must remain untouched
  await wA.getByRole('button', { name: 'Rotate view clockwise' }).click();
  await wA.getByRole('button', { name: /Find text in document/ }).click();
  await wA.locator('.viewer-search-bar input').fill('Alpha');
  await wA.getByRole('button', { name: 'Next page' }).click();
  await wA.waitForTimeout(250);

  const bSearchVisible = await wB.locator('.viewer-search-bar').isVisible();
  const aPageText = (await wA.locator('.vtb-page-badge').textContent())?.trim() ?? '';
  const bPageText = (await wB.locator('.vtb-page-badge').textContent())?.trim() ?? '';
  assert.equal(bSearchVisible, false, 'Search in Window A must not open search in Window B');
  assert.match(aPageText, /^2\b/, `Expected Window A on page 2, got ${aPageText}`);
  assert.match(bPageText, /^1\b/, `Expected Window B on page 1, got ${bPageText}`);
  assert.equal(await getWinTitle(wA), 'viewer-a.pdf — InTabPDF');
  assert.equal(await getWinTitle(wB), 'viewer-b.pdf — InTabPDF');
  console.log('PASS_VIEWER_INDEPENDENCE');

  // 2. Verify File -> New Window menu accelerator is CmdOrCtrl+N
  const accel = await app.evaluate(({ Menu }) => {
    const fileItem = Menu.getApplicationMenu().items.find((i) => i.label === 'File');
    return fileItem.submenu.items.find((i) => i.label === 'New Window')?.accelerator ?? null;
  });
  assert.equal(accel, 'CmdOrCtrl+N');
  console.log('PASS_MENU_ACCEL:', accel);

  // 3. Independent Editor state in the two windows (navigate each to /editor and load distinct PDFs)
  await wA.goto('http://localhost:5173/editor');
  await wB.goto('http://localhost:5173/editor');
  await wA.locator('.ed input[type=file]').first().setInputFiles(ePdfA);
  await wB.locator('.ed input[type=file]').first().setInputFiles(ePdfB);
  await wA.getByRole('button', { name: 'Add text' }).waitFor();
  await wB.getByRole('button', { name: 'Add text' }).waitFor();

  // Add unsaved text edit in Window A ONLY
  await wA.getByRole('button', { name: 'Add text' }).click();
  const inlineA = wA.getByLabel('Inline text editor');
  await inlineA.fill('Only In Window A');
  await inlineA.press('Control+Enter');
  await wA.waitForTimeout(250);

  const titleSet = async () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => w.getTitle()).sort(),
    );

  const editorTitles = await titleSet();
  console.log('EDITOR_TITLES:', JSON.stringify(editorTitles));
  assert.deepEqual(editorTitles, ['* editor-a.pdf — InTabPDF Editor', 'editor-b.pdf — InTabPDF Editor']);
  assert.equal(await wA.getByRole('button', { name: 'Undo' }).isEnabled(), true);
  assert.equal(await wB.getByRole('button', { name: 'Undo' }).isEnabled(), false);
  assert.equal(await wB.locator('.ed-paper svg text').count(), 0);
  console.log('PASS_EDITOR_INDEPENDENCE');

  // 4. Verify unsaved-change close confirmation fires for the dirty window only
  await app.evaluate(({ BrowserWindow, dialog }) => {
    const calls = [];
    let nextChoice = 0; // First call: Stay (cancel close)
    const orig = dialog.showMessageBoxSync.bind(dialog);
    dialog.showMessageBoxSync = (win, opts) => {
      calls.push({ title: win.getTitle(), message: opts?.message });
      return nextChoice;
    };
    globalThis.__mwTest = { setNext: (c) => { nextChoice = c; }, calls, orig };
    const winA = BrowserWindow.getAllWindows().find((w) => w.getTitle().includes('editor-a.pdf'));
    setTimeout(() => winA.close(), 20);
  });
  await wA.waitForTimeout(400);
  const dialogLog = await app.evaluate(() => globalThis.__mwTest.calls.length);
  assert.equal(dialogLog, 1, 'Dirty Editor close must prompt unsaved-change confirmation');
  assert.equal(app.windows().length, 2, 'Cancelling unsaved close must keep Window A open');
  assert.deepEqual(await titleSet(), ['* editor-a.pdf — InTabPDF Editor', 'editor-b.pdf — InTabPDF Editor']);
  console.log('PASS_UNSAVED_CLOSE_CANCEL');

  // Confirm discard (choice = 1) closes ONLY Window A; Window B stays open and intact
  await app.evaluate(({ BrowserWindow }) => {
    globalThis.__mwTest.setNext(1);
    const winA = BrowserWindow.getAllWindows().find((w) => w.getTitle().includes('editor-a.pdf'));
    setTimeout(() => winA.close(), 20);
  });
  const closeDeadline = Date.now() + 5000;
  while (app.windows().length > 1 && Date.now() < closeDeadline) {
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.equal(app.windows().length, 1, 'Confirming discard must close only Window A');
  assert.deepEqual(await titleSet(), ['editor-b.pdf — InTabPDF Editor']);
  console.log('PASS_UNSAVED_CLOSE_CONFIRM');

  // 5. Restore dialog handler & verify Ctrl+N creates one new empty Home window (via menu click since Playwright keyboard doesn't trigger native Linux menu accelerator)
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = globalThis.__mwTest.orig;
  });
  await app.evaluate(({ Menu }) => {
    const fileItem = Menu.getApplicationMenu().items.find((i) => i.label === 'File');
    fileItem.submenu.items.find((i) => i.label === 'New Window').click();
  });
  const nwDeadline = Date.now() + 10000;
  while (app.windows().length < 2 && Date.now() < nwDeadline) {
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.equal(app.windows().length, 2);
  console.log('ALL_MULTIWINDOW_STATE_TESTS_PASSED');
} finally {
  if (app) await app.close();
  vite.kill('SIGTERM');
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
