import { verifyVisibleSelection } from './composition-clipboard';
import { test } from '@playwright/test';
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
  await verifyVisibleSelection(page, bytes);
});
