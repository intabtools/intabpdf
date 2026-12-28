import { expect, test } from '@playwright/test';
import { PDFDocument, PDFName } from 'pdf-lib';

async function createBlankPdf(pageCount: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    doc.addPage([595, 842]);
  }
  return Buffer.from(await doc.save());
}

test.describe('Viewer Toolbar Large Page Counts & Fullscreen Controls', () => {
  test('fits all normal viewer toolbar controls across 9, 40, 100, 500, and 1000 pages on mobile without clipping', async ({
    page,
  }) => {
    const pageCounts = [9, 40, 100, 500, 1000] as const;
    const pdfs = new Map<number, Buffer>();
    for (const count of pageCounts) {
      pdfs.set(count, await createBlankPdf(count));
    }

    for (const width of [360, 411]) {
      await page.setViewportSize({ width, height: 740 });
      for (const count of pageCounts) {
        await page.goto('/viewer?platform=android');
        await page.locator('input[type="file"]').first().setInputFiles({
          name: `doc-${count}.pdf`,
          mimeType: 'application/pdf',
          buffer: pdfs.get(count)!,
        });
        await page.waitForSelector('.vtb-page-badge', { timeout: 15000 });

        // Verify small current page (1 / N) and Share PDF button in normal mode
        await expect(page.locator('.vtb [aria-label="Share PDF"]')).toBeVisible();

        // Jump to the highest page number so full multi-digit strings render in badge
        await page.click('.vtb-page-badge');
        await page.fill('.vtb-page-input', String(count));
        await page.press('.vtb-page-input', 'Enter');
        await expect(page.locator('.vtb-page-badge')).toHaveText(`${count} / ${count}`);

        const badgeCheck = await page.evaluate(() => {
          const vtb = document.querySelector('.vtb') as HTMLElement;
          const vr = vtb.getBoundingClientRect();
          const visibleControls = Array.from(vtb.querySelectorAll('button, .zoom-badge')).filter(
            (el) => getComputedStyle(el).display !== 'none',
          );
          const clipped = visibleControls
            .filter((el) => {
              const r = el.getBoundingClientRect();
              return r.left < vr.left - 0.5 || r.right > vr.right + 0.5 || r.width < 10;
            })
            .map((el) => el.getAttribute('aria-label') || el.className);
          return {
            overflow: Math.round(vtb.scrollWidth - vtb.clientWidth),
            clipped,
            small: visibleControls.filter(el => {
              const r = el.getBoundingClientRect();
              return r.width < 44 || r.height < 44;
            }).map(el => el.getAttribute('aria-label')),
          };
        });
        expect(badgeCheck.overflow).toBeLessThanOrEqual(0);
        expect(badgeCheck.clipped).toEqual([]);
        // A fixed minimum button count forced undersized controls. Check the
        // primary actions and all displaced actions through the keyboard menu.
        expect(badgeCheck.small).toEqual([]);
        for (const selector of ['.vtb-close-btn', '[aria-label$="pages"]', '[aria-label^="Find text"]', '[aria-label^="Enter full screen"]', '.vtb-more-trigger']) {
          await expect(page.locator('.vtb ' + selector)).toBeVisible();
        }
        const more = page.getByRole('button', { name: 'More document actions' });
        await more.click();
        for (const name of [/Open in Editor/, /Rotate view right/, /Save a copy/, /Rotate view left/]) {
          await expect(page.getByRole('menuitem', { name })).toBeVisible();
        }
        await expect(page.getByRole('menuitem', { name: /Zoom to 100%|Fit to width|Search tools/ })).toHaveCount(0);
        await page.keyboard.press('End');
        await expect(page.getByRole('menuitemcheckbox', { name: /Auto-hide fullscreen controls/ })).toBeFocused();
        await expect(page.getByRole('menuitemcheckbox', { name: /Hide app navigation|Show app navigation/ })).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(more).toBeFocused();

        expect(await page.locator('.vtb-page-badge').innerText()).toBe(String(count));
        const zoom = page.locator('.vtb .zoom-badge');
        expect(await zoom.innerText()).toMatch(/^\d+%$/);
        await zoom.click();
        expect(await zoom.innerText()).toBe('100%');
        await zoom.click();
        await expect(zoom).toHaveAccessibleName(/Fit to width/);

        // Verify inline page-edit mode also stays within viewport without clipping controls
        await page.click('.vtb-page-badge');
        await expect(page.locator('.vtb .vtb-page-input')).toBeVisible();
        await expect(page.locator('.vtb-page-total')).toHaveText('/ ' + count);
        const editCheck = await page.evaluate(() => {
          const vtb = document.querySelector('.vtb') as HTMLElement;
          const vr = vtb.getBoundingClientRect();
          const visibleControls = Array.from(vtb.querySelectorAll('button, .zoom-badge, input')).filter(
            (el) => getComputedStyle(el).display !== 'none',
          );
          const clipped = visibleControls
            .filter((el) => {
              const r = el.getBoundingClientRect();
              return r.left < vr.left - 0.5 || r.right > vr.right + 0.5;
            })
            .map((el) => el.getAttribute('aria-label') || el.className);
          return {
            overflow: Math.round(vtb.scrollWidth - vtb.clientWidth),
            clipped,
          };
        });
        expect(editCheck.overflow).toBeLessThanOrEqual(0);
        expect(editCheck.clipped).toEqual([]);
      }
    }
  });

  test('fullscreen removes Share PDF while polishing and preserving bottom floating pills on mobile and desktop', async ({
    page,
  }) => {
    const pdf = await createBlankPdf(500);

    for (const { width, height, stacked } of [
      { width: 360, height: 720, stacked: true },
      { width: 1280, height: 800, stacked: false },
    ]) {
      await page.setViewportSize({ width, height });
      await page.goto('/viewer?platform=android');
      await page.locator('input[type="file"]').first().setInputFiles({
        name: 'fullscreen-500.pdf',
        mimeType: 'application/pdf',
        buffer: pdf,
      });
      await page.waitForSelector('.vtb-page-badge', { timeout: 15000 });

      // Normal viewer toolbar retains Share PDF
      await expect(page.locator('.vtb [aria-label="Share PDF"]')).toBeVisible();

      // Enter fullscreen controls
      await page.click('[aria-label="Enter full screen (F)"]');
      await expect(page.locator('.viewer-pill-tl')).toBeVisible();
      await expect(page.locator('.viewer-pill-tr')).toBeVisible();
      await expect(page.locator('.viewer-pill-bc')).toBeVisible();
      await expect(page.locator('.viewer-pill-br')).toBeVisible();

      // Verify dark-theme translucent styling applies cleanly in fullscreen as well
      await page.evaluate(() => {
        document.documentElement.setAttribute('data-theme', 'dark');
      });
      const darkPillBg = await page
        .locator('.viewer-pill-bc')
        .evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(darkPillBg).not.toBe('rgba(0, 0, 0, 0)');

      // Share PDF must NOT appear anywhere inside fullscreen controls
      await expect(page.locator('.viewer-pill [aria-label="Share PDF"]')).toHaveCount(0);

      // Page navigation & Zoom pills still work
      await page.click('.viewer-pill-bc [aria-label="Next page"]');
      await expect(page.locator('.viewer-pill-bc .viewer-pill-badge')).toHaveText('2 / 500');
      await page.click('.viewer-pill-br [aria-label="Zoom in"]');
      await expect(page.locator('.viewer-pill-br .viewer-pill-badge')).toContainText('%');

      await page.locator('.viewer-pill-bc .viewer-pill-badge').click();
      const pageInput = page.getByRole('textbox', { name: 'Jump to page number (1 to 500)' });
      await pageInput.fill('501');
      await expect(pageInput).toHaveAttribute('aria-invalid', 'true');
      await pageInput.fill('2');
      await expect(pageInput).not.toHaveAttribute('aria-invalid');
      await pageInput.press('Enter');

      // Verify compact pill dimensions and non-overlapping layout within viewport
      const layout = await page.evaluate(() => {
        const tl = document.querySelector('.viewer-pill-tl')!.getBoundingClientRect();
        const tr = document.querySelector('.viewer-pill-tr')!.getBoundingClientRect();
        const bc = document.querySelector('.viewer-pill-bc')!.getBoundingClientRect();
        const br = document.querySelector('.viewer-pill-br')!.getBoundingClientRect();
        return {
          vw: window.innerWidth,
          vh: window.innerHeight,
          tl: { left: tl.left, top: tl.top, right: tl.right, height: tl.height },
          tr: { left: tr.left, top: tr.top, right: tr.right, height: tr.height },
          bc: { left: bc.left, top: bc.top, right: bc.right, bottom: bc.bottom, height: bc.height },
          br: { left: br.left, top: br.top, right: br.right, bottom: br.bottom, height: br.height },
        };
      });

      expect(layout.tl.height).toBeLessThanOrEqual(42);
      expect(layout.tr.height).toBeLessThanOrEqual(42);
      expect(layout.bc.height).toBeLessThanOrEqual(42);
      expect(layout.br.height).toBeLessThanOrEqual(42);
      expect(layout.tl.right).toBeLessThan(layout.tr.left);
      expect(layout.br.right).toBeLessThanOrEqual(layout.vw);
      expect(layout.bc.bottom).toBeLessThanOrEqual(layout.vh);

      if (stacked) {
        // Mobile stacks Zoom pill cleanly above Page Nav pill without overlap
        expect(layout.br.bottom).toBeLessThanOrEqual(layout.bc.top);
      } else {
        // Desktop places Zoom pill cleanly to the right of Page Nav pill without overlap
        expect(layout.bc.right).toBeLessThan(layout.br.left);
      }

      // Exit distraction-free fullscreen and verify normal toolbar returns with Share PDF
      await page.click('.viewer-pill-tl [aria-label="Exit full screen (Esc or F)"]');
      await expect(page.locator('.vtb [aria-label="Share PDF"]')).toBeVisible();
    }
  });

  test('separates Fit Width from 400% manual zoom ceiling on ultrawide and supports drag-to-pan without breaking text selection', async ({
    page,
  }) => {
    const doc = await PDFDocument.create();
    const p1 = doc.addPage([595, 842]);
    p1.drawText('Selectable Text Run For Drag Check', { x: 72, y: 740, size: 18 });
    const pdfBuffer = Buffer.from(await doc.save());

    // 1. Ultrawide (3440x1440) Fullscreen Fit Width scales beyond 400% without horizontal overflow
    await page.setViewportSize({ width: 3440, height: 1440 });
    await page.goto('/viewer?platform=electron');
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'ultrawide-fit.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuffer,
    });
    await page.waitForSelector('.pg-item[data-page="1"] .textLayer span', { timeout: 15000 });
    await page.click('[aria-label="Enter full screen (F)"]');
    await page.waitForSelector('.viewer-shell.is-fullscreen');
    await page.waitForTimeout(250);

    const fitMetrics = await page.evaluate(() => {
      const cvs = document.querySelector('.cvs') as HTMLElement;
      const pg = document.querySelector('.pg-item') as HTMLElement;
      const badge = document.querySelector('.viewer-pill-br .viewer-pill-badge');
      const zoomInBtn = document.querySelector('.viewer-pill-br [aria-label="Zoom in"]') as HTMLButtonElement;
      return {
        pgW: Math.round(pg.getBoundingClientRect().width),
        cvsW: Math.round(cvs.getBoundingClientRect().width),
        overflowX: cvs.scrollWidth > cvs.clientWidth + 1,
        zoomLabel: badge?.textContent?.trim(),
        zoomInDisabled: zoomInBtn.disabled,
      };
    });
    expect(fitMetrics.pgW).toBe(3408);
    expect(fitMetrics.overflowX).toBe(false);
    expect(fitMetrics.zoomLabel).toBe('Fit (573%)');
    expect(fitMetrics.zoomInDisabled).toBe(true);

    // Zoom Out exits Fit Width cleanly to 400% manual zoom ceiling
    await page.click('.viewer-pill-br [aria-label="Zoom out"]');
    await expect(page.locator('.viewer-pill-br .viewer-pill-badge')).toHaveText('400%');

    // 2. At 1440x900 and 400% manual zoom, drag-to-pan scrolls both axes and leaves text selection intact
    await page.click('.viewer-pill-tl [aria-label="Exit full screen (Esc or F)"]');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForSelector('.vtb .zoom-badge');
    await page.waitForTimeout(200);

    const zoomedScroll = await page.evaluate(() => {
      const cvs = document.querySelector('.cvs') as HTMLElement;
      cvs.scrollLeft = 0;
      cvs.scrollTop = 0;
      return {
        canPan: cvs.classList.contains('can-pan'),
        scrollW: cvs.scrollWidth,
        clientW: cvs.clientWidth,
        scrollH: cvs.scrollHeight,
        clientH: cvs.clientHeight,
      };
    });
    expect(zoomedScroll.canPan).toBe(true);
    expect(zoomedScroll.scrollW).toBeGreaterThan(zoomedScroll.clientW);
    expect(zoomedScroll.scrollH).toBeGreaterThan(zoomedScroll.clientH);

    // Grab empty whitespace lower-right of text on .pg-item and drag diagonally
    const pgBox = await page.locator('.pg-item[data-page="1"]').boundingBox();
    expect(pgBox).toBeTruthy();
    const startX = pgBox!.x + 400;
    const startY = pgBox!.y + 520;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 180, startY - 220, { steps: 8 });
    const duringPan = await page.evaluate(() => ({
      isPanning: document.querySelector('.cvs')?.classList.contains('is-panning'),
      selLen: (window.getSelection()?.toString() || '').trim().length,
    }));
    await page.mouse.up();

    const afterPan = await page.evaluate(() => {
      const cvs = document.querySelector('.cvs') as HTMLElement;
      return {
        isPanning: cvs.classList.contains('is-panning'),
        scrollLeft: cvs.scrollLeft,
        scrollTop: cvs.scrollTop,
      };
    });
    expect(duringPan.isPanning).toBe(true);
    expect(duringPan.selLen).toBe(0);
    expect(afterPan.isPanning).toBe(false);
    expect(afterPan.scrollLeft).toBeGreaterThan(100);
    expect(afterPan.scrollTop).toBeGreaterThan(100);

    // Text selection still works when double-clicking a text span at 400% zoom
    const spanBox = await page.locator('.pg-item[data-page="1"] .textLayer span').first().boundingBox();
    expect(spanBox).toBeTruthy();
    await page.mouse.dblclick(spanBox!.x + 12, spanBox!.y + spanBox!.height / 2);
    await page.waitForTimeout(150);
    const selectedText = await page.evaluate(() => (window.getSelection()?.toString() || '').trim());
    expect(selectedText.length).toBeGreaterThan(0);
  });
});

for (const reducedMotion of ['reduce', 'no-preference'] as const) {
  test(`Viewer search and thumbnail alignment with motion preference ${reducedMotion}`, async ({ page }) => {
    const behavior = reducedMotion === 'reduce' ? 'instant' : 'smooth';
    await page.emulateMedia({ reducedMotion });
    await page.addInitScript(() => {
      const scrollIntoView = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (options) {
        if (this.matches('.tn.on') && typeof options === 'object') {
          document.documentElement.dataset.thumbnailScroll = options.behavior;
        }
        return scrollIntoView.call(this, options);
      };
    });
    const pdf = await PDFDocument.create();
    pdf.addPage([595, 842]).drawText('Motion check', { x: 80, y: 380 });
    await page.goto('/viewer?platform=electron');
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'motion.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await pdf.save()),
    });
    await page.getByRole('button', { name: 'Hide pages' }).click();
    await page.getByRole('button', { name: 'Show pages' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-thumbnail-scroll', behavior);
    await page.locator('.cvs').evaluate((root) => {
      root.addEventListener('scroll', () => {
        root.dataset.moves = String(Number(root.dataset.moves ?? 0) + 1);
      });
    });
    await page.getByRole('button', { name: /Find text in document/ }).click();
    await page.locator('.viewer-search-bar input').fill('Motion');
    await expect(page.locator('mark.active-match')).toBeInViewport({ ratio: 0.999 });
    const moves = () => page.locator('.cvs').evaluate((el) => Number(el.dataset.moves ?? 0));
    if (reducedMotion === 'reduce') await expect.poll(moves).toBe(1);
    else await expect.poll(moves).toBeGreaterThan(1);
  });
}

test.describe('Viewer thumbnail drawer', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 700 } });

  test('tracks the visible panel through touch dismissal, keyboard focus and rotation', async ({ page }) => {
    const pdf = await PDFDocument.create();
    pdf.addPage([595, 842]);
    pdf.addPage([842, 595]);
    await page.goto('/viewer?platform=android');
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'mixed.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await pdf.save()),
    });
    const toggle = page.locator('.vtb [aria-label$="pages"]');
    const drawer = page.getByRole('dialog', { name: 'Pages' });
    const expectClosed = async () => {
      await expect(drawer).toBeHidden();
      await expect(toggle).toHaveAccessibleName('Show pages');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(toggle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    };

    await expectClosed();
    await page.getByRole('button', { name: 'Close PDF', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveCSS('outline-style', 'solid');

    for (const [width, dismiss] of [[320, 'close'], [360, 'backdrop'], [390, 'escape'], [430, 'page']] as const) {
      await page.setViewportSize({ width, height: 700 });
      await toggle.tap();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(toggle).toHaveAccessibleName('Hide pages');
      await expect(toggle).toHaveClass(/active/);
      const sheet = drawer.locator('.mobile-thm-sheet');
      await expect(sheet).toBeInViewport({ ratio: 0.999 });
      await expect(drawer.getByRole('heading')).toHaveText('Pages (2)');
      expect((await sheet.boundingBox())!.width).toBeCloseTo(width * 0.58, 1);
      expect(await sheet.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      await expect(sheet.locator('.tn.on')).toHaveAccessibleName('Jump to page 1');
      await expect(sheet.locator('.pg-thumb').last()).toHaveCSS('width', '84px');
      for (const thumbnail of [sheet.locator('.tn').first(), sheet.locator('.tn').last()]) {
        await expect(thumbnail.locator('canvas')).toHaveAttribute('width', '84');
      }

      if (dismiss === 'close') await drawer.getByRole('button', { name: 'Close pages' }).tap();
      else if (dismiss === 'backdrop') await drawer.tap({ position: { x: 10, y: 200 } });
      else if (dismiss === 'escape') await page.keyboard.press('Escape');
      else await drawer.getByRole('button', { name: 'Jump to page 2' }).tap();
      await expectClosed();
    }
    await expect(page.locator('.vtb-page-badge')).toHaveText('2 / 2');
    await toggle.tap();
    await expect(drawer).toBeVisible();
    await page.setViewportSize({ width: 740, height: 360 });
    await expect(drawer).toBeHidden();
    await expect(page.locator('.thm')).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.setViewportSize({ width: 360, height: 740 });
    await expectClosed();
  });
});

test('search leaves fullscreen clickable and keeps result navigation available', async ({ page }) => {
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText('First result and second result', { x: 40, y: 550 });
  for (const [platform, width] of [['android', 320], ['electron', 1280]] as const) {
    await page.setViewportSize({ width, height: 740 });
    await page.goto('/viewer?platform=' + platform);
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'search.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(await pdf.save()),
    });
    await page.getByRole('button', { name: /Find text in document/ }).click();
    const input = page.getByRole('textbox', { name: 'Search document text' });
    await expect(input).toBeFocused();
    await input.fill('result');
    await expect(page.locator('.search-count')).toHaveText('1 of 2');
    const toolbar = (await page.locator('.vtb').boundingBox())!;
    expect((await page.locator('.viewer-search-bar').boundingBox())!.y).toBeGreaterThanOrEqual(toolbar.y + toolbar.height);
    await page.getByRole('button', { name: /Enter full screen/ }).click();
    await page.getByRole('button', { name: 'Next match' }).click();
    await expect(page.locator('.search-count')).toHaveText('2 of 2');
    await page.getByRole('button', { name: /Exit full screen/ }).click();
    await input.press('Shift+Enter');
    await expect(page.locator('.search-count')).toHaveText('1 of 2');
    await input.press('Escape');
    await expect(input).toBeHidden();
  }
});

test('phone toolbar shows the live fit percentage and manual zoom without clipping', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/viewer?platform=android');
  const name = 'Measurements and reference material December 2026.pdf';
  await page.locator('input[type=file]').first().setInputFiles({
    name, mimeType: 'application/pdf', buffer: await createBlankPdf(10),
  });
  await page.locator('.vtb-page-badge').waitFor();
  const zoom = page.locator('.vtb .zoom-badge');
  for (const width of [320, 359, 360, 375, 390, 411, 599, 600]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(zoom).toBeVisible();
    await expect.poll(async () => {
      const percent = (await zoom.getAttribute('aria-label'))?.match(/\d+%/)?.[0];
      return !!percent && (await zoom.innerText()).includes(percent);
    }).toBe(true);
    expect(await page.locator('.vtb').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  }
  await page.setViewportSize({ width: 360, height: 720 });
  await zoom.click();
  await expect(zoom).toHaveAccessibleName(/Current zoom 100%/);
  expect(await zoom.innerText()).toContain('100%');
  await page.locator('.vtb-more-trigger').click();
  await expect(page.locator('.vtb-more-file')).toHaveText(name);
  await page.keyboard.press('Escape');
  await zoom.click();
  await expect(zoom).toHaveAccessibleName(/Fit to width/);
});

test('zoom out cannot enlarge a wide page fitted below 25 percent', async ({ page }) => {
  const doc = await PDFDocument.create();
  doc.addPage([9000, 500]);
  await page.goto('/viewer?platform=electron');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'wide.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()),
  });
  const badge = page.locator('.vtb .zoom-badge');
  await expect(badge).toHaveAccessibleName(/Fit to width \(15%\)/);
  await page.keyboard.press('Control+-');
  expect(await badge.getAttribute('aria-label')).toMatch(/Fit to width \(15%\)/);
  await expect(page.locator('.vtb [aria-label="Zoom out"]')).toBeDisabled();
  await page.click('[aria-label="Enter full screen (F)"]');
  await expect(page.locator('.viewer-pill-br [aria-label="Zoom out"]')).toBeDisabled();
  await page.locator('.viewer-pill-br [aria-label="Zoom in"]').click();
  await expect(page.locator('.viewer-pill-br .viewer-pill-badge')).toHaveText('25%');
});

test('pinching inward below the manual minimum never enlarges a fitted page', async ({ browser }) => {
  const page = await browser.newPage({ hasTouch: true, viewport: { width: 360, height: 740 } });
  try {
    const doc = await PDFDocument.create();
    doc.addPage([2400, 900]);
    await page.goto('/viewer?platform=android');
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'panorama.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()),
    });
    const badge = page.locator('.vtb .zoom-badge');
    await expect(badge).toHaveAccessibleName(/Fit to width \(15%\)/);
    const cdp = await page.context().newCDPSession(page);
    for (const radius of [95, 80, 60, 0]) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: radius === 95 ? 'touchStart' : radius ? 'touchMove' : 'touchEnd',
        touchPoints: radius ? [180 - radius, 180 + radius].map((x, id) => ({ x, y: 140, id })) : [],
      });
    }
    expect(await badge.getAttribute('aria-label')).toMatch(/Fit to width \(15%\)/);
  } finally {
    await page.close();
  }
});

test.describe('Touch reading', () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 740 } });

  test('only deliberate document taps toggle compact fullscreen controls', async ({ page }) => {
    await page.goto('/viewer?platform=android');
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'reading.pdf', mimeType: 'application/pdf', buffer: await createBlankPdf(17),
    });
    await page.locator('[aria-label^="Enter full"]').tap();
    const pills = page.locator('.viewer-pill.visible');
    const tap = () => page.touchscreen.tap(160, 260);
    await tap();
    await expect(pills).toHaveCount(0, { timeout: 800 });
    const root = page.locator('.cvs');
    await root.evaluate(el => el.scrollBy(0, 100));
    await expect.poll(() => root.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await page.waitForTimeout(100);
    await expect(pills).toHaveCount(0);
    await root.evaluate(el => el.scrollTo(0, 0));
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...xs: number[]) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: xs.map((x, id) => ({ id, x, y: 260 })) });
    await touch('touchStart', 160);
    await page.waitForTimeout(600);
    await touch('touchEnd');
    await expect(pills).toHaveCount(0);
    for (const xs of [[160], [120, 200]]) {
      await touch('touchStart', ...xs);
      await touch('touchMove', ...xs.map((x, i) => x + (i ? 50 : -50)));
      await touch('touchEnd');
      await expect(pills).toHaveCount(0);
    }
    await tap();
    await expect(pills).toHaveCount(4);
    await expect(page.locator('.viewer-pill-bc .viewer-pill-badge')).toHaveText(/1 \/ 17/);
    expect(await page.locator('.viewer-pill-bc .viewer-pill-badge').innerText()).toBe('1');
    // WebView replays hover over the newly visible controls after touch.
    await page.locator('.viewer-pill-tr button').first().dispatchEvent('pointerover', { pointerType: 'mouse' });
    await expect(pills).toHaveCount(0, { timeout: 4500 });
    await tap();
    await page.locator('.viewer-pill-tr button').first().tap();
    await page.waitForTimeout(3600);
    await expect(pills).toHaveCount(4);
    await page.getByRole('button', { name: 'Close search' }).tap();
    await expect(page.locator('.viewer-shell.is-fullscreen')).toBeVisible();
    await expect(pills).toHaveCount(0);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 740, height: 360, deviceScaleFactor: 1, mobile: false });
    await page.touchscreen.tap(370, 160);
    await expect(pills).toHaveCount(4);
    await page.locator('.viewer-pill-tl button').tap();
    await expect(page.locator('.vtb-page-badge')).toBeVisible();
  });

  test('selection dismissal and internal PDF links leave reading controls hidden', async ({ page }) => {
    const doc = await PDFDocument.create();
    const first = doc.addPage([400, 1000]);
    first.drawText('Selectable sentence', { x: 30, y: 850 });
    const second = doc.addPage([400, 1000]);
    first.node.set(PDFName.of('Annots'), doc.context.obj([
      doc.context.register(doc.context.obj({
        Type: 'Annot', Subtype: 'Link', Rect: [30, 620, 230, 700],
        Dest: [second.ref, 'Fit'],
      })),
    ]));
    await page.goto('/viewer?platform=android');
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'links.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()),
    });
    await page.locator('[aria-label^="Enter full"]').tap();
    await page.touchscreen.tap(290, 200);
    const pills = page.locator('.viewer-pill.visible');
    await expect(pills).toHaveCount(0, { timeout: 800 });
    await page.locator('.textLayer span').first().evaluate(el => window.getSelection()?.selectAllChildren(el));
    expect(await page.evaluate(() => window.getSelection()?.toString())).toContain('Selectable');
    await page.touchscreen.tap(300, 420);
    await expect(pills).toHaveCount(0);
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    await page.locator('.annotationLayer a').first().tap({ timeout: 5000 });
    await expect(page.locator('.viewer-pill-bc .viewer-pill-badge')).toHaveAccessibleName(/Page 2 of 2/);
    await expect(pills).toHaveCount(0);
  });
});

test('desktop reading preferences expose their states without moving the toolbar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.goto('/viewer?platform=electron');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'desktop.pdf', mimeType: 'application/pdf', buffer: await createBlankPdf(2),
  });
  const preferences = page.locator('.vtb-preference');
  await expect(preferences).toHaveCount(1);
  await expect(page.getByRole('button', { name: /distraction-free|Hide app navigation|Show app navigation/i })).toHaveCount(0);
  const positions = () => preferences.evaluateAll(items => items.map(el => el.getBoundingClientRect().x));
  const initial = await positions();
  const button = preferences.first();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  expect(await positions()).toEqual(initial);
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'More document actions' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: /Auto-hide fullscreen controls/ })).toBeVisible();
  await expect(page.getByRole('menuitemcheckbox', { name: /distraction-free|Hide app navigation|Show app navigation/i })).toHaveCount(0);
});

for (const mobile of [false, true]) {
  test(`auto-hide switch stays open and remembers the session on ${mobile ? 'touch' : 'desktop'}`, async ({ browser }) => {
    const page = await browser.newPage({
      viewport: mobile ? { width: 360, height: 740 } : { width: 1280, height: 760 },
      hasTouch: mobile, isMobile: mobile, colorScheme: mobile ? 'dark' : 'light',
    });
    try {
      const more = page.getByRole('button', { name: 'More document actions' });
      const option = page.getByRole('menuitemcheckbox', { name: 'Auto-hide fullscreen controls' });
      const open = async () => {
        await page.goto('/viewer?platform=' + (mobile ? 'android' : 'electron'));
        await page.locator('input[type=file]').first().setInputFiles({
          name: 'controls.pdf', mimeType: 'application/pdf', buffer: await createBlankPdf(1),
        });
        await more.click();
      };
      await open();
      await expect(option).toBeChecked();
      if (mobile) {
        expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await option.tap();
      } else {
        await page.keyboard.press('End');
        await expect(option).toBeFocused();
        await page.keyboard.press('Space');
      }
      await expect(more).toHaveAttribute('aria-expanded', 'true', { timeout: 1000 });
      await expect(option).not.toBeChecked();
      await page.keyboard.press('Escape');
      await expect(more).toBeFocused();
      await open();
      await expect(option).not.toBeChecked();
      await option.locator('.vtb-switch').click();
      await expect(option).toBeChecked();
      await expect(more).toHaveAttribute('aria-expanded', 'true');
    } finally {
      await page.close();
    }
  });
}
