// Start the isolated verification app on its home screen with USB debugging.
// node scripts/test-android-reading.mjs [images]
// Only synthetic documents. Keep local screenshots out of version control.
import { mkdirSync } from 'node:fs';
const evidence = 'scratch/reading-acceptance';
mkdirSync(evidence, { recursive: true });
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { PDFDocument } from 'pdf-lib';
import assert from 'node:assert/strict';
const pkg = 'org.intabtools.intabpdf.verify250b';
const adb = (...args) => execFileSync('adb', ['-d', ...args], { encoding: 'utf8' }).trim();
const pid = adb('shell', 'pidof', pkg);
assert(/^\d+$/.test(pid));
const foreground = () =>
  assert(
    adb('shell', 'dumpsys', 'window', 'windows')
      .split('\n')
      .some((s) => s.includes('mCurrentFocus=') && s.includes(pkg)) ||
      adb('shell', 'dumpsys', 'window')
        .split('\n')
        .some((s) => s.includes('mCurrentFocus=') && s.includes(pkg)),
    'verification app is not foreground',
  );
foreground();
const port = adb('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid);
let browser;
try {
  browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 6000 });
  const page = browser.contexts()[0].pages()[0];
  page.setDefaultTimeout(5000);
  console.log(
    'Android',
    adb('shell', 'getprop', 'ro.build.version.release'),
    'WebView',
    browser.version(),
    await page.evaluate(() => [innerWidth, innerHeight, document.visibilityState, location.origin]),
  );
  assert.equal(await page.evaluate(() => document.visibilityState), 'visible');
  const doc = await PDFDocument.create();
  const btn = (name) => page.getByRole('button', { name, exact: true });
  const snap = async (name) => {
    foreground();
    const image = execFileSync('adb', ['-d', 'exec-out', 'screencap', '-p'], {
      maxBuffer: 12000000,
    });
    foreground();
    writeFileSync(evidence + '/' + name + '.png', image);
  };
  const fill = async (selector, buf, name) => {
    await page
      .locator(selector)
      .first()
      .evaluate(
        (el, [b64, name]) => {
          const data = new DataTransfer();
          data.items.add(
            new File([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))], name, {
              type: 'application/pdf',
            }),
          );
          el.files = data.files;
          el.dispatchEvent(new Event('change', { bubbles: true }));
        },
        [buf.toString('base64'), name],
      );
  };
  const wait = (ms) => page.waitForTimeout(ms);
  const click = (selector) => page.locator(selector).first().click();
  const cdp = await page.context().newCDPSession(page);
  const tap = async (x = 170, y = 250) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await wait(400);
  };
  const pills = async (n) => assert.equal(await page.locator('.viewer-pill.visible').count(), n);
  if (process.argv[2] === 'images') {
    await page.evaluate(() => {
      location.hash = '#/tool/images-to-pdf';
    });
    await page
      .locator('.dz input')
      .first()
      .evaluate(async (el) => {
        const dt = new DataTransfer();
        for (let i = 0; i < 7; i++) {
          const canvas = document.createElement('canvas');
          canvas.width = i < 4 ? 48 : 96;
          canvas.height = i < 4 ? 96 : 48;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = 'rgb(' + i * 32 + ',100,50)';
          ctx.fillRect(0, 0, 96, 96);
          dt.items.add(
            new File([await new Promise((r) => canvas.toBlob(r))], 'shot-' + i + '.png', {
              type: 'image/png',
            }),
          );
        }
        el.files = dt.files;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
    const radio = (name) => page.getByRole('radio', { name, exact: true });
    assert.equal(await radio('1').getAttribute('aria-checked'), 'true');
    for (const name of ['Legal', 'Auto', '4']) await radio(name).click();
    const preview = page.getByRole('region', { name: 'Layout preview' });
    await preview.getByRole('combobox').selectOption('2');
    await preview.scrollIntoViewIfNeeded();
    await snap('images');
    for (const n of [2, 4, 1]) {
      assert.equal(await preview.getByRole('img').count(), n);
      if (n !== 1) await btn('Next preview page').click();
    }
    await page.evaluate(() => {
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message, ...args) {
        if (message.operation === 'images-to-pdf') {
          Worker.prototype.postMessage = send;
          this.addEventListener('message', (e) => {
            if (e.data.id === message.id && e.data.ok) window.samplePdf = Array.from(e.data.result);
          });
        }
        return send.call(this, message, ...args);
      };
    });
    await btn('Create PDF from 7 photos').click();
    await btn('Save PDF').waitFor({ timeout: 15000 });
    const bytes = await page.evaluate(() => {
      const result = window.samplePdf;
      delete window.samplePdf;
      return result;
    });
    const output = await PDFDocument.load(Uint8Array.from(bytes));
    assert.deepEqual(
      output.getPages().map((p) => p.node.normalizedEntries().XObject.keys().length),
      [2, 4, 1],
    );
    console.log('Preview 2/4/1 and PDF generation passed');
  } else {
    for (let i = 1; i <= 17; i++)
      doc.addPage([500, 640]).drawText('Reading sample ' + i, { x: 40, y: 550 });
    await page.evaluate(() => {
      location.hash = '#/viewer';
    });
    await fill(
      '.empty-card input[type=file]',
      Buffer.from(await doc.save()),
      'Reading sample with an unusually long descriptive filename.pdf',
    );
    const badge = page.locator('.vtb-page-badge');
    await badge.click();
    await page.locator('.vtb-page-input').fill('9');
    await page.locator('.vtb-page-input').press('Enter');
    await wait(650);
    assert.equal(await badge.innerText(), '9');
    assert.match(await page.locator('.vtb .zoom-badge').innerText(), /^\d+%$/);
    await btn('More document actions').click();
    await wait(300);
    await snap('menu');
    await page.keyboard.press('Escape');
    const enter = await page.locator('[aria-label^="Enter full"]').boundingBox();
    await tap(enter.x + 20, enter.y + 20);
    await wait(600);
    await snap('shown');
    await tap();
    await pills(0);
    await snap('hidden');
    await tap();
    await pills(4);
    await wait(3400);
    await pills(0);
    await tap();
    await pills(4);
    await click('.viewer-pill-tl button');
    await badge.waitFor();
    await wait(400);
    await snap('restored');
    await click('[aria-label^="Enter full"]');
    await page.locator('.viewer-shell.is-fullscreen').waitFor();
    foreground();
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
    await badge.waitFor();
    await wait(400);
    await snap('back');
    console.log('Viewer passed');
  }
} finally {
  if (browser) await browser.close();
  adb('forward', '--remove', 'tcp:' + port);
}
