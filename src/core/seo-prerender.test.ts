import { afterEach, expect, it, vi } from 'vitest';

const files = vi.hoisted(() => new Map<string, string>());
vi.mock('node:fs/promises', () => ({
  readFile: async () => '<html lang="en"><title>App</title><div id="root"></div></html>',
  mkdir: vi.fn(),
  copyFile: vi.fn(),
  writeFile: (path: string, content: string) => files.set(path, content),
  appendFile: (path: string, content: string) => files.set(path, (files.get(path) ?? '') + content),
}));
vi.mock('../App', async () => {
  const { createElement } = await import('react');
  return { default: () => createElement('h1', null, 'Test page') };
});

afterEach(() => {
  vi.unstubAllEnvs();
  files.clear();
  vi.resetModules();
});

it.each([
  ['main', 'https://pdf.intabtools.in', false],
  ['main', 'https://intabpdf.pages.dev', false],
  ['testing', 'https://intabpdf.pages.dev', true],
  ['feature-preview', 'https://pdf.intabtools.in', true],
] as const)('prerenders %s with %s', async (branch, site, preview) => {
  vi.stubEnv('CF_PAGES_BRANCH', branch);
  vi.stubEnv('VITE_SITE_ORIGIN', site);
  vi.stubEnv('VITE_INDEX_EDITOR', 'true');
  await import('../../scripts/prerender');
  const { publicPages } = await import('../web/pages');
  const paths = [...publicPages().keys()];
  expect(paths).toHaveLength(25);
  for (const path of paths) {
    const html = files.get('dist' + (path === '/' ? '/index' : path) + '.html')!;
    expect(html).toContain(`rel="canonical" href="${site + path}"`);
    expect(html).toContain(`name="robots" content="${preview ? 'noindex' : 'index,follow'}"`);
    expect(html).toContain(`property="og:url" content="${site + path}"`);
    const graph = JSON.parse(html.match(/application\/ld\+json">(.+?)<\/script>/)![1])['@graph'];
    expect(graph[0].url).toBe(site + path);
    expect(graph.at(-1).url).toBe(site === 'https://pdf.intabtools.in' ? 'https://intabtools.in/' : undefined);
  }
  expect(files.get('dist/_headers')!.includes('X-Robots-Tag: noindex')).toBe(preview);
  expect(files.get('dist/robots.txt')).toContain('Sitemap: ' + site + '/sitemap.xml');
  const urls = [...files.get('dist/sitemap.xml')!.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]);
  expect(urls).toEqual(paths.filter(p => !preview || p !== '/editor').map(p => site + p));
});
