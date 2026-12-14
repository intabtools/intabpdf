import { describe, expect, it } from 'vitest';
import { getAvailableTools } from '../tools/registry';
import { metadata, origin, publicPages, toolCopy } from '../web/pages';

describe('website route metadata', () => {
  const pages = publicPages();
  const tools = getAvailableTools();

  it('covers the available catalog exactly once and excludes application state', () => {
    expect([...pages.keys()]).toEqual(['/', '/about', ...tools.map((t) => '/tool/' + t.id)]);
    expect(Object.keys(toolCopy).sort()).toEqual(tools.map((t) => t.id).sort());
    expect(pages.has('/viewer')).toBe(false);
    expect(origin).toBe('https://intabpdf.pages.dev');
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
      expect(property['og:url']).toBe(url);
      expect(property['og:title']).toBe(title);
      expect(name['twitter:title']).toBe(title);
      expect(name['twitter:description']).toBe(copy.description);
      expect(property['og:description']).toBe(copy.description);
      expect(property['og:image']).toBe(origin + '/intabpdf.png');
      expect(name['twitter:image']).toBe(property['og:image']);
      const schema = JSON.parse(json);
      expect(schema['@context']).toBe('https://schema.org');
      const [page, second, app] = schema['@graph'];
      expect(page).toMatchObject({ '@type': 'WebPage', url, name: title });
      if (path === '/') {
        expect(second['@type']).toBe('WebSite');
        expect(app).toMatchObject({ '@type': 'WebApplication', isAccessibleForFree: true });
        expect(app.featureList).toHaveLength(tools.length);
      } else {
        expect(second['@type']).toBe('BreadcrumbList');
        expect(second.itemListElement).toMatchObject([
          { position: 1, item: origin + '/' },
          { position: 2, item: url },
        ]);
      }
      expect(json).not.toMatch(/aggregateRating|reviewCount|<script/);
    }
  );
});
