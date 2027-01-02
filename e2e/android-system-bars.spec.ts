import { expect, test, type Page } from '@playwright/test';

test.use({ hasTouch: true, viewport: { width: 392, height: 835 }, colorScheme: 'light' });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      androidBridge: {},
      NativeIntent: {
        setSystemBarTheme(dark: boolean, top: number) {
          document.documentElement.dataset.statusBar = [dark, top].join(',');
        },
      },
    });
  });
});

async function expectBar(page: Page, selector: string) {
  const surface = page.locator(selector);
  await expect(surface).toBeVisible();
  const expected = await surface.evaluate((el) => {
    const rgb = getComputedStyle(el).backgroundColor.match(/\d+/g)!;
    const color = rgb.reduce((acc, channel) => acc * 256 + Number(channel), 0);
    return [document.documentElement.dataset.theme === 'dark', color].join(',');
  });
  await expect(page.locator('html')).toHaveAttribute('data-status-bar', expected);
}

async function expectWorkspaceCorners(page: Page, selector: string, radius: string, background?: string) {
  const result = await page.locator(selector).evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      radius: `${cs.borderTopLeftRadius} ${cs.borderTopRightRadius}`,
      bg: cs.backgroundColor,
    };
  });
  expect(result.radius).toBe(radius);
  if (background) {
    const expectedBg = await page.evaluate((expr) => {
      const probe = document.createElement('div');
      probe.style.backgroundColor = expr;
      document.body.appendChild(probe);
      const color = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return color;
    }, background);
    expect(result.bg).toBe(expectedBg);
  }
}

test('Android status bar follows Viewer, Editor, theme, fullscreen and return', async ({ page }) => {
  await page.goto('/#/');
  await expect(page.locator('.grid').first()).toBeVisible();
  await expectWorkspaceCorners(page, '.main', '24px 24px', 'var(--background)');
  await expectWorkspaceCorners(page, '.body', '0px 0px', 'var(--header)');
  await page.goto('/#/viewer');
  await page.locator('.empty-card input[type=file]').first().setInputFiles('e2e/fixtures/sample.pdf');
  await expect(page.locator('.pg-item canvas').first()).toBeVisible();
  await expectBar(page, '.vtb');
  await expectWorkspaceCorners(page, '.main', '0px 0px', 'var(--background)');
  await page.getByRole('button', { name: /Enter full screen/ }).tap();
  await expect(page.locator('.viewer-shell.is-fullscreen')).toBeVisible();
  await page.locator('.viewer-pill-tl button').tap();
  await expectBar(page, '.vtb');
  await page.getByRole('button', { name: 'More document actions' }).tap();
  await page.getByRole('menuitem', { name: /Open in Editor/ }).tap();
  await expectBar(page, '.ed-topbar');
  await expectWorkspaceCorners(page, '.main', '0px 0px', 'var(--background)');
  await page.getByRole('button', { name: 'More actions' }).tap();
  await page.getByText('Switch to dark theme').tap();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expectBar(page, '.ed-topbar');
  await expectWorkspaceCorners(page, '.main', '0px 0px', 'var(--background)');
  await page.getByRole('button', { name: 'Back to viewer' }).tap();
  await expectBar(page, '.vtb');
  await page.getByRole('button', { name: 'Close PDF' }).tap();
  await expectBar(page, '.app > .hdr');
  await expectWorkspaceCorners(page, '.main', '24px 24px', 'var(--background)');
});

test('Android status bar tracks Combine canvas, preview and batch selection', async ({ page }) => {
  await page.goto('/#/tool/combine-pages');
  await page.locator('.tool-file-picker input').setInputFiles('e2e/fixtures/sample.pdf');
  const tap = (name: string) => page.getByRole('button', { name, exact: true }).tap();
  await expectBar(page, '.cp-desk');
  await expectWorkspaceCorners(page, '.main', '0px 0px', 'var(--background)');
  await expectWorkspaceCorners(page, '.body', '0px 0px', 'var(--background)');
  await tap('Crop');
  await tap('Top');
  await tap('Apply crop');
  await tap('Preview');
  await expect(page.locator('[aria-label="Generated PDF"] canvas')).toBeVisible();
  await expectWorkspaceCorners(page, '.main', '0px 0px', 'var(--background)');
  await page.setViewportSize({ width: 835, height: 364 });
  await expectBar(page, '.cp-desk');
  await expectWorkspaceCorners(page, '.main', '0px 0px');
  await expectWorkspaceCorners(page, '.body', '0px 0px', 'var(--background)');
  await tap('Back to editing');
  await tap('Select pages');
  await expect(page.locator('.cp-options')).toBeVisible();
  await expectBar(page, 'body');
  await expectWorkspaceCorners(page, '.main', '0px 0px');
  await expectWorkspaceCorners(page, '.body', '0px 0px', 'var(--background)');
  await page.setViewportSize({ width: 392, height: 835 });
  await expectWorkspaceCorners(page, '.main', '0px 0px', 'var(--background)');
  await expectWorkspaceCorners(page, '.body', '0px 0px', 'var(--background)');
  await tap('Back to workspace');
  await expectBar(page, '.cp-desk');
  await expectWorkspaceCorners(page, '.main', '0px 0px', 'var(--background)');
});

test('Android Combine workspace keeps square outer corners in dark theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => localStorage.setItem('intab.theme', 'dark'));
  await page.goto('/#/tool/combine-pages');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('.tool-file-picker input').setInputFiles('e2e/fixtures/sample.pdf');
  await expectBar(page, '.cp-desk');
  await expectWorkspaceCorners(page, '.main', '0px 0px', 'var(--background)');
  await expectWorkspaceCorners(page, '.body', '0px 0px', 'var(--background)');
  await page.setViewportSize({ width: 835, height: 364 });
  await expectBar(page, '.cp-desk');
  await expectWorkspaceCorners(page, '.main', '0px 0px');
  await expectWorkspaceCorners(page, '.body', '0px 0px', 'var(--background)');
});

for (const theme of ['light', 'dark'] as const) {
  test(`status bar follows dialog dimming and dismissal in ${theme} mode`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('intab.theme', t), theme);
    await page.goto('/#/tool/combine-pages');
    await page.locator('.tool-file-picker input').setInputFiles('e2e/fixtures/sample.pdf');
    await expectBar(page, '.cp-desk');
    await page.getByRole('button', { name: 'Remove sample.pdf' }).tap();
    const color = await page.locator('.modal-backdrop').evaluate((el) => {
      const rgb = (e: Element) =>
        getComputedStyle(e)
          .backgroundColor.match(/[\d.]+/g)!
          .map(Number);
      const base = rgb(document.querySelector('.cp-desk')!);
      const overlay = rgb(el);
      const alpha = overlay[3];
      return base.reduce((n, v, i) => n * 256 + Math.round(v * (1 - alpha) + overlay[i] * alpha), 0);
    });
    await expect(page.locator('html')).toHaveAttribute(
      'data-status-bar',
      [theme === 'dark', color].join(','),
    );
    await page.getByRole('button', { name: 'Cancel', exact: true }).tap();
    await expectBar(page, '.cp-desk');
  });
  test(`touch release leaves no hover after dialog dismissal in ${theme} mode`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('intab.theme', t), theme);
    await page.goto('/#/tool/combine-pages');
    await page.locator('.tool-file-picker input').setInputFiles('e2e/fixtures/sample.pdf');
    const back = page.getByRole('button', { name: 'Remove sample.pdf' });
    await expect(back).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    // Recreate WebView's retained compatibility hover even if this Chromium clears it.
    const point = await back.boundingBox();
    await page.mouse.move(point!.x + 10, point!.y + 10);
    await page.waitForFunction(() => document.querySelector('.desk-head button')?.matches(':hover'));
    await page.waitForTimeout(250);
    expect(await back.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    await back.tap();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(back).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  });
}
