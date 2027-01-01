import { expect, type Page } from '@playwright/test';

export async function verifyVisibleSelection(page: Page, bytes: Uint8Array) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await page.exposeFunction('copySelection', () => page.keyboard.press('Control+c'));
  const selected = await page.evaluate(
    async ({ data, url }) => {
      const viewer: typeof import('../src/viewer/renderPage') = await import(url);
      const pdf = await viewer.loadPdf(new Uint8Array(data));
      const layer = document.createElement('div');
      layer.className = 'textLayer';
      document.body.appendChild(layer);
      const job = viewer.renderPageTextLayer(pdf, 1, layer, 1);
      const selection = window.getSelection()!;
      try {
        await job.promise;
        const visible = [...layer.querySelectorAll('span')].filter((span) => span.textContent === 'VISIBLE');
        selection.setBaseAndExtent(visible[0], 0, visible[1], visible[1].childNodes.length);
        const text = selection.toString().replace(/\s/g, '');
        const search = (await (await pdf.getPage(1)).getTextContent()).items
          .map((item) => ('str' in item ? item.str : ''))
          .join('')
          .replace(/\s/g, '');
        await (window as unknown as { copySelection(): Promise<void> }).copySelection();
        const copied = (await navigator.clipboard.readText()).replace(/\s/g, '');
        return { text, search, copied };
      } finally {
        selection.removeAllRanges();
        job.cancel();
        layer.remove();
        await viewer.destroyPdf(pdf);
      }
    },
    { data: Array.from(bytes), url: '/src/viewer/renderPage.ts' },
  );
  expect(selected).toEqual({ text: 'VISIBLEVISIBLE', search: 'VISIBLEVISIBLE', copied: 'VISIBLEVISIBLE' });
}
