import { createCanvas, loadImage } from '@napi-rs/canvas';
import { expect, test } from '@playwright/test';

test('Android empty picker balances within the workspace and returns after clearing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 750 });
  await page.goto('/tool/images-to-pdf?platform=android');
  const picker = page.getByRole('button', { name: /Images to PDF.*Choose images/i });
  const workspace = page.locator('#main-content');
  await expect(page.getByRole('banner').getByText('Images to PDF', { exact: true })).toBeVisible();

  async function expectBalanced() {
    await expect(picker).toBeVisible();
    const card = (await picker.boundingBox())!;
    const main = (await workspace.boundingBox())!;
    const above = card.y - main.y;
    const below = main.y + main.height - card.y - card.height;
    expect(above).toBeGreaterThan(80);
    expect(below).toBeGreaterThan(above);
    expect(below - above).toBeLessThan(100);
  }

  await expectBalanced();
  await picker.locator('input').setInputFiles('e2e/fixtures/sample.png');
  await expect(picker).toBeHidden();
  const remove = page.getByRole('button', { name: 'Remove sample.png' });
  await expect(remove).toBeVisible();
  await remove.click();
  await expectBalanced();
});

test('optional advanced disclosures start collapsed and retain settings across keyboard and pointer toggles', async ({ page }) => {
  await page.goto('/tool/text-to-pdf');
  const trigger = page.locator('summary', { hasText: 'Advanced text formatting' });
  const size = page.getByLabel('Size (pt)');
  await expect(trigger).toBeVisible();
  await expect(size).toBeHidden();
  await expect(page.locator('textarea').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create PDF' })).toBeVisible();

  await trigger.press('Enter');
  await expect(size).toBeVisible();
  await expect(size).toHaveAttribute('data-value', '11');
  await expect(size).toContainText('11 pt');

  await size.click();
  const listbox = page.getByRole('listbox');
  await expect(listbox).toBeVisible();
  await listbox.getByRole('option', { name: '16 pt' }).click();
  await expect(size).toHaveAttribute('data-value', '16');
  await expect(size).toContainText('16 pt');

  await trigger.press('Space');
  await expect(size).toBeHidden();
  await expect(page.locator('textarea').first()).toBeVisible();
  await trigger.press('Enter');
  await expect(size).toBeVisible();
  await expect(size).toHaveAttribute('data-value', '16');

  // Verify Protect PDF and Images to PDF also start collapsed and preserve changes across re-renders
  await page.goto('/tool/protect');
  await page.locator('.dz.tool-file-picker input[type="file"]').setInputFiles('e2e/fixtures/sample.pdf');
  await expect(page.locator('text=Set Document Password')).toBeVisible();
  const protectTrigger = page.locator('summary', { hasText: 'Encryption and permissions' });
  const rc4Radio = page.getByRole('radio', { name: /RC4-128/i });
  await expect(protectTrigger).toBeVisible();
  await expect(rc4Radio).toBeHidden();
  await expect(page.getByRole('button', { name: 'Protect PDF' })).toBeVisible();

  await protectTrigger.click();
  await rc4Radio.click();
  await expect(rc4Radio).toHaveAttribute('aria-checked', 'true');
  await protectTrigger.click();
  await expect(rc4Radio).toBeHidden();
  // Trigger parent state re-render via password input while collapsed
  await page.getByPlaceholder('Enter password to open this PDF').fill('Secret123');
  await expect(rc4Radio).toBeHidden();
  await protectTrigger.click();
  await expect(rc4Radio).toBeVisible();
  await expect(rc4Radio).toHaveAttribute('aria-checked', 'true');

  await page.goto('/tool/images-to-pdf');
  await page.locator('.dz.tool-file-picker input[type="file"]').setInputFiles('e2e/fixtures/sample.png');
  const imagesTrigger = page.locator('summary', { hasText: 'Advanced image and page settings' });
  const standardMargin = page.getByRole('radio', { name: 'Standard', exact: true });
  await expect(imagesTrigger).toBeVisible();
  await expect(standardMargin).toBeHidden();
  await expect(page.getByRole('radiogroup', { name: /Page size & layout/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /Create PDF from 1 photo/i })).toBeVisible();
  await imagesTrigger.click();
  await standardMargin.click();
  await imagesTrigger.click();
  await expect(standardMargin).toBeHidden();
  await imagesTrigger.click();
  await expect(standardMargin).toHaveAttribute('aria-checked', 'true');
});

test('custom dropdown supports keyboard navigation, Escape restoration, typeahead, outside click, and long page lists', async ({ page }) => {
  await page.goto('/tool/text-to-pdf');
  await page.locator('summary', { hasText: 'Advanced text formatting' }).click();
  const spacing = page.getByLabel('Spacing');
  await spacing.focus();
  await spacing.press('Enter');
  await expect(page.getByRole('listbox')).toBeVisible();

  await spacing.press('ArrowDown');
  await spacing.press('End');
  await spacing.press('Enter');
  await expect(spacing).toHaveAttribute('data-value', '2');
  await expect(spacing).toContainText('2.0 (Double)');

  // Opening and pressing Escape keeps existing value and returns focus
  await spacing.press('ArrowDown');
  await spacing.press('ArrowUp');
  await spacing.press('Escape');
  await expect(page.getByRole('listbox')).toBeHidden();
  await expect(spacing).toHaveAttribute('data-value', '2');
  await expect(spacing).toBeFocused();

  // Outside click dismisses opened menu
  await spacing.click();
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.locator('h2, .lede, textarea').first().click();
  await expect(page.getByRole('listbox')).toBeHidden();

  // Sign PDF handles multi-page dynamic lists cleanly
  await page.goto('/tool/sign');
  await page.locator('.dz.tool-file-picker input[type="file"]').setInputFiles('e2e/fixtures/sample.pdf');
  const signPage = page.getByLabel('Sign Page');
  await expect(signPage).toBeVisible();
  await signPage.click();
  const signList = page.getByRole('listbox');
  await expect(signList).toBeVisible();
  await signList.getByRole('option', { name: 'Page 3' }).click();
  await expect(signPage).toHaveAttribute('data-value', '3');
  await expect(signPage).toContainText('Page 3');

  // Compress PDF unit selector works cleanly within narrow phone viewport without clipping
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/tool/compress?platform=android');
  await page.locator('.dz.tool-file-picker input[type="file"]').setInputFiles('e2e/fixtures/sample.pdf');
  await page.getByRole('tab', { name: /Target size/i }).click();
  const unitTrigger = page.getByRole('combobox', { name: 'Target size unit' });
  await unitTrigger.scrollIntoViewIfNeeded();
  await unitTrigger.click();
  const unitMenu = page.getByRole('listbox');
  await expect(unitMenu).toBeVisible();
  const box = (await unitMenu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  await unitMenu.getByRole('option', { name: 'MB' }).click();
  await expect(unitTrigger).toHaveAttribute('data-value', 'MB');
});

test('unified file-selection picker completes empty-to-selected-to-empty across all 12 file-first tools', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const tools = [
    { id: 'images-to-pdf', fixture: 'e2e/fixtures/sample.png', fileName: 'sample.png' },
    { id: 'merge', fixture: 'e2e/fixtures/sample.pdf', fileName: 'sample.pdf' },
    { id: 'split', fixture: 'e2e/fixtures/sample.pdf', fileName: 'sample.pdf' },
    { id: 'reorder', fixture: 'e2e/fixtures/sample.pdf', fileName: 'sample.pdf' },
    { id: 'rotate', fixture: 'e2e/fixtures/sample.pdf', fileName: 'sample.pdf' },
    { id: 'remove-pages', fixture: 'e2e/fixtures/sample.pdf', fileName: 'sample.pdf' },
    { id: 'compress', fixture: 'e2e/fixtures/sample.pdf', fileName: 'sample.pdf' },
    { id: 'protect', fixture: 'e2e/fixtures/sample.pdf', fileName: 'sample.pdf' },
    { id: 'unlock', fixture: 'e2e/fixtures/sample.pdf', fileName: 'sample.pdf' },
    { id: 'sign', fixture: 'e2e/fixtures/sample.pdf', fileName: 'sample.pdf' },
    { id: 'pdf-to-images', fixture: 'e2e/fixtures/sample.pdf', fileName: 'sample.pdf' },
    { id: 'extract-text', fixture: 'e2e/fixtures/sample.pdf', fileName: 'sample.pdf' },
  ];

  for (const t of tools) {
    await page.goto(`/tool/${t.id}?platform=electron`);
    const picker = page.locator('.dz.tool-file-picker');
    await expect(picker).toBeVisible({ timeout: 10000 });
    await expect(picker.locator('.go')).toBeVisible();
    const box = (await picker.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(640);
    expect(box.height).toBeGreaterThanOrEqual(280);

    await picker.locator('input[type="file"]').setInputFiles(t.fixture);
    await expect(picker).toBeHidden();
    await expect(page.locator('.card.opts .cta')).toBeVisible({ timeout: 10000 });

    const removeBtn = page.getByRole('button', { name: `Remove ${t.fileName}` });
    await expect(removeBtn).toBeVisible();
    await removeBtn.click();
    await expect(picker).toBeVisible();
  }
});

test('unified picker supports keyboard focus, invalid multi-file guard, short windows, and web alignment', async ({ page }) => {
  // Desktop short window: compact ~104px layout keeps icon, heading, description, and CTA unclipped
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.goto('/tool/protect?platform=electron');
  const shortPicker = page.locator('.dz.tool-file-picker');
  await expect(shortPicker).toBeVisible();
  const shortBox = (await shortPicker.boundingBox())!;
  expect(shortBox.height).toBeLessThanOrEqual(120);
  const shortIcon = (await shortPicker.locator('.di svg').boundingBox())!;
  const shortTitle = (await shortPicker.locator('b').boundingBox())!;
  const shortDesc = (await shortPicker.locator('small').first().boundingBox())!;
  const shortCta = (await shortPicker.locator('.go').boundingBox())!;
  expect(shortIcon.width).toBeGreaterThanOrEqual(40);
  expect(shortTitle.height).toBeGreaterThan(0);
  expect(shortDesc.height).toBeGreaterThan(0);
  expect(shortCta.height).toBeGreaterThanOrEqual(44);
  expect(shortCta.y + shortCta.height).toBeLessThanOrEqual(420);
  expect(shortTitle.x).toBeGreaterThan(shortIcon.x + shortIcon.width);
  expect(shortCta.x).toBeGreaterThan(shortDesc.x + shortDesc.width);

  // Android short landscape: CTA visible without scrolling
  await page.setViewportSize({ width: 667, height: 375 });
  await page.goto('/tool/images-to-pdf?platform=android');
  const androidShortCta = (await page.locator('.dz.tool-file-picker .go').boundingBox())!;
  expect(androidShortCta.y + androidShortCta.height).toBeLessThanOrEqual(375);

  // Keyboard focus + Enter opens file chooser on desktop
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/tool/protect?platform=electron');
  const desktopPicker = page.locator('.dz.tool-file-picker');
  await desktopPicker.focus();
  await expect(desktopPicker).toBeFocused();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    desktopPicker.press('Enter'),
  ]);
  expect(chooser.isMultiple()).toBe(false);

  // Single-file tool rejects multiple files via DropZone validation
  await desktopPicker.locator('input[type="file"]').evaluate((el) => {
    const dt = new DataTransfer();
    dt.items.add(new File(['a'], 'a.pdf', { type: 'application/pdf' }));
    dt.items.add(new File(['b'], 'b.pdf', { type: 'application/pdf' }));
    const btn = el.closest('button');
    btn?.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await expect(desktopPicker).toBeVisible();
  await expect(page.getByText(/accepts only one PDF at a time/i)).toBeVisible();

  // Website editorial alignment: h1 and empty DropZone span full page container width (~1296px at 1440px),
  // and staged file + options panel align left and right within the same workspace.
  await page.goto('/tool/images-to-pdf?platform=web');
  const h1Box = (await page.locator('.wh1').boundingBox())!;
  const webEmptyBox = (await page.locator('.dz.tool-file-picker').boundingBox())!;
  expect(Math.abs(h1Box.x - webEmptyBox.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(h1Box.width - webEmptyBox.width)).toBeLessThanOrEqual(2);
  await page.locator('.dz.tool-file-picker input[type="file"]').setInputFiles('e2e/fixtures/sample.png');
  await expect(page.locator('.card.opts .cta')).toBeVisible();
  const stagedBox = (await page.locator('.fi').first().boundingBox())!;
  const optsBox = (await page.locator('.card.opts').boundingBox())!;
  expect(Math.abs(h1Box.x - stagedBox.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(h1Box.x + h1Box.width - (optsBox.x + optsBox.width))).toBeLessThanOrEqual(2);
});

test('Android Back dismisses open SelectField before leave confirmation; disclosure collapse and Tab model behave accessibly', async ({ page }) => {
  await page.addInitScript(() => {
    const callbacks = new Map<string, { event: string; callback: () => void }>();
    let nextId = 0;
    Object.assign(window, {
      androidBridge: {},
      Capacitor: {
        PluginHeaders: [{ name: 'App', methods: [
          { name: 'addListener', rtype: 'callback' },
          { name: 'removeListener', rtype: 'promise' },
          { name: 'getLaunchUrl', rtype: 'promise' },
        ] }],
        nativeCallback: (_plugin: string, _method: string, { eventName }: { eventName: string }, callback: () => void) => {
          const id = String(++nextId);
          callbacks.set(id, { event: eventName, callback });
          return id;
        },
        nativePromise: async (_plugin: string, method: string, options?: { callbackId: string }) => {
          if (method === 'removeListener' && options) callbacks.delete(options.callbackId);
        },
      },
    });
    window.addEventListener('test-native-back', () => {
      [...callbacks.values()].find(({ event }) => event === 'backButton')?.callback();
    });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/');
  await page.locator('.idx a[href$="/tool/text-to-pdf"]').first().click();
  await page.locator('textarea').fill('Draft text requiring navigation confirmation');
  await page.locator('summary', { hasText: 'Advanced text formatting' }).click();

  const sizeBtn = page.getByRole('combobox', { name: 'Size (pt)' });
  await sizeBtn.scrollIntoViewIfNeeded();
  await sizeBtn.click();
  await expect(page.getByRole('listbox')).toBeVisible();

  const leaveDialog = page.getByRole('dialog', { name: /Leave this tool|Cancel processing and leave/ });

  // First Android Back closes dropdown and stays on tool without opening leave-tool modal
  await page.evaluate(() => window.dispatchEvent(new Event('test-native-back')));
  await expect(page.getByRole('listbox')).toBeHidden();
  await expect(leaveDialog).toHaveCount(0);
  await expect(page).toHaveURL(/#\/tool\/text-to-pdf$/);

  // Second Android Back opens leave-tool confirmation dialog
  await page.evaluate(() => window.dispatchEvent(new Event('test-native-back')));
  await expect(leaveDialog).toBeVisible();
  await page.getByRole('button', { name: 'Stay here' }).click();

  // Sequential Tab skips popup options (tabIndex=-1), closes popup, and moves focus to Spacing
  await sizeBtn.focus();
  await sizeBtn.press('Enter');
  const openList = page.getByRole('listbox');
  await expect(openList).toBeVisible();
  const tabbables = await openList.locator('[role="option"]').evaluateAll((els) =>
    els.map((el) => (el as HTMLElement).tabIndex),
  );
  expect(tabbables.every((t) => t === -1)).toBe(true);
  await page.keyboard.press('Tab');
  await expect(openList).toBeHidden();
  await expect(page.getByRole('combobox', { name: 'Spacing' })).toBeFocused();

  // Keyboard selection keeps working via aria-activedescendant
  const spacingBtn = page.getByRole('combobox', { name: 'Spacing' });
  await spacingBtn.press('ArrowDown');
  await spacingBtn.press('ArrowDown');
  await spacingBtn.press('Enter');
  await expect(spacingBtn).toHaveAttribute('data-value', '1.5');
  await expect(openList).toBeHidden();

  // Moving focus outside the combobox closes open popup
  await sizeBtn.press('Enter');
  await expect(openList).toBeVisible();
  await page.locator('textarea').focus();
  await expect(openList).toBeHidden();

  // Calling blur() on trigger without another focus target (activeElement -> BODY) closes popup cleanly
  await sizeBtn.focus();
  await sizeBtn.press('Enter');
  await expect(openList).toBeVisible();
  await expect(sizeBtn).toHaveAttribute('aria-expanded', 'true');
  await sizeBtn.evaluate((el) => (el as HTMLElement).blur());
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(sizeBtn).toHaveAttribute('aria-expanded', 'false');

  // Switching directly from one open dropdown to another closes the first and opens the second
  await sizeBtn.click();
  await expect(openList).toBeVisible();
  await spacingBtn.click();
  await expect(sizeBtn).toHaveAttribute('aria-expanded', 'false');
  await expect(spacingBtn).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('listbox')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);

  // Collapsing the disclosure via keyboard/toggle (without outside click) closes open popup
  await sizeBtn.focus();
  await sizeBtn.press('Enter');
  await expect(openList).toBeVisible();
  await page.locator('details.tool-advanced').evaluate((d) => {
    (d as HTMLDetailsElement).open = false;
  });
  await expect(openList).toBeHidden();
});

test('320px Android Text to PDF spacing stacks cleanly without overlap and Electron dark-theme picker shadow applies', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/tool/text-to-pdf?platform=android');
  await page.locator('summary', { hasText: 'Advanced text formatting' }).click();

  const sizeBtn = page.getByRole('combobox', { name: 'Size (pt)' });
  const spacingBtn = page.getByRole('combobox', { name: 'Spacing' });
  await spacingBtn.scrollIntoViewIfNeeded();

  const sizeBox = (await sizeBtn.boundingBox())!;
  const spacingBox = (await spacingBtn.boundingBox())!;
  expect(spacingBox.y).toBeGreaterThanOrEqual(sizeBox.y + sizeBox.height - 1);
  expect(spacingBox.width).toBeGreaterThanOrEqual(200);

  const spacingValueClipped = await spacingBtn.locator('.select-field-value').evaluate(
    (el) => el.scrollWidth > el.clientWidth + 1,
  );
  expect(spacingValueClipped).toBe(false);

  await spacingBtn.click();
  const list = page.getByRole('listbox');
  await expect(list).toBeVisible();
  const listBox = (await list.boundingBox())!;
  expect(listBox.x).toBeGreaterThanOrEqual(0);
  expect(listBox.x + listBox.width).toBeLessThanOrEqual(320);

  const selectedOpt = list.locator('[role="option"][aria-selected="true"]');
  const labelBox = (await selectedOpt.locator('.select-field-option-label').boundingBox())!;
  const checkBox = (await selectedOpt.locator('.select-field-check').boundingBox())!;
  expect(labelBox.x + labelBox.width).toBeLessThanOrEqual(checkBox.x + 1);
  const optClipped = await selectedOpt.locator('.select-field-option-label').evaluate(
    (el) => el.scrollWidth > el.clientWidth + 1,
  );
  expect(optClipped).toBe(false);

  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(hasOverflow).toBe(false);

  // Electron dark-theme picker shadow selector matches root document element
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem('intab.theme', 'dark');
  });
  await page.goto('/tool/protect?platform=electron');
  const darkPicker = page.locator('.dz.tool-file-picker');
  await expect(darkPicker).toBeVisible();
  const darkThemeMeta = await darkPicker.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      theme: document.documentElement.getAttribute('data-theme'),
      platform: document.documentElement.getAttribute('data-platform'),
      dzShadowVar: style.getPropertyValue('--dz-shadow').trim(),
      boxShadow: style.boxShadow,
    };
  });
  expect(darkThemeMeta.theme).toBe('dark');
  expect(darkThemeMeta.platform).toBe('electron');
  expect(darkThemeMeta.dzShadowVar).toContain('0.34');
  // At rest the picker uses both dark material shadows. Hover keeps the picker token.
  expect(darkThemeMeta.boxShadow).toContain('rgba(0, 0, 0, 0.31)');
  expect(darkThemeMeta.boxShadow).toContain('rgba(0, 0, 0, 0.32)');
  await darkPicker.hover();
  await expect(darkPicker).toHaveCSS('box-shadow', /rgba\(0, 0, 0, 0\.34\)/);
});

test.describe('Android scanner return', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('Android tool presses scale the icon immediately while the card still animates', async ({ page }) => {
    await page.goto('/?platform=android');
    const card = page.locator('.main a[href$="/tool/text-to-pdf"]');
    await card.hover();
    await page.mouse.down();
    try {
      const icon = card.locator('svg');
      await expect(icon).toHaveCSS('transition-duration', '0s');
      await expect(icon).toHaveCSS('transform', 'matrix(0.98, 0, 0, 0.98, 0, 0)');
      await expect(card).toHaveCSS('transition-property', 'background-color, box-shadow');
    } finally {
      await page.mouse.up();
    }
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`rounded Android workspace corners match the header after navigation in ${theme} mode`, async ({ page }) => {
      await page.addInitScript(value => localStorage.setItem('intab.theme', value), theme);
      await page.goto('/?platform=android');
      await page.locator('.hdr .mn').tap();
      const scrim = page.locator('.scr');
      await expect(scrim).toHaveCSS('opacity', '1');
      await scrim.tap({ position: { x: 380, y: 200 } });
      await expect(scrim).toHaveCSS('opacity', '0');
      await page.locator('.main a[href$="/tool/text-to-pdf"]').tap();
      await expect(page.locator('.main textarea').first()).toBeVisible();
      const checkCorners = async () => {
        const { y, width } = (await page.locator('.main').boundingBox())!;
        const clip = { x: 0, y: Math.round(y) - 4, width, height: 8 };
        const ctx = createCanvas(width, clip.height).getContext('2d');
        ctx.drawImage(await loadImage(await page.screenshot({ clip })), 0, 0);
        const pixel = (x: number, row: number) => Array.from(ctx.getImageData(x, row, 1, 1).data);
        expect(pixel(1, 5)).toEqual(pixel(1, 1));
        expect(pixel(width - 2, 5)).toEqual(pixel(width - 2, 1));
      };
      await checkCorners();
      await page.goBack();
      await expect(page.getByTestId('scan-document-fab')).toBeVisible();
      await checkCorners();
    });
  }

  test('cancel releases touch feedback and the floating pill preserves catalog reachability', async ({ page }) => {
    await page.addInitScript(() => {
      Object.assign(window, {
        androidBridge: {},
        Capacitor: {
          PluginHeaders: [{ name: 'DocumentScanner', methods: [{ name: 'startScan', rtype: 'promise' }] }],
          nativePromise: async (_plugin: string, method: string) => {
            if (method === 'startScan') {
              await new Promise(resolve => window.addEventListener('cancel-scan', resolve, { once: true }));
              return { status: 'cancelled' };
            }
          },
        },
      });
    });
    await page.goto('/#/');
    const pill = page.getByTestId('scan-document-fab');
    const tile = page.locator('button.cell');
    const main = page.locator('#main-content');
    const bounds = (await main.boundingBox())!;
    const nav = (await page.locator('.vt').boundingBox())!;
    expect(bounds.y + bounds.height).toBeCloseTo(nav.y, 0);
    const dock = page.getByTestId('scan-document-fab-dock');
    await expect(dock).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    // With zero emulated safe-area insets, the catalog uses normal phone padding.
    await expect(main).toHaveCSS('padding-bottom', '36px');
    for (const button of [tile, pill]) {
      const shadow = await button.evaluate(el => getComputedStyle(el).boxShadow);
      await button.tap();
      await expect(pill).toBeDisabled();
      await page.evaluate(() => window.dispatchEvent(new Event('cancel-scan')));
      await expect(pill).toBeEnabled();
      await expect(button).toHaveCSS('box-shadow', shadow);
    }
    await main.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(pill).toHaveAttribute('data-visible', 'false');
    expect(await main.boundingBox()).toEqual(bounds);
    await expect(pill).not.toBeInViewport();
    const last = (await main.locator('.cell').last().boundingBox())!;
    // Scroll dimensions round to whole pixels while the tile and nav keep fractional bounds.
    const gap = nav.y - (last.y + last.height);
    expect(Math.abs(gap - 36)).toBeLessThan(1);
    await main.evaluate(el => { el.scrollTop -= 14; });
    await expect(pill).toHaveAttribute('data-visible', 'true');
    await expect(pill).toBeInViewport();
    expect(await main.boundingBox()).toEqual(bounds);
    await page.setViewportSize({ width: 768, height: 1024 });
    await expect(main).toHaveCSS('padding-bottom', '28px');
  });
});

test('app header and Open PDF switch colors with the catalog in the first theme paint', async ({ page }) => {
  for (const platform of ['android', 'electron']) {
    await page.setViewportSize({ width: platform === 'android' ? 390 : 1280, height: 800 });
    await page.goto('/?platform=' + platform);
    await page.locator('.idx').first().waitFor();
    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
      await page.emulateMedia({ reducedMotion });
      for (let i = 0; i < 2; i++) {
        // Catch transitions at the attribute change, before a locator assertion can miss them.
        const lagging = await page.evaluate(() => new Promise<string[]>(resolve => {
          const observer = new MutationObserver(() => {
            observer.disconnect();
            const surfaces = document.querySelectorAll('.hdr, .hdr .ib, .hdr .hs, .cnt > .dz');
            resolve(Array.from(surfaces).flatMap(el => el.getAnimations()
              .filter((a): a is CSSTransition => a instanceof CSSTransition)
              .filter(a => Number(a.effect?.getComputedTiming().endTime) > 1)
              .map(a => el.className + ' ' + a.transitionProperty)));
          });
          observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
          document.querySelector<HTMLButtonElement>('.theme-toggle')!.click();
        }));
        expect(lagging).toEqual([]);
      }
    }
  }
});

test('Open File cards keep a solid edge and highlight the active drop target', async ({ page }) => {
  for (const path of ['/?platform=android', '/viewer?platform=electron', '/tool/merge?platform=web']) {
    await page.goto(path);
    const card = page.locator('.dz');
    await expect(card).toHaveCSS('border-style', 'solid');
    const restingColor = await card.evaluate(el => getComputedStyle(el).borderColor);
    await card.dispatchEvent('dragover');
    await expect(card).not.toHaveCSS('border-color', restingColor);
    await expect(card).toHaveCSS('border-style', 'solid');
    await card.dispatchEvent('dragleave');
    await expect(card).toHaveCSS('border-color', restingColor);
  }
});

test('staged Add card retains its material, keyboard ring and drop feedback without motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/tool/pdf-to-images');
  await page.locator('.tool-file-picker input').setInputFiles('e2e/fixtures/sample.pdf');
  const add = page.getByRole('button', { name: /Add more files/ });
  await expect(add).toBeVisible();
  await expect(add).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(add).not.toHaveCSS('box-shadow', 'none');
  await add.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(add).toBeFocused();
  await expect(add).toHaveCSS('outline-style', 'solid');
  const box = await add.boundingBox();
  await add.dispatchEvent('dragover');
  await expect(add).toHaveCSS('border-style', 'solid');
  expect(await add.evaluate(el => getComputedStyle(el, '::before').opacity)).toBe('0.09');
  expect(await add.evaluate(el => el.getAnimations().length)).toBe(0);
  await add.dispatchEvent('dragleave');
  await expect(add).toHaveCSS('border-style', 'dashed');
  expect(await add.boundingBox()).toEqual(box);
});

test.describe('Android staged file selection', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('dismissing the picker clears touch feedback even if Chromium retains hover', async ({ page }) => {
    await page.goto('/tool/merge?platform=android');
    await page.locator('.tool-file-picker input').setInputFiles('e2e/fixtures/sample.pdf');
    const add = page.locator('.dz.add');
    const material = () => add.evaluate(el => {
      const style = getComputedStyle(el);
      return [style.backgroundColor, style.borderColor, style.color, getComputedStyle(el, '::before').opacity];
    });
    const rest = await material();
    const chooser = page.waitForEvent('filechooser');
    await add.tap();
    await (await chooser).setFiles([]);
    await expect.poll(material).toEqual(rest);
    await expect(page.locator('.fi')).toHaveCount(1);
  });
});

test('Protect recesses valid inputs and preserves the password mismatch state', async ({ page }) => {
  await page.goto('/tool/protect');
  await page.locator('.tool-file-picker input').setInputFiles('e2e/fixtures/sample.pdf');
  const fields = page.locator('.password-input-control');
  await expect(fields).toHaveCount(2);
  await expect(fields.first()).toHaveCSS('box-shadow', /inset/);
  await fields.first().fill('example');
  await fields.last().fill('different');
  await expect(fields.last()).toHaveAttribute('aria-invalid', 'true');
  await expect(fields.last()).toHaveCSS('box-shadow', 'none');
  await fields.last().fill('example');
  await expect(fields.last()).toHaveCSS('box-shadow', /inset/);
  await page.getByRole('button', { name: 'Show confirm password' }).click();
  await expect(fields.last()).toHaveAttribute('type', 'text');
  await expect(fields.last()).toHaveCSS('box-shadow', /inset/);
});

test('Android sends the current surface colors and icon mode together on theme changes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => {
    Object.assign(window, {
      NativeIntent: {
        setSystemBarTheme(dark: boolean, top: number, bottom: number) {
          const root = document.documentElement;
          root.dataset.bars = [dark, top, bottom].join(',');
          if (root.dataset.theme !== (dark ? 'dark' : 'light')) root.dataset.staleBars = 'true';
        },
      },
    });
  });
  await page.goto('/?platform=android');
  const toggle = page.getByRole('button', { name: 'Toggle theme' });
  async function checkBars(dark: boolean) {
    await expect(toggle).toBeVisible();
    const colors = await page.evaluate(() => {
      function surface(selector: string) {
        const el = document.querySelector<HTMLElement>(selector);
        const css = getComputedStyle(el?.offsetHeight ? el : document.body).backgroundColor;
        return css.match(/\d+/g)!.reduce((acc, channel) => acc * 256 + Number(channel), 0);
      }
      return [surface('.app > .hdr'), surface('.app > .vt')];
    });
    await expect(page.locator('html')).toHaveAttribute('data-bars', [dark, ...colors].join(','));
    await expect(page.locator('html')).not.toHaveAttribute('data-stale-bars', 'true');
  }
  await checkBars(true);
  await toggle.click();
  await checkBars(false);
  await page.reload();
  await checkBars(false);
  await toggle.click();
  await checkBars(true);
  await page.setViewportSize({ width: 844, height: 390 });
  await checkBars(true);
});

test('leaving a dropdown option clears hover without changing the keyboard choice', async ({ page }) => {
  await page.goto('/tool/text-to-pdf?platform=electron');
  await page.locator('.tool-advanced > summary').first().click();
  const trigger = page.getByRole('combobox', { name: 'Spacing' });
  await trigger.click();
  const option = page.getByRole('option', { name: /Double/ });
  await expect(option).toHaveAttribute('aria-selected', 'false');
  const rest = await option.evaluate(el => getComputedStyle(el).backgroundColor);
  await option.hover();
  await expect(option).not.toHaveCSS('background-color', rest);
  await page.mouse.move(1, 1);
  await expect(option).toHaveCSS('background-color', rest);
  await expect(trigger).toHaveAttribute('data-value', '1.3');
  await trigger.press('ArrowDown');
  await trigger.press('Enter');
  await expect(trigger).toHaveAttribute('data-value', '1.5');
});
