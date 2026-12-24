import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const SHOT_DIR = path.resolve('scratch/web-nav-loading');

test.describe('Web-only two-stage tool navigation loading feedback', () => {
  test.beforeAll(() => {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
  });

  test('desktop web: card spinner alignment, zero height shift, exact workspace centering (light & dark)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    const card = page.getByRole('link', { name: /PDF Editor:/ });
    await expect(card).toBeVisible();
    const idleBox = (await card.boundingBox())!;

    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    await page.route('**/src/editor/EditorPage.tsx*', async (route) => {
      await gate;
      await route.continue();
    });

    await card.click();

    // Stage 1: spinner centered in original .tci container, exact same card height, opening label
    const spinner = card.locator('.tc-spinner');
    await expect(spinner).toBeVisible({ timeout: 500 });
    const pendingBox = (await card.boundingBox())!;
    expect(Math.abs(pendingBox.height - idleBox.height)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(pendingBox.width - idleBox.width)).toBeLessThanOrEqual(0.5);
    await expect(card).toContainText('Opening PDF Editor…');

    const iconBox = (await card.locator('.tci').boundingBox())!;
    const spinMetrics = await spinner.evaluate((el) => {
      const h = el as HTMLElement;
      const r = h.getBoundingClientRect();
      return {
        offsetW: h.offsetWidth,
        offsetH: h.offsetHeight,
        cx: r.x + r.width / 2,
        cy: r.y + r.height / 2,
      };
    });
    expect(spinMetrics.offsetW).toBeGreaterThanOrEqual(20);
    expect(spinMetrics.offsetW).toBeLessThanOrEqual(24);
    expect(spinMetrics.offsetH).toBe(spinMetrics.offsetW);
    expect(Math.abs(spinMetrics.cx - (iconBox.x + iconBox.width / 2))).toBeLessThanOrEqual(1);
    expect(Math.abs(spinMetrics.cy - (iconBox.y + iconBox.height / 2))).toBeLessThanOrEqual(1);

    await page.screenshot({ path: path.join(SHOT_DIR, 'desktop-card-pending-light.png') });

    // Stage 2: workspace loader inside <main>, header & footer visible, artwork centered in <main>
    const loader = page.locator('.web-ws-loader');
    await expect(loader).toBeVisible({ timeout: 1000 });
    await expect(loader).toContainText('Loading PDF Editor…');
    await expect(page.locator('header.wh')).toBeVisible();
    await expect(page.locator('footer.wf')).toBeVisible();

    const checkCenter = async () => {
      const m = (await page.locator('main.wmain').boundingBox())!;
      const a = (await page.locator('.web-ws-loader-anchor').boundingBox())!;
      const l = (await page.locator('.web-ws-loader-label').boundingBox())!;
      const dx = Math.abs((a.x + a.width / 2) - (m.x + m.width / 2));
      const dy = Math.abs((a.y + a.height / 2) - (m.y + m.height / 2));
      expect(a.width).toBeGreaterThanOrEqual(64);
      expect(a.width).toBeLessThanOrEqual(80);
      expect(dx).toBeLessThanOrEqual(1);
      expect(dy).toBeLessThanOrEqual(1);
      expect(l.y).toBeGreaterThanOrEqual(a.y + a.height);
      return { main: m, anchor: a, dx, dy };
    };

    const lightCenter = await checkCenter();
    await page.screenshot({ path: path.join(SHOT_DIR, 'desktop-workspace-light.png') });

    // Dark theme parity
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.waitForTimeout(80);
    await checkCenter();
    await page.screenshot({ path: path.join(SHOT_DIR, 'desktop-workspace-dark.png') });

    console.log('DESKTOP_CENTER_METRICS:', lightCenter);

    release();
    await expect(page.locator('.ed-start .dz')).toBeVisible({ timeout: 10000 });
    await expect(loader).toHaveCount(0);
  });

  test('mobile web: immediate card feedback & exact workspace centering (light & dark)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const card = page.getByRole('link', { name: /Compress:/ });
    await expect(card).toBeVisible();
    const idleBox = (await card.boundingBox())!;

    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    await page.route('**/src/tools/modules/CompressTool.tsx*', async (route) => {
      await gate;
      await route.continue();
    });

    await card.click();
    await expect(card.locator('.tc-spinner')).toBeVisible({ timeout: 500 });
    const pendingBox = (await card.boundingBox())!;
    expect(Math.abs(pendingBox.height - idleBox.height)).toBeLessThanOrEqual(0.5);
    await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-card-pending-light.png') });

    const loader = page.locator('.web-ws-loader');
    await expect(loader).toBeVisible({ timeout: 1000 });
    await expect(loader).toContainText('Loading Compress PDF…');

    const m = (await page.locator('main.wmain').boundingBox())!;
    const a = (await page.locator('.web-ws-loader-anchor').boundingBox())!;
    const dx = Math.abs((a.x + a.width / 2) - (m.x + m.width / 2));
    const dy = Math.abs((a.y + a.height / 2) - (m.y + m.height / 2));
    expect(dx).toBeLessThanOrEqual(1);
    expect(dy).toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-workspace-light.png') });

    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await page.waitForTimeout(80);
    await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-workspace-dark.png') });

    console.log('MOBILE_CENTER_METRICS:', { main: m, anchor: a, dx, dy });

    release();
    await expect(page.getByRole('heading', { name: 'Compress PDF', exact: true })).toBeVisible({ timeout: 10000 });
    await expect(loader).toHaveCount(0);
  });

  test('duplicate clicks, header cancellation, failure recovery with Retry, and warm cache', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    // 1. Duplicate clicks trigger only 1 lazy request; navigating via header cancels pending load
    let requestCount = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    await page.route('**/src/editor/EditorPage.tsx*', async (route) => {
      requestCount += 1;
      await gate;
      await route.continue();
    });

    await page.goto('/');
    const editorCard = page.getByRole('link', { name: /PDF Editor:/ });
    await editorCard.click();
    await editorCard.click({ force: true });
    await expect(page.locator('.web-ws-loader')).toBeVisible({ timeout: 1000 });
    expect(requestCount).toBe(1);

    // Click About in header while loading -> cancels & stays on About
    await page.locator('header.wh').getByRole('link', { name: 'About' }).click();
    await expect(page.getByRole('heading', { name: /About InTab PDF/i })).toBeVisible();
    await expect(page.locator('.web-ws-loader')).toHaveCount(0);
    release();
    await page.waitForTimeout(250);
    expect(new URL(page.url()).pathname).toBe('/about');

    // 2. Failed lazy import shows actionable Retry recovery card
    await page.unroute('**/src/editor/EditorPage.tsx*');
    let fail = true;
    await page.route('**/src/tools/modules/MergeTool.tsx*', async (route) => {
      if (fail) {
        await route.abort('failed');
      } else {
        await route.continue();
      }
    });
    await page.goto('/');
    await page.getByRole('link', { name: /Merge:/ }).click();
    const alert = page.locator('.web-ws-loader[role="alert"]');
    await expect(alert).toBeVisible({ timeout: 5000 });
    await expect(alert).toContainText('Could not load Merge PDF');

    fail = false;
    await alert.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByRole('heading', { name: 'Merge PDF files', exact: true })).toBeVisible({ timeout: 10000 });

    // 3. Warm cache: second navigation skips workspace loader
    await page.goto('/');
    await page.getByRole('link', { name: /Merge:/ }).click();
    await expect(page.getByRole('heading', { name: 'Merge PDF files', exact: true })).toBeVisible();
    await expect(page.locator('.web-ws-loader')).toHaveCount(0);
  });

  test('reduced motion disables press scale and spinner/orbit animations', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    await page.route('**/src/editor/EditorPage.tsx*', async (route) => {
      await gate;
      await route.continue();
    });

    await page.goto('/');
    const card = page.getByRole('link', { name: /PDF Editor:/ });
    await card.click();
    await expect(card).toHaveClass(/tc-pending/);
    await expect(card).toHaveCSS('transform', 'none');
    await expect(card.locator('.tc-spinner')).toHaveCSS('animation-name', 'none');
    await expect(page.locator('.web-ws-loader .paper-orbit-sheet').first()).toHaveCSS('animation-name', 'none');
    release();
    await expect(page.locator('.ed-start .dz')).toBeVisible({ timeout: 10000 });
  });

  test('strict platform isolation: Electron and Android never render web-only loading feedback', async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    await page.route('**/src/editor/EditorPage.tsx*', async (route) => {
      await gate;
      await route.continue();
    });

    // Electron
    await page.goto('/?platform=electron');
    const elCard = page.locator('.cell', { hasText: 'PDF Editor' });
    await expect(elCard).toBeVisible();
    await elCard.click();
    await page.waitForTimeout(250);
    await expect(page.locator('.tc-pending, .tc-spinner, .web-ws-loader')).toHaveCount(0);
    release();
    await expect(page.locator('.ed-start .dz')).toBeVisible({ timeout: 10000 });

    // Android
    let release2!: () => void;
    const gate2 = new Promise<void>((r) => {
      release2 = r;
    });
    await page.unroute('**/src/editor/EditorPage.tsx*');
    await page.route('**/src/tools/modules/CompressTool.tsx*', async (route) => {
      await gate2;
      await route.continue();
    });
    await page.goto('/?platform=android');
    const andCard = page.locator('.cell', { hasText: 'Compress' });
    await expect(andCard).toBeVisible();
    await andCard.click();
    await page.waitForTimeout(250);
    await expect(page.locator('.tc-pending, .tc-spinner, .web-ws-loader')).toHaveCount(0);
    release2();
    await expect(page.locator('.dz')).toBeVisible({ timeout: 10000 });
  });
});
