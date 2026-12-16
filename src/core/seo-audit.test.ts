import { describe, expect, it } from 'vitest';
import { toolGuides } from '../web/toolGuides';
import { getAvailableTools } from '../tools/registry';
import { metadata, origin, publicPages, toolCopy } from '../web/pages';

describe('website route metadata', () => {
  const pages = publicPages();
  const tools = getAvailableTools();

  it('covers the available catalog exactly once and excludes application state', () => {
    expect([...pages.keys()]).toEqual(['/', '/about', ...tools.map((t) => '/tool/' + t.id)]);
    expect(Object.keys(toolCopy).sort()).toEqual(tools.map((t) => t.id).sort());
    expect(Object.keys(toolGuides).sort()).toEqual(tools.map(t => t.id).sort());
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

  it.each([...pages])(
    'keeps canonical, social and structured data aligned for %s',
    (path, copy) => {
      const { title, url, name, property, json } = metadata(path, copy);
      expect(url).toBe(origin + path);
      expect(title.endsWith(' | InTabPDF')).toBe(true);
      expect(property['og:site_name']).toBe('InTabPDF');
      expect(property['og:url']).toBe(url);
      expect(property['og:title']).toBe(title);
      expect(name['twitter:title']).toBe(title);
      expect(name['twitter:description']).toBe(copy.description);
      expect(property['og:description']).toBe(copy.description);
      expect(property['og:image']).toBe(origin + '/intabpdf.png');
      expect(name['twitter:image']).toBe(property['og:image']);
      const schema = JSON.parse(json);
      expect(schema['@context']).toBe('https://schema.org');
      const graph = schema['@graph'];
      const [page, second, app] = graph;
      const publisher = { '@id': origin + '/#publisher' };
      expect(graph.filter((node: { '@type': string }) => node['@type'] === 'Organization')).toEqual([
        { ...publisher, '@type': 'Organization', name: 'InTab Tools', alternateName: 'InTabTools' },
      ]);
      expect(page).toMatchObject({ '@type': 'WebPage', url, name: title, publisher });
      if (path === '/') {
        const product = { name: 'InTabPDF', alternateName: 'InTab PDF', url, publisher };
        expect(second).toMatchObject({ ...product, '@type': 'WebSite', '@id': url + '#website' });
        expect(app).toMatchObject({
          ...product, '@type': 'WebApplication', '@id': url + '#application',
          operatingSystem: 'Web browser', isAccessibleForFree: true,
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
      }
      expect(json).not.toMatch(/aggregateRating|reviewCount|<script|intabtools\.in|\/editor/);
    }
  );
});
