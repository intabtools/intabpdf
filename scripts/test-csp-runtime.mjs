import assert from 'node:assert/strict';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = process.env.INTABPDF_CSP_DIST
  ? path.resolve(process.env.INTABPDF_CSP_DIST)
  : path.resolve(__dirname, '../dist');

// Read headers from dist/_headers
const headersRaw = fs.readFileSync(path.join(distDir, '_headers'), 'utf-8');
const customHeaders = {};
for (const line of headersRaw.split('\n\n')[0].split('\n')) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('/*')) continue;
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    const key = trimmed.slice(0, colonIdx).trim();
    const val = trimmed.slice(colonIdx + 1).trim();
    customHeaders[key.toLowerCase()] = val;
  }
}

console.log('Serving with headers:\n', customHeaders);

const mimeTypes = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.pdf': 'application/pdf',
  '.json': 'application/json',
};

const server = http.createServer((req, res) => {
  let reqPath = req.url.split('?')[0];
  if (reqPath === '/') reqPath = '/index.html';
  let filePath = path.join(distDir, reqPath);

  if (!path.extname(filePath)) filePath += '.html';
  const found = fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  if (!found) filePath = path.join(distDir, '404.html');

  const ext = path.extname(filePath).toLowerCase();
  const contentType = mimeTypes[ext] || 'application/octet-stream';
  const finalContentType = filePath.endsWith('index.html') ? 'text/html' : contentType;

  for (const [k, v] of Object.entries(customHeaders)) {
    res.setHeader(k, v);
  }
  res.setHeader('Content-Type', finalContentType);

  try {
    const data = fs.readFileSync(filePath);
    res.writeHead(found ? 200 : 404);
    res.end(data);
  } catch (err) {
    res.writeHead(500);
    res.end(String(err));
  }
});

await new Promise((resolve) => server.listen(8090, 'localhost', resolve));
console.log('Production server listening on http://localhost:8090');

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ acceptDownloads: true });
const page = await context.newPage();

const cspViolations = [];
const consoleErrors = [];

async function monitorPage(page) {
  page.on('console', (msg) => {
    console.log(`[Browser ${msg.type()}]:`, msg.text());
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(err.message));

  await page.exposeFunction('recordCspViolation', (violation) => cspViolations.push(violation));
  await page.addInitScript(() => {
    window.addEventListener('securitypolicyviolation', (event) => {
      void window.recordCspViolation({
        url: location.href,
        blockedURI: event.blockedURI,
        violatedDirective: event.violatedDirective,
      });
    });
  });
}

async function verifyPublicPages() {
  const base = 'http://localhost:8090';
  const read = file => fs.readFileSync(path.join(distDir, file), 'utf8');
  const robots = read('robots.txt');
  assert.match(robots, /User-agent: \*\nAllow: \/\n/);
  const sitemap = new URL(robots.match(/Sitemap: (\S+)/)[1]);
  assert.equal(sitemap.protocol, 'https:');
  assert.equal(sitemap.pathname, '/sitemap.xml');
  const routes = await page.evaluate(xml => {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'urlset') {
      throw Error('Invalid sitemap');
    }
    return Array.from(doc.querySelectorAll('url > loc'), loc => loc.textContent);
  }, read('sitemap.xml'));
  const urls = new Set(routes);
  assert.equal(urls.size, routes.length);
  assert(urls.has(sitemap.origin + '/'));
  assert(urls.has(sitemap.origin + '/about'));
  assert(!urls.has(sitemap.origin + '/viewer'));
  assert(urls.has(sitemap.origin + '/editor'));
  const noJS = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 375, height: 812 } });
  const titles = new Set();
  const descriptions = new Set();
  const live = await browser.newPage({ colorScheme: 'dark' });
  await monitorPage(live);
  try {
    for (const url of routes) {
      const route = new URL(url).pathname;
      assert.equal(url, sitemap.origin + route);
      const response = await noJS.goto(base + route);
      assert.equal(response.status(), 200);
      assert.match(await response.text(), /<main[^>]*>.*<h1/s);
      assert.equal(await noJS.locator('main h1').count(), 1);
      assert(await noJS.locator('main h1').isVisible());
      const links = await noJS.locator('a[href^="/"]').evaluateAll(nodes => nodes.map(a => a.pathname));
      for (const link of links) assert(urls.has(sitemap.origin + link), link);
      if (route === '/') for (const item of urls) assert(links.includes(new URL(item).pathname), item);
      const title = await noJS.title();
      titles.add(title);
      const description = await noJS.locator('meta[name=description]').getAttribute('content');
      descriptions.add(description);
      assert(title && description);
      assert.equal(await noJS.locator('link[rel=canonical]').getAttribute('href'), url);
      assert.equal(await noJS.locator('meta[name=robots]').getAttribute('content'), 'index,follow');
      assert.equal(await noJS.locator('meta[property="og:url"]').getAttribute('content'), url);
      assert.equal(await noJS.locator('meta[name="twitter:title"]').getAttribute('content'), title);
      const graph = JSON.parse(await noJS.locator('script[type="application/ld+json"]').textContent());
      const [page] = graph['@graph'];
      assert.equal(page.url, url);
      const publisher = graph['@graph'].find(node => node['@id'] === page.publisher['@id']);
      assert.equal(publisher['@type'], 'Organization');
      assert.equal(publisher.name, 'InTab Tools');
      assert.equal(await noJS.locator('meta[name=author]').getAttribute('content'), publisher.name);
      assert.match(await noJS.locator('footer').innerText(), /published by InTab Tools/);
      if (route === '/about') {
        assert.match(await noJS.locator('main').innerText(), /published by InTab Tools/);
        for (const id of ['images-to-pdf', 'text-to-pdf', 'pdf-to-images', 'extract-text', 'protect']) {
          assert(links.includes('/tool/' + id), id);
        }
      }
      await live.goto(base + route, { waitUntil: 'networkidle' });
      assert.equal(await live.locator('main h1').textContent(), await noJS.locator('main h1').textContent());
      assert.equal(await live.title(), title);
      assert.deepEqual(JSON.parse(await live.locator('script[type="application/ld+json"]').textContent()), graph);
      if (route.startsWith('/tool/')) {
        const guide = noJS.locator('main .tool-guide');
        assert.equal(await guide.locator('ol li').count(), 3);
        assert.equal(await guide.locator('details summary').count(), 2);
        assert.equal(await live.locator('main .tool-guide').textContent(), await guide.textContent());
        const question = guide.locator('summary').first();
        await question.press('Enter');
        assert(await guide.locator('details p').first().isVisible());
      }
      console.log('Static and interactive', route, title);
    }
    assert.equal(titles.size, urls.size);
    assert.equal(descriptions.size, urls.size);
    const missing = await noJS.goto(base + '/tool/unknown');
    assert.equal(missing.status(), 404);
    assert.equal(await noJS.locator('meta[name=robots]').getAttribute('content'), 'noindex');
    await live.locator('.bc a').click();
    await live.locator('.hero').waitFor();
    await live.locator('a[href="/tool/compress"]').first().click();
    await live.locator('.dz').waitFor();
    assert.equal(await live.locator('link[rel=canonical]').getAttribute('href'), sitemap.origin + '/tool/compress');
    await live.goBack();
    await live.locator('.hero').waitFor();
    assert.equal(await live.locator('link[rel=canonical]').getAttribute('href'), sitemap.origin + '/');
  } finally {
    await noJS.close();
    await live.close();
  }
}

async function verifyStartupTheme() {
  const cases = [
    { colorScheme: 'light', saved: 'dark', expected: 'dark' },
    { colorScheme: 'dark', saved: 'light', expected: 'light' },
    { colorScheme: 'dark', saved: null, expected: 'dark' },
    { colorScheme: 'light', saved: null, expected: 'light' },
  ];

  for (const { colorScheme, saved, expected } of cases) {
    const startupPage = await browser.newPage({ colorScheme });
    try {
      await monitorPage(startupPage);
      if (saved) {
        await startupPage.addInitScript((theme) => localStorage.setItem('intab.theme', theme), saved);
      }
      // Leave the startup script and CSS intact, but keep React from mounting.
      await startupPage.route('**/assets/*.js', (route) =>
        route.fulfill({ contentType: 'application/javascript', body: '' })
      );
      await startupPage.goto('http://localhost:8090', { waitUntil: 'load' });
      const startup = await startupPage.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        background: getComputedStyle(document.body).backgroundColor,
        heading: document.querySelector('main h1')?.textContent,
      }));
      const label = `system ${colorScheme}, saved ${saved ?? 'none'}`;
      assert.deepEqual(startup, {
        theme: expected,
        background: expected === 'dark' ? 'rgb(12, 14, 24)' : 'rgb(242, 244, 250)',
        heading: 'PDF tools that never leave your device',
      }, label);
      console.log(`Startup theme before React: ${label} → ${expected}`);
    } finally {
      await startupPage.close();
    }
  }
}

async function verifyWorkflows() {
  await monitorPage(page);
  console.log('1. Testing Home Page load under CSP...');
  await page.goto('http://localhost:8090', { waitUntil: 'networkidle' });
  const title = await page.title();
  console.log('   Page Title:', title);

  const samplePdfPath = path.join(distDir, 'sample.pdf');

  // 2. Test Tools Navigation
  const tools = [
    'merge',
    'split',
    'rotate',
    'remove-pages',
    'crop',
    'combine-pages',
    'compress',
    'images-to-pdf',
    'pdf-to-images',
    'extract-text'
  ];

  for (const tool of tools) {
    console.log(`2. Navigating to /tool/${tool}...`);
    await page.goto(`http://localhost:8090/tool/${tool}`, { waitUntil: 'networkidle' });
    console.log('Current URL:', page.url());
    console.log('Body:', (await page.innerText('body')).slice(0, 200));
    await page.waitForSelector('.dz', { timeout: 5000 });
  }

  // 3. Test Extract Text with sample.pdf (PDF.js + worker)
  console.log('3. Testing Extract Text with sample.pdf...');
  await page.goto('http://localhost:8090/tool/extract-text', { waitUntil: 'networkidle' });
  const extractInput = page.locator('input[type="file"]');
  await extractInput.setInputFiles(samplePdfPath);
  const extractBtn = page.locator('button.cta');
  await extractBtn.waitFor({ state: 'visible', timeout: 5000 });
  await extractBtn.click();
  // Wait for result card with text preview
  await page.waitForSelector('textarea[aria-label="Extracted text preview"]', { timeout: 15000 });
  const extractedText = await page.inputValue('textarea[aria-label="Extracted text preview"]');
  console.log('   Extract Text successfully processed and previewed text:', extractedText.slice(0, 40));

  // 4. Test PDF to Images (PDF.js worker + Canvas rendering + blob URLs)
  console.log('4. Testing PDF to Images with sample.pdf...');
  await page.goto('http://localhost:8090/tool/pdf-to-images', { waitUntil: 'networkidle' });
  const pdfToImgInput = page.locator('input[type="file"]');
  await pdfToImgInput.setInputFiles(samplePdfPath);
  const convertBtn = page.locator('button.cta');
  await convertBtn.waitFor({ state: 'visible', timeout: 5000 });
  await convertBtn.click();
  // Wait for result card or download button
  await page.waitForSelector('button:has-text("Save ZIP"), button:has-text("Save PNG"), button:has-text("Save JPEG")', { timeout: 15000 });
  console.log('   PDF to Images successfully converted pages to image cards with blob URLs!');

  // 5. Test Split PDF (Web Worker + pdf-lib + blob download)
  console.log('5. Testing Split PDF with sample.pdf...');
  await page.goto('http://localhost:8090/tool/split', { waitUntil: 'networkidle' });
  const splitInput = page.locator('input[type="file"]');
  await splitInput.setInputFiles(samplePdfPath);
  const splitBtn = page.locator('button.cta');
  await splitBtn.waitFor({ state: 'visible', timeout: 5000 });
  await splitBtn.click();

  // Wait for result card and trigger download
  const saveSplitBtn = page.locator('button:has-text("Save ZIP"), button:has-text("Save PDF")');
  await saveSplitBtn.waitFor({ state: 'visible', timeout: 15000 });
  const [downloadSplit] = await Promise.all([
    page.waitForEvent('download'),
    saveSplitBtn.click()
  ]);
  const splitDownloadPath = await downloadSplit.path();
  console.log('   Split PDF downloaded output to:', splitDownloadPath);
  const splitStats = fs.statSync(splitDownloadPath);
  console.log('   Split PDF output size:', splitStats.size, 'bytes');

  // 6. Test Merge PDF with 2 files (Web Worker + pdf-lib + multi-file merge + download)
  console.log('6. Testing Merge PDF...');
  await page.goto('http://localhost:8090/tool/merge', { waitUntil: 'networkidle' });
  const mergeInput = page.locator('input[type="file"]');
  await mergeInput.setInputFiles([samplePdfPath, samplePdfPath]);
  const mergeBtn = page.locator('button.cta');
  await mergeBtn.waitFor({ state: 'visible', timeout: 5000 });
  await mergeBtn.click();

  const saveMergeBtn = page.locator('button:has-text("Save PDF")');
  await saveMergeBtn.waitFor({ state: 'visible', timeout: 15000 });
  const [downloadMerge] = await Promise.all([
    page.waitForEvent('download'),
    saveMergeBtn.click()
  ]);
  const mergeDownloadPath = await downloadMerge.path();
  console.log('   Merge PDF downloaded output to:', mergeDownloadPath);
  const mergeStats = fs.statSync(mergeDownloadPath);
  console.log('   Merge PDF output size:', mergeStats.size, 'bytes');

  // 7. Test Images to PDF
  console.log('7. Testing Images to PDF...');
  const samplePngPath = path.join(__dirname, 'sample.png');
  const png1x1 = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
  fs.writeFileSync(samplePngPath, png1x1);

  await page.goto('http://localhost:8090/tool/images-to-pdf', { waitUntil: 'networkidle' });
  const imgInput = page.locator('input[type="file"]');
  await imgInput.setInputFiles([samplePngPath]);
  const generatePdfBtn = page.locator('button:has-text("Create PDF")');
  await generatePdfBtn.waitFor({ state: 'visible', timeout: 5000 });
  await generatePdfBtn.click();

  const saveImgPdfBtn = page.locator('button:has-text("Save PDF")');
  await saveImgPdfBtn.waitFor({ state: 'visible', timeout: 15000 });
  const [downloadImgPdf] = await Promise.all([
    page.waitForEvent('download'),
    saveImgPdfBtn.click()
  ]);
  const imgPdfDownloadPath = await downloadImgPdf.path();
  console.log('   Images to PDF downloaded output to:', imgPdfDownloadPath);
  const imgPdfStats = fs.statSync(imgPdfDownloadPath);
  console.log('   Images to PDF output size:', imgPdfStats.size, 'bytes');

  fs.unlinkSync(samplePngPath);

  // 8. Test Invalid Input
  console.log('8. Testing invalid input handling...');
  const invalidTxtPath = path.join(__dirname, 'invalid.txt');
  fs.writeFileSync(invalidTxtPath, 'this is not a valid pdf document');
  await page.goto('http://localhost:8090/tool/split', { waitUntil: 'networkidle' });
  const invalidInput = page.locator('input[type="file"]');
  await invalidInput.setInputFiles(invalidTxtPath);
  // An alert box with role="alert" should appear
  await page.waitForSelector('[role="alert"]', { timeout: 5000 });
  const alertMsg = await page.innerText('[role="alert"]');
  console.log('   Invalid input correctly rejected with alert:', alertMsg.slice(0, 50));
  fs.unlinkSync(invalidTxtPath);

}

try {
  await verifyStartupTheme();
  if (!process.argv.includes('--startup-only')) {
    await verifyPublicPages();
    await verifyWorkflows();
  }
} finally {
  await browser.close();
  server.close();
}

console.log('\n=== CSP RUNTIME VERIFICATION RESULTS ===');
console.log('Total CSP Violations Detected:', cspViolations.length);
if (cspViolations.length > 0) {
  console.error('CSP Violations:', JSON.stringify(cspViolations, null, 2));
}

console.log('Total Console Errors Logged:', consoleErrors.length);
if (consoleErrors.length > 0) {
  console.error('Console Errors:', JSON.stringify(consoleErrors, null, 2));
}

if (cspViolations.length || consoleErrors.length) {
  console.error('FAILED: CSP or browser errors occurred.');
  process.exit(1);
} else {
  console.log('CSP runtime verification passed.');
}
