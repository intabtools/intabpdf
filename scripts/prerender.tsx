import { copyFile, mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { prerender } from 'react-dom/static';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import App from '../src/App';
import { editorCopy, metadata, origin, publicPages } from '../src/web/pages';

const pages = publicPages();
const template = await readFile('dist/index.html', 'utf8');
if (!template.includes('<div id="root"></div>') || !template.includes('<title>')) {
  throw new Error('Missing website template slots');
}
const preview = process.env.CF_PAGES_BRANCH !== undefined && process.env.CF_PAGES_BRANCH !== 'main';
const testingEditor = process.env.VITE_ENABLE_EDITOR === 'true' && (preview || process.env.VITE_INDEX_EDITOR !== 'true');
const sitemapPaths = Array.from(pages.keys()).filter((p) => !(preview && p === '/editor'));

async function render(path: string) {
  const router = createMemoryRouter([{ path: '*', element: <App /> }], { initialEntries: [path] });
  try {
    const errors: unknown[] = [];
    const { prelude } = await prerender(<RouterProvider router={router} />, {
      // Emit complete Suspense boundaries without CSP-blocked inline reveal scripts.
      progressiveChunkSize: Infinity,
      onError: (error) => {
        errors.push(error);
      },
    });
    if (errors.length) throw errors[0];
    return await new Response(prelude).text();
  } finally {
    router.dispose();
  }
}

async function writeRoute(path: string, page: Parameters<typeof metadata>[1], forceNoindex = false) {
  const { title, url, name, property, json, alternates } = metadata(path, page);
  const head = renderToStaticMarkup(
    <>
      <title>{title}</title>
      <link rel="canonical" href={url} />
      <link rel="manifest" href="/manifest.webmanifest" />
      <meta name="robots" content={preview || forceNoindex ? 'noindex' : 'index,follow'} />
      {alternates.map((alt) => (
        <link key={alt.hreflang} rel="alternate" hrefLang={alt.hreflang} href={alt.href} />
      ))}
      {Object.entries(name).map(([key, value]) => (
        <meta key={key} name={key} content={value} />
      ))}
      {Object.entries(property).map(([key, value]) => (
        <meta key={key} property={key} content={value} />
      ))}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />
    </>
  );
  const body = await render(path);
  if (!body.includes('<h1') || body.includes('<script')) throw new Error('Invalid render ' + path);
  const outFile = 'dist' + (path === '/' ? '/index' : path) + '.html';
  await mkdir(dirname(outFile), { recursive: true });
  const html = template
    .replace('<html lang="en">', '<html lang="en" data-platform="web" data-shell="web">')
    .replace(/<title>.*?<\/title>/, () => head)
    .replace('<div id="root"></div>', () => '<div id="root">' + body + '</div>');
  await writeFile(outFile, html);
}

for (const [path, page] of pages) {
  await writeRoute(path, page, preview && path === '/editor');
}
if (testingEditor && (!pages.has('/editor') || preview)) {
  await writeRoute('/editor', editorCopy, true);
}
await copyFile('electron/icons/512x512.png', 'dist/intabpdf.png');
await writeFile(
  'dist/sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapPaths.map((path) => '  <url><loc>' + origin + path + '</loc></url>').join('\n')}
</urlset>
`
);
await writeFile(
  'dist/robots.txt',
  'User-agent: *\nAllow: /\nSitemap: ' + origin + '/sitemap.xml\n'
);
const redirects = ['/viewer / 301', '/viewer/ / 301', '/home / 301', '/home/ / 301'];
for (const path of pages.keys()) if (path !== '/') redirects.push(path + '/ ' + path + ' 301');
await writeFile('dist/_redirects', redirects.join('\n') + '\n');
await appendFile(
  'dist/_headers',
  (preview ? '  X-Robots-Tag: noindex\n' : '') +
    '\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n' +
    '\n/fonts/editor/*\n  Cache-Control: public, max-age=604800\n'
);

await writeFile(
  'dist/404.html',
  `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Page not found | InTabPDF</title>
<style>body{color-scheme:light dark;font:1rem system-ui;margin:10vh auto;max-width:40rem;padding:1rem}</style>
</head><body><main><h1>Page not found</h1><a href="/">Browse all PDF tools</a></main></body></html>`
);

console.log(
  'Generated',
  pages.size,
  'public pages',
  testingEditor && !pages.has('/editor') ? '+ testing /editor (noindex)' : '',
  preview ? '(preview)' : ''
);
