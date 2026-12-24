import { describe, expect, it } from 'vitest';
import { toolGuides } from '../web/toolGuides';
import { getAvailableTools } from '../tools/registry';
import { CONTENT_PAGE_LIST } from '../web/contentPages';
import {
  LEGACY_ORIGIN,
  MIGRATED_ORIGIN,
  metadata,
  origin,
  publicPages,
  resolveSiteOrigin,
  toolCopy,
} from '../web/pages';

describe('website route metadata', () => {
  const pages = publicPages();
  const tools = getAvailableTools();

  it('covers the available catalog and static guides exactly once and excludes gated/app state', () => {
    expect([...pages.keys()]).toEqual([
      '/',
      '/about',
      ...tools.map((t) => '/tool/' + t.id),
      ...CONTENT_PAGE_LIST.map((p) => p.path),
    ]);
    expect(Object.keys(toolCopy).sort()).toEqual(tools.map((t) => t.id).sort());
    expect(Object.keys(toolGuides).sort()).toEqual(tools.map((t) => t.id).sort());
    expect(pages.has('/editor')).toBe(false);
    expect(pages.has('/viewer')).toBe(false);
    expect(origin).toBe('https://intabpdf.pages.dev');
  });

  it('keeps format variants on the two existing conversion pages', () => {
    expect(toolCopy['images-to-pdf'].title).toMatch(/JPG to PDF.*PNG/);
    expect(toolCopy['pdf-to-images'].title).toMatch(/PDF to JPG or PNG/);
    expect(pages.has('/tool/pdf-to-jpg')).toBe(false);
    expect(pages.has('/tool/jpg-to-pdf')).toBe(false);
  });

  it('has unique titles and descriptions', () => {
    const tags = Array.from(pages, ([path, page]) => metadata(path, page));
    expect(new Set(tags.map((t) => t.title)).size).toBe(pages.size);
    expect(new Set(tags.map((t) => t.name.description)).size).toBe(pages.size);
  });

  it('omits hreflang between non-equivalent tool and guide pages', () => {
    const en = metadata('/tool/compress', pages.get('/tool/compress')!);
    const hi = metadata('/hi/compress-pdf', pages.get('/hi/compress-pdf')!);
    expect(en.alternates).toEqual([]);
    expect(hi.alternates).toEqual([]);
  });

  it('strictly allow-lists production origins and rejects untrusted or testing hosts', () => {
    expect(resolveSiteOrigin(undefined)).toBe(LEGACY_ORIGIN);
    expect(resolveSiteOrigin(LEGACY_ORIGIN)).toBe(LEGACY_ORIGIN);
    expect(resolveSiteOrigin(MIGRATED_ORIGIN)).toBe(MIGRATED_ORIGIN);
    expect(resolveSiteOrigin('https://intabtools.com')).toBe(LEGACY_ORIGIN);
    expect(resolveSiteOrigin('https://testing.intabpdf.pages.dev')).toBe(LEGACY_ORIGIN);
    expect(resolveSiteOrigin('https://evil.example')).toBe(LEGACY_ORIGIN);
  });

  it('keeps official Odisha portals and all guide external links on HTTPS without intabtools.com', () => {
    const allExternal = CONTENT_PAGE_LIST.flatMap((page) =>
      page.sections.flatMap((section) => section.links ?? []),
    );
    expect(allExternal.length).toBeGreaterThanOrEqual(15);
    for (const link of allExternal) {
      expect(link.to.startsWith('https://')).toBe(true);
      expect(link.to).not.toMatch(/intabtools\.com|testing\.intabpdf\.pages\.dev/i);
    }
    expect(allExternal.map((l) => l.to)).toEqual(
      expect.arrayContaining(['https://opsc.gov.in/', 'https://www.osssc.gov.in/']),
    );
  });

  it.each([...pages])(
    'keeps canonical, social and structured data aligned for %s',
    (path, copy) => {
      const { title, url, name, property, json } = metadata(path, copy);
      expect(url).toBe(origin + path);
      expect(title.endsWith(' | InTabPDF')).toBe(true);
      expect(property['og:site_name']).toBe('InTabPDF');
      expect(property['og:url']).toBe(url);
      expect(property['og:title']).toBe(title);
      expect(name['twitter:card']).toBe('summary_large_image');
      expect(name['twitter:title']).toBe(title);
      expect(name['twitter:description']).toBe(copy.description);
      expect(property['og:description']).toBe(copy.description);
      expect(property['og:image']).toBe(origin + '/social-card.png');
      expect(property['og:image:width']).toBe('1200');
      expect(property['og:image:height']).toBe('630');
      expect(name['twitter:image']).toBe(property['og:image']);
      const schema = JSON.parse(json);
      expect(schema['@context']).toBe('https://schema.org');
      const graph = schema['@graph'];
      const [page, second, app] = graph;
      const publisher = { '@id': origin + '/#publisher' };
      expect(graph.filter((node: { '@type': string }) => node['@type'] === 'Organization')).toEqual([
        {
          ...publisher,
          '@type': 'Organization',
          name: 'InTab Tools',
          alternateName: ['InTabTools', 'In Tab Tools'],
          sameAs: ['https://github.com/intabtools'],
        },
      ]);
      expect(page).toMatchObject({ '@type': 'WebPage', url, name: title, publisher });
      if (path === '/') {
        const product = {
          name: 'InTabPDF',
          alternateName: ['InTab PDF', 'In Tab PDF', 'In-Tab PDF'],
          url,
          publisher,
        };
        expect(second).toMatchObject({ ...product, '@type': 'WebSite', '@id': url + '#website' });
        expect(app).toMatchObject({
          ...product,
          '@type': 'WebApplication',
          '@id': url + '#application',
          operatingSystem: 'Web browser',
          isAccessibleForFree: true,
          sameAs: ['https://github.com/intabtools/intabpdf'],
        });
        expect(app.featureList).toEqual(tools.map((tool) => toolCopy[tool.id].heading));
        expect(app.featureList.join(' ')).not.toMatch(/editor|scanner|viewer|ocr/i);
        expect(copy.description).toContain('InTabPDF by InTab Tools');
      } else {
        expect(second['@type']).toBe('BreadcrumbList');
        expect(second.itemListElement).toMatchObject([
          { position: 1, item: origin + '/' },
          { position: 2, item: url },
        ]);
        if (path === '/download') {
          const apps = graph.filter((node: { '@type': string }) => node['@type'] === 'SoftwareApplication');
          expect(apps.map((n: { operatingSystem: string }) => n.operatingSystem)).toEqual([
            'Windows, Linux',
            'Android',
          ]);
        }
      }
      expect(json).not.toMatch(/aggregateRating|reviewCount|<script|intabtools\.com|intabtools\.in|\/editor/);
    }
  );
});
