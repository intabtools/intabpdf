// Linux, Node 22. Run from repo root with direct, worker or fallback.
// Build only the engine and service. No UI, external requests or user documents.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument, degrees } from 'pdf-lib';
import { build } from 'vite';

const mode = process.argv[2] ?? 'worker';
assert(['direct', 'worker', 'fallback'].includes(mode));
// Optional longer, bounded replay to distinguish allocator warm-up from continuing growth.
const cleanupOnly = process.argv[3] === '--cleanup';
const cases = cleanupOnly
  ? { mixed: 50 }
  : { student: 6, mixed: 50, text: 250, scans: 12, regions: 1, repeated: 1 };
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((values.length - 1) / 2)] + sorted[Math.floor(values.length / 2)]) / 2;
}
const round = (n) => Math.round(n * 100) / 100;

async function fixture(kind, count) {
  const doc = await PDFDocument.create();
  doc.setCreationDate(new Date(0));
  doc.setModificationDate(new Date(0));
  const regions = [],
    sheets = [];
  function region(page, bottom, top, right = 300) {
    const id = String(regions.length);
    regions.push({ id, page, box: { left: 0, bottom, right, top } });
    return id;
  }
  function sheet(items) {
    sheets.push({
      kind: 'composed',
      id: String(sheets.length),
      width: 300,
      height: 600,
      placements: items.map(([region, y, scale = 1]) => ({ region, x: 0, y, scale, rotation: 0 })),
    });
  }
  let seed = 42;
  for (let i = 0; i < count; i++) {
    const rotated = kind === 'mixed' && i % 2;
    const page = doc.addPage(rotated ? [600, 300] : [300, 600]);
    if (rotated) page.setRotation(degrees(90));
    if (kind === 'scans') {
      const canvas = createCanvas(1200, 1600);
      const ctx = canvas.getContext('2d');
      const data = ctx.createImageData(canvas.width, canvas.height);
      for (let p = 0; p < data.data.length; p += 4) {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        data.data[p] = data.data[p + 1] = data.data[p + 2] = 160 + (seed >>> 26);
        data.data[p + 3] = 255;
      }
      ctx.putImageData(data, 0, 0);
      for (let y = 50; y < 1550; y += 36) ctx.fillRect(40, y, 1000 - (y % 200), 8);
      const image = await doc.embedJpg(canvas.toBuffer('image/jpeg', 88));
      page.drawImage(image, { width: 300, height: 600 });
    } else {
      const lines = kind === 'text' ? 55 : kind === 'regions' ? 12 : 1;
      for (let j = 0; j < lines; j++)
        page.drawText('Note ' + i + ' line ' + j + ' | native text and vectors', {
          size: 8,
          x: 10,
          y:
            kind === 'student'
              ? [500, 490, 170, 300, 440, 380][i]
              : rotated
                ? 200
                : 580 - j * (kind === 'regions' ? 50 : 10),
        });
      if (kind === 'mixed') page.drawRectangle({ x: 20, y: 90, width: 110, height: 30, opacity: 0.5 });
    }
  }
  if (kind === 'student') {
    sheets.push({ kind: 'original', page: 0, id: '0' });
    sheet([
      [region(1, 400, 600), 0],
      [region(2, 20, 280), 220],
    ]);
    sheets.push({ kind: 'crop', id: '2', region: region(3, 220, 380) });
    sheet([
      [region(4, 0, 600), 0, 0.5],
      [region(5, 0, 600), 300, 0.5],
    ]);
  } else if (kind === 'regions') {
    const ids = Array.from({ length: 12 }, (_, i) => region(0, i * 50, i * 50 + 40));
    for (let i = 0; i < 12; i += 4) sheet(ids.slice(i, i + 4).map((id, j) => [id, 100 * j]));
  } else if (kind === 'repeated') {
    const id = region(0, 500, 600);
    for (let i = 0; i < 50; i++) sheet(Array.from({ length: 6 }, (_, j) => [id, j * 100]));
  } else {
    for (let i = 0; i < count; i += 2)
      sheet(
        [i, i + 1].map((page, j) => [
          region(page, 0, rotatedHeight(kind, page), kind === 'mixed' && page % 2 ? 600 : 300),
          j * 300,
          0.5,
        ]),
      );
  }
  return { bytes: await doc.save(), plan: { sourceId: kind, regions, sheets } };
}

function rotatedHeight(kind, page) {
  return kind === 'mixed' && page % 2 ? 300 : 600;
}

const outDir = mkdtempSync(join(tmpdir(), 'composition-bench-'));
let browser, server, input;
try {
  await build({
    configFile: false,
    logLevel: 'error',
    publicDir: false,
    worker: { format: 'es' },
    plugins: [
      {
        name: 'composition-benchmark',
        resolveId: (id) => (id === 'bench' ? id : null),
        load: (id) =>
          id === 'bench'
            ? `import {pdfProcessingService} from '/src/core/worker/service.ts';
      import {composePdf} from '/src/core/composition/export.ts';
      window.engine={pdfProcessingService,composePdf};`
            : null,
      },
    ],
    build: { outDir, rollupOptions: { input: 'bench', output: { entryFileNames: 'bench.js' } } },
  });
  server = createServer((req, res) => {
    if (req.url === '/') return res.end('<script type="module" src="/bench.js"></script>');
    if (req.url === '/input') {
      res.setHeader('Cache-Control', 'no-store');
      return res.end(input);
    }
    if (!/^\/(assets\/)?[a-zA-Z0-9._-]+\.js$/.test(req.url)) return res.writeHead(404).end();
    res.setHeader('Content-Type', 'application/javascript');
    res.setHeader('Cache-Control', 'max-age=3600');
    try {
      res.end(readFileSync(join(outDir, req.url)));
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({ args: ['--disable-features=SpareRendererForSitePerProcess'] });
  const cdp = await browser.newBrowserCDPSession();
  console.log(mode, browser.version(), process.version);
  for (const [kind, count] of Object.entries(cases)) {
    const { bytes, plan } = await fixture(kind, count);
    input = bytes;
    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:' + server.address().port);
    const session = await page.context().newCDPSession(page);
    let workers = 0;
    page.on('worker', () => workers++);
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
    const renderers = processInfo.filter((p) => p.type === 'renderer');
    assert.equal(renderers.length, 1);
    const rss = () =>
      Number(readFileSync('/proc/' + renderers[0].id + '/status', 'utf8').match(/VmRSS:\s+(\d+)/)[1]) / 1024;
    await page.evaluate(
      async ({ mode, plan }) => {
        const { composePdf, pdfProcessingService: service } = window.engine;
        if (mode === 'fallback') window.Worker = undefined;
        const urls = new Set();
        const create = URL.createObjectURL.bind(URL);
        const revoke = URL.revokeObjectURL.bind(URL);
        URL.createObjectURL = (blob) => {
          const url = create(blob);
          urls.add(url);
          return url;
        };
        URL.revokeObjectURL = (url) => {
          urls.delete(url);
          revoke(url);
        };
        const buffer = new Uint8Array(await (await fetch('/input')).arrayBuffer());
        const sourceId = plan.sourceId;
        const original = await crypto.subtle.digest('SHA-256', buffer);
        window.noop = async () => {
          const sheets = Array.from({ length: 6 }, (_, page) => ({
            kind: 'original',
            page,
            id: String(page),
          }));
          const start = performance.now();
          await service.execute('compose', { sourceId, buffer, plan: { sourceId, sheets, regions: [] } });
          return performance.now() - start;
        };
        window.run = async (cancel) => {
          const controller = new AbortController();
          let fired;
          const start = performance.now();
          const timer = cancel
            ? setTimeout(() => {
                fired = performance.now();
                controller.abort();
              }, 100)
            : undefined;
          try {
            const result =
              mode === 'direct'
                ? await composePdf({ id: sourceId, bytes: buffer }, plan)
                : await service.execute('compose', { sourceId, buffer, plan }, { signal: controller.signal });
            if (cancel) throw Error('Cancellation missed');
            return { ms: performance.now() - start, size: result.byteLength };
          } catch (e) {
            if (!cancel || e.name !== 'AbortError') throw e;
            return { abortMs: performance.now() - fired, dispatchMs: fired - start };
          } finally {
            clearTimeout(timer);
          }
        };
        window.intact = async () =>
          urls.size === 0 &&
          String(new Uint8Array(original)) ===
            String(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)));
      },
      { mode, plan },
    );
    const run = async (cancel) => {
      const base = rss();
      let peak = base;
      const timer = setInterval(() => {
        peak = Math.max(peak, rss());
      }, 2);
      try {
        const result = await page.evaluate((c) => window.run(c), cancel);
        peak = Math.max(peak, rss());
        return { ...result, base, peak };
      } finally {
        clearInterval(timer);
      }
    };
    const cleanup = async () => {
      // Worker.terminate() schedules disposal. Wait for Chromium's close event
      // before sampling idle memory or starting the next independent run.
      await Promise.all(page.workers().map((worker) => worker.waitForEvent('close', { timeout: 5000 })));
      assert.equal(page.workers().length, 0);
      await session.send('HeapProfiler.collectGarbage');
      return {
        rss: round(rss()),
        heap: round((await session.send('Runtime.getHeapUsage')).usedSize / 1048576),
      };
    };
    const cold = await run(false);
    const idle = [await cleanup()];
    const samples = [],
      aborts = [];
    const cycles = cleanupOnly ? 50 : kind === 'mixed' && mode !== 'direct' ? 20 : 3;
    for (let i = 0; i < cycles; i++) {
      if (kind === 'text' && mode !== 'direct') {
        const aborted = await run(true);
        const settled = performance.now();
        await Promise.all(page.workers().map((worker) => worker.waitForEvent('close', { timeout: 5000 })));
        aborts.push({ ...aborted, closeWaitMs: round(performance.now() - settled) });
        await cleanup();
      }
      const data = await run(false);
      assert.equal(data.size, cold.size);
      samples.push(data);
      idle.push(await cleanup());
    }
    assert.equal(workers, mode === 'worker' ? 1 + cycles + aborts.length : 0);
    const noopMs = [];
    if (kind === 'student' && mode !== 'direct') {
      for (let i = 0; i < 3; i++) {
        noopMs.push(round(await page.evaluate(() => window.noop())));
        await cleanup();
      }
    }
    assert(await page.evaluate(() => window.intact()));
    console.log(
      JSON.stringify({
        kind,
        count,
        sheets: plan.sheets.length,
        input: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        output: cold.size,
        coldMs: round(cold.ms),
        noopMs,
        ms: samples.map((s) => round(s.ms)),
        medianMs: round(median(samples.map((s) => s.ms))),
        peakMiB: round(median(samples.map((s) => s.peak))),
        maxMiB: round(Math.max(...samples.map((s) => s.peak))),
        deltaMiB: round(median(samples.map((s) => s.peak - s.base))),
        idle,
        aborts,
      }),
    );
    await page.close();
  }
} finally {
  await browser?.close();
  server?.close();
  rmSync(outDir, { recursive: true, force: true });
}
