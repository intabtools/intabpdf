import { copyFile, mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import { prerender } from 'react-dom/static';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import App from '../src/App';
import { metadata, origin, publicPages } from '../src/web/pages';

const pages = publicPages();
const template = await readFile('dist/index.html', 'utf8');
if (!template.includes('<div id="root"></div>') || !template.includes('<title>')) {
  throw new Error('Missing website template slots');
}
const preview = process.env.CF_PAGES_BRANCH !== undefined && process.env.CF_PAGES_BRANCH !== 'main';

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

await mkdir('dist/tool', { recursive: true });
for (const [path, page] of pages) {
  const { title, url, name, property, json } = metadata(path, page);
  const head = renderToStaticMarkup(
    <>
      <title>{title}</title>
      <link rel="canonical" href={url} />
      <meta name="robots" content={preview ? 'noindex' : 'index,follow'} />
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
  const html = template
    .replace('<html lang="en">', '<html lang="en" data-platform="web" data-shell="web">')
    .replace(/<title>.*?<\/title>/, () => head)
    .replace('<div id="root"></div>', () => '<div id="root">' + body + '</div>');
  await writeFile('dist' + (path === '/' ? '/index' : path) + '.html', html);
}
await copyFile('electron/icons/512x512.png', 'dist/intabpdf.png');
await writeFile(
  'dist/sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${Array.from(pages.keys(), (path) => '  <url><loc>' + origin + path + '</loc></url>').join('\n')}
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
    '\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n'
);

await writeFile(
  'dist/404.html',
  `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Page not found | InTabPDF</title>
<style>body{color-scheme:light dark;font:1rem system-ui;margin:10vh auto;max-width:40rem;padding:1rem}</style>
</head><body><main><h1>Page not found</h1><a href="/">Browse all PDF tools</a></main></body></html>`
);
console.log('Generated', pages.size, 'public pages', preview ? '(preview)' : '');
