import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { composePdf } from '../src/core/composition/export';

// The Phase 1B characterization copied VISIBLEHIDDENVISIBLE here.
// Exercise the exported document through the unchanged Viewer text layer.
test('native composition excludes hidden text from search, selection and clipboard', async ({ page }) => {
  const doc = await PDFDocument.create();
  const source = doc.addPage([300, 600]);
  source.drawText('VISIBLE', { x: 20, y: 480, size: 12 });
  source.drawText('HIDDEN', { x: 20, y: 320, size: 12 });
  const placement = { region: 'top', x: 0, rotation: 0 as const, scale: 1 };
  const bytes = await composePdf(
    { id: 'test', bytes: await doc.save() },
    {
      sourceId: 'test',
      regions: [{ id: 'top', page: 0, box: { left: 0, bottom: 400, right: 300, top: 600 } }],
      sheets: [
        {
          id: 'sheet',
          kind: 'composed',
          width: 300,
          height: 600,
          placements: [
            { ...placement, y: 100 },
            { ...placement, y: 350 },
          ],
        },
      ],
    },
  );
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
});
