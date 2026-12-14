import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

async function openDocument(page: Page, mixed = false) {
  const doc = await PDFDocument.create();
  for (let n = 1; n <= 120; n++) {
    const sheet = doc.addPage(mixed && n % 2 === 0 ? [842, 595] : [595, 842]);
    if (n === 119) sheet.drawText('Distant', { x: 55, y: 770, size: 16 });
    if (n === 1 || n === 119) {
      for (const [x, y] of [[230, 460], [235, 395], [475, 45]]) {
        sheet.drawText('Beacon', { x, y, size: 16 });
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/viewer?platform=electron');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'positions.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()),
  });
  await expect(page.locator('.pg-item').first().locator('.textLayer span').first()).toBeAttached();
}

function position(page: Page) {
  return page.locator('.cvs').evaluate((root) => {
    const rect = root.querySelector('.pg-item')!.getBoundingClientRect();
    return {
      x: root.scrollLeft, y: root.scrollTop, left: rect.left, top: rect.top, width: rect.width,
      zoom: document.querySelector('.zoom-badge')?.ariaLabel,
    };
  });
}

test('search only scrolls to reveal a hidden result and never replays on repaint', async ({ page }) => {
  await openDocument(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const root = page.locator('.cvs');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(page.locator('.zoom-badge')).toContainText('300%');
  await root.evaluate((el) => el.scrollTo(240, 910));
  await page.keyboard.press('Control+f');
  const input = page.locator('.viewer-search-bar input');
  const mark = page.locator('mark.active-match');
  const start = await position(page);
  expect([start.x, start.y]).toEqual([240, 910]);
  await root.evaluate((el) => el.addEventListener('scroll', () => el.dataset.moved = 'yes'));
  await input.fill('missing');
  await input.fill('Beacon');
  await expect(page.locator('.search-count')).toHaveText('1 of 6');
  for (const key of ['', 'Enter', 'Shift+Enter', 'Enter']) {
    if (key) await input.press(key);
    await expect(mark).toBeInViewport({ ratio: 0.999 });
    expect(await position(page)).toEqual(start);
  }
  expect(await root.getAttribute('data-moved')).toBeNull();
  await input.press('Enter');
  await expect(mark).toHaveAttribute('data-match-id', '2');
  await expect(mark).toBeInViewport({ ratio: 0.999 });
  const edge = await position(page);
  expect(edge.y).toBeGreaterThan(start.y);
  expect(edge.x).toBeGreaterThan(start.x);
  expect(edge.zoom).toEqual(start.zoom);
  await input.press('Enter');
  await expect(page.locator('[data-page="119"] mark.active-match')).toBeInViewport({ ratio: 0.999 });
  expect((await position(page)).x).toEqual(edge.x);
  await input.press('Shift+Enter');
  await expect(page.locator('[data-page="1"] mark.active-match')).toBeInViewport({ ratio: 0.999 });
  await root.evaluate((el) => el.scrollTo(0, 0));
  await input.press('Escape');
  await page.keyboard.press('Control+f');
  await expect(input).toHaveValue('Beacon');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(mark).toBeAttached();
  await expect(page.locator('.zoom-badge')).toContainText('400%');
  await expect(mark).not.toBeInViewport();
  expect((await position(page)).y).toBeLessThan(200);
});

test('mixed pages fit one centered scale and keep the reading point across resize and fullscreen', async ({ page }) => {
  await openDocument(page, true);
  const root = page.locator('.cvs');
  const geometry = () => root.evaluate((el) => {
    const pages = el.querySelectorAll<HTMLElement>('.pg-item');
    const center = el.getBoundingClientRect().left + el.clientWidth / 2;
    const reading = pages[79];
    return {
      width: pages[1].offsetWidth,
      overflow: el.scrollWidth - el.clientWidth,
      centers: Array.from(pages).every((sheet) => {
        const rect = sheet.getBoundingClientRect();
        return Math.abs(rect.left + rect.width / 2 - center) <= 1;
      }),
      fraction: (el.getBoundingClientRect().top + el.clientHeight / 2 - reading.getBoundingClientRect().top)
        / reading.offsetHeight,
    };
  });
  await expect.poll(async () => (await geometry()).width).toBe(1120);
  // Near the bottom of a portrait page, the next landscape page has the
  // nearer center, but the viewport midpoint is still on the portrait page.
  const portrait = page.locator('.pg-item[data-page="79"]');
  const fraction = () => portrait.evaluate((sheet) => {
    const viewport = sheet.closest('.cvs')!;
    const mid = viewport.getBoundingClientRect().top + viewport.clientHeight / 2;
    return (mid - sheet.getBoundingClientRect().top) / sheet.getBoundingClientRect().height;
  });
  await portrait.evaluate((sheet) => {
    const viewport = sheet.closest('.cvs')!;
    viewport.scrollTop += sheet.getBoundingClientRect().bottom - 70
      - viewport.getBoundingClientRect().top - viewport.clientHeight / 2;
  });
  await expect(page.locator('.vtb-page-badge')).toHaveText('79 / 120');
  const before = await fraction();
  for (const [name, width] of [['Hide', 1248], ['Show', 1120]] as const) {
    await page.getByRole('button', { name: name + ' page thumbnails' }).click();
    await expect.poll(geometry).toMatchObject({ width, overflow: 0 });
    expect(await fraction()).toBeCloseTo(before, 3);
    await expect(page.locator('.vtb-page-badge')).toHaveText('79 / 120');
  }

  await root.evaluate((el) => {
    const sheet = el.querySelectorAll<HTMLElement>('.pg-item')[79];
    el.scrollTop += sheet.getBoundingClientRect().top - el.getBoundingClientRect().top
      + (sheet.offsetHeight - el.clientHeight) / 2;
  });
  await expect(page.locator('.vtb-page-badge')).toHaveText('80 / 120');
  for (const width of [1024, 1920, 2560, 3440]) {
    await page.setViewportSize({ width, height: 768 });
    await expect.poll(geometry).toMatchObject({ width: width - 160, centers: true, overflow: 0 });
    expect((await geometry()).fraction).toBeCloseTo(0.5, 2);
    await expect(page.locator('.vtb-page-badge')).toHaveText('80 / 120');
  }
  await page.locator('[aria-label^="Enter full screen"]').click();
  await expect.poll(geometry).toMatchObject({ width: 3408, centers: true, overflow: 0 });
  expect((await geometry()).fraction).toBeCloseTo(0.5, 2);
  await page.keyboard.press('Escape');
  await expect.poll(geometry).toMatchObject({ width: 3280, centers: true, overflow: 0 });
  expect((await geometry()).fraction).toBeCloseTo(0.5, 2);
});

test('Electron pinch anchors the PDF, preserves wheel scrolling and drag, and returns to Fit', async ({ page }) => {
  await openDocument(page);
  const root = page.locator('.cvs');
  const box = (await root.boundingBox())!;
  const x = Math.round(box.x + box.width * 0.6);
  const y = Math.round(box.y + box.height * 0.6);
  const cdp = await page.context().newCDPSession(page);
  const pinch = (scaleFactor: number) => cdp.send('Input.synthesizePinchGesture', {
    x, y, scaleFactor, gestureSourceType: 'mouse', relativeSpeed: 450,
  });
  const point = () => page.locator('.pg-item').first().evaluate((el, [px, py]) => {
    const rect = el.getBoundingClientRect();
    return [(px - rect.left) / rect.width, (py - rect.top) / rect.height];
  }, [x, y]);
  const ignoredWheels = await page.evaluate(() => {
    const send = (selector: string, options: WheelEventInit) => document.querySelector(selector)!
      .dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 5, ...options }));
    return [
      send('.vtb', { ctrlKey: true }),
      send('.cvs', { ctrlKey: true, deltaMode: WheelEvent.DOM_DELTA_LINE }),
      send('.cvs', { ctrlKey: true, shiftKey: true }),
      send('.cvs', {}),
    ];
  });
  expect(ignoredWheels).toEqual([true, true, true, true]);
  const start = await point();
  await pinch(1.5);
  await expect(page.locator('.zoom-label-full')).toHaveText('282%');
  const zoomed = await point();
  expect(zoomed[0]).toBeCloseTo(start[0], 3);
  expect(zoomed[1]).toBeCloseTo(start[1], 3);
  expect(await page.evaluate(() => visualViewport?.scale)).toBe(1);
  await pinch(0.9);
  await expect(page.locator('.zoom-label-full')).toHaveText('254%');
  const beforeWheel = await position(page);
  await page.mouse.move(x, y);
  await page.mouse.wheel(40, 60);
  await expect.poll(() => position(page)).toMatchObject({
    x: beforeWheel.x + 40, y: beforeWheel.y + 60, zoom: beforeWheel.zoom,
  });
  await page.mouse.down();
  await page.mouse.move(x - 50, y - 40, { steps: 6 });
  await expect(root).toHaveClass(/is-panning/);
  await page.mouse.up();
  await expect(root).not.toHaveClass(/is-panning/);
  const panned = await position(page);
  expect(panned.x).toBeGreaterThan(beforeWheel.x + 60);
  expect(panned.y).toBeGreaterThan(beforeWheel.y + 80);
  await page.setViewportSize({ width: 1100, height: 720 });
  expect((await position(page)).width).toBe(panned.width);
  await page.locator('.zoom-badge').click();
  await expect.poll(() => position(page)).toMatchObject({ x: 0, width: 940 });
  await expect(root).toHaveClass(/fit-mode/);
});

test('a new search action stops an in-flight reveal without replaying it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openDocument(page, true);
  await page.keyboard.press('Control+f');
  const input = page.getByRole('textbox', { name: 'Search document text' });
  const root = page.locator('.cvs');
  const mark = page.locator('mark.active-match');
  for (const action of ['previous', 'clear', 'replace', 'escape']) {
    await input.fill('');
    await root.evaluate((el) => el.scrollTo(0, 0));
    await input.fill('Beacon');
    await expect(page.locator('.search-count')).toHaveText('1 of 6');
    await input.press('Enter');
    await expect(mark).toHaveAttribute('data-match-id', '1');
    await expect(mark).toBeInViewport({ ratio: 0.999 });
    await input.press('Enter');
    await page.waitForFunction(() => document.querySelector('.cvs')!.scrollTop > 0);
    if (action === 'previous') {
      await input.press('Shift+Enter');
      await expect(mark).toHaveAttribute('data-match-id', '1');
      await expect(mark).toBeInViewport({ ratio: 0.999 });
    } else if (action === 'escape') {
      await input.press('Escape');
      await expect(input).toHaveCount(0);
    } else {
      await input.fill(action === 'clear' ? '' : 'missing');
      await expect(mark).toHaveCount(0);
    }
    // Observe subsequent frames, including the original scroll's destination.
    const offsets = await root.evaluate(async (el) => {
      const samples = [];
      for (let i = 0; i < 32; i++) {
        await new Promise(requestAnimationFrame);
        samples.push(el.scrollTop);
      }
      return samples;
    });
    expect(offsets[0]).toBeGreaterThan(0);
    expect(offsets[0]).toBeLessThan(350);
    expect(new Set(offsets).size).toBe(1);
  }
  await page.keyboard.press('Control+f');
  await expect(input).toHaveValue('Beacon');
  await input.press('Enter');
  await expect(page.locator('[data-page="119"] mark.active-match')).toBeInViewport({ ratio: 0.999 });
});

test('ordinary navigation supersedes pending search and replacement starts at the first page', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await openDocument(page, true);
  await page.keyboard.press('Control+f');
  const input = page.getByRole('textbox', { name: 'Search document text' });
  const root = page.locator('.cvs');
  const badge = page.locator('.vtb-page-badge');
  await input.fill('Distant');
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(page.locator('.search-count')).toHaveText('1 of 1');
  await expect(badge).toHaveText('2 / 120');
  await expect(page.locator('[data-page="2"].pg-item')).toBeInViewport();
  await input.press('Enter');
  await expect(page.locator('[data-page="119"] mark.active-match')).toBeInViewport({ ratio: 0.999 });

  await expect(badge).toHaveText('119 / 120');
  const distance = await root.evaluate((el) => {
    const mark = el.querySelector('mark.active-match')!.getBoundingClientRect();
    const view = el.getBoundingClientRect();
    return Math.abs(mark.top + mark.height / 2 - view.top - view.height / 2);
  });
  expect(distance).toBeLessThanOrEqual(1);

  const replacement = await PDFDocument.create();
  for (let i = 0; i < 5; i++) {
    replacement.addPage([842, 595]).drawText('Replacement', { x: 50, y: 400 });
  }
  // Replace during a new search, using the same filename to exercise page identity.
  await input.fill('Beacon');
  await root.evaluate((el, bytes) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([new Uint8Array(bytes)], 'positions.pdf', { type: 'application/pdf' }));
    el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  }, Array.from(await replacement.save()));
  await expect(input).toHaveCount(0);
  await expect(page.locator('[data-page="1"].pg-item .textLayer')).toContainText('Replacement');
  await expect(badge).toHaveText('1 / 5');
  await expect(page.locator('.search-highlight')).toHaveCount(0);
  expect(await position(page)).toMatchObject({ x: 0, y: 0, width: 1120 });
  await page.keyboard.press('Control+=');
  await page.getByRole('button', { name: 'Close PDF' }).click();
  await expect(root).toHaveCount(0);
  expect(errors).toEqual([]);
});
