import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import { PDFDocument } from 'pdf-lib';

async function makePdfFile(dir, name, text) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawText(text, { x: 60, y: 740, size: 18 });
  const filePath = path.join(dir, name);
  fs.writeFileSync(filePath, await doc.save());
  return filePath;
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intab-mw-'));
const userDataDir = path.join(tmpDir, 'profile');
let app;
try {
  const pdf1 = await makePdfFile(tmpDir, 'First Doc.pdf', 'Window One Content');
  const pdf2 = await makePdfFile(tmpDir, 'Über Doc 2.pdf', 'Window Two Content');
  const pdf3 = await makePdfFile(tmpDir, 'Third Doc.pdf', 'Window Three Content');

  // 1. Launch single Electron app with TWO PDF paths (spaces + Unicode)
  app = await electron.launch({
    args: [`--user-data-dir=${userDataDir}`, '.', pdf1, pdf2],
  });

  // Wait for both independent BrowserWindows
  const deadline = Date.now() + 15000;
  while (app.windows().length < 2 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.equal(app.windows().length, 2, `Expected 2 windows, got ${app.windows().length}`);

  const titles = async () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => w.getTitle()).sort(),
    );

  // Wait for both per-window titles to reflect their respective documents
  const titleDeadline = Date.now() + 15000;
  let currentTitles = [];
  while (Date.now() < titleDeadline) {
    currentTitles = await titles();
    if (
      currentTitles.some((t) => t.includes('First Doc.pdf')) &&
      currentTitles.some((t) => t.includes('Über Doc 2.pdf'))
    ) {
      break;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  console.log('INITIAL_TITLES:', JSON.stringify(currentTitles));
  assert.deepEqual(currentTitles, ['First Doc.pdf — InTabPDF', 'Über Doc 2.pdf — InTabPDF']);

  // Verify security settings remain intact on every window
  const securityOk = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().every((w) => {
      const prefs = w.webContents.getLastWebPreferences();
      return prefs.contextIsolation === true && prefs.sandbox === true && prefs.nodeIntegration === false;
    }),
  );
  assert.equal(securityOk, true, 'All windows must preserve contextIsolation, sandbox, and nodeIntegration=false');

  // 2. Trigger File -> New Window menu item to open a 3rd independent empty Home window
  await app.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu();
    const fileItem = menu.items.find((i) => i.label === 'File');
    const newWin = fileItem.submenu.items.find((i) => i.label === 'New Window');
    if (!newWin) throw new Error('Missing New Window menu item');
    newWin.click();
  });

  const w3Deadline = Date.now() + 10000;
  while (app.windows().length < 3 && Date.now() < w3Deadline) {
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.equal(app.windows().length, 3, 'Expected 3 windows after File -> New Window');
  currentTitles = await titles();
  console.log('AFTER_NEW_WINDOW:', JSON.stringify(currentTitles));
  assert.deepEqual(currentTitles, ['First Doc.pdf — InTabPDF', 'InTabPDF', 'Über Doc 2.pdf — InTabPDF']);

  // 3. Close one document window and verify the other two stay alive and untouched
  await app.evaluate(({ BrowserWindow }) => {
    const target = BrowserWindow.getAllWindows().find((w) => w.getTitle().includes('First Doc.pdf'));
    target.close();
  });
  const closeDeadline = Date.now() + 5000;
  while (Date.now() < closeDeadline) {
    currentTitles = await titles();
    if (currentTitles.length === 2) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  console.log('AFTER_CLOSE_ONE:', JSON.stringify(currentTitles));
  assert.deepEqual(currentTitles, ['InTabPDF', 'Über Doc 2.pdf — InTabPDF']);

  // 4. Simulate second-instance opening pdf3 -> reuses the empty Home window without touching pdf2
  await app.evaluate(({ app: electronApp }, p3) => {
    electronApp.emit('second-instance', {}, ['/app/intabpdf', p3]);
  }, pdf3);
  const sDeadline = Date.now() + 15000;
  while (Date.now() < sDeadline) {
    currentTitles = await titles();
    if (currentTitles.some((t) => t.includes('Third Doc.pdf'))) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  console.log('AFTER_SECOND_INSTANCE:', JSON.stringify(currentTitles));
  assert.deepEqual(currentTitles, ['Third Doc.pdf — InTabPDF', 'Über Doc 2.pdf — InTabPDF']);

  // Confirm zero window leak (reused empty Home window -> still 2 windows)
  assert.equal(app.windows().length, 2, 'Expected empty Home window to be reused on second-instance');
  console.log('PASS: all Electron multi-window assertions succeeded.');
} finally {
  if (app) await app.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
