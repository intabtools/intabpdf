import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { composePdf } from '../src/core/composition/export';

// Characterize the visual-crop limitation in the actual PDF.js text layer.
// Revisit the disclosure if a future reader or export strategy changes this.
test('native visual clipping can expose invisible text in browser selection', async ({ page }) => {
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
  await page.goto('/');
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
        return selection.toString().replace(/\s/g, '');
      } finally {
        selection.removeAllRanges();
        job.cancel();
        layer.remove();
        await viewer.destroyPdf(pdf);
      }
    },
    { data: Array.from(bytes), url: '/src/viewer/renderPage.ts' },
  );
  expect(selected).toBe('VISIBLEHIDDENVISIBLE');
});
