import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

const about = (page: Page) => page.locator('a[href="/about"]').first();
const dialog = (page: Page) => page.getByRole('dialog', { name: /Leave this tool|Cancel processing and leave/ });
const cancel = (page: Page) => page.getByRole('button', { name: 'Cancel processing', exact: true });
const result = (page: Page) => page.getByRole('region', { name: 'Processing results' });
const text = (page: Page) => page.getByRole('textbox', { name: 'Text content to convert to PDF' });

async function stagePdf(page: Page) {
  const pdf = await PDFDocument.create();
  pdf.addPage([90, 120]);
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'sample.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()),
  });
  await expect(page.getByRole('button', { name: 'Remove sample.pdf' })).toBeVisible();
}

async function holdEncoder(page: Page) {
  await page.addInitScript(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      if (this.width !== 180 || this.height !== 240) return encode.call(this, callback, type, quality);
      HTMLCanvasElement.prototype.toBlob = encode;
      encode.call(this, (blob) => {
        document.documentElement.dataset.encodePending = 'yes';
        window.addEventListener('release-test-encoder', () => callback(blob), { once: true });
      }, type, quality);
    };
  });
}

test('empty and cleared tools leave freely; Back dismisses a pending confirmation', async ({ page }) => {
  await page.goto('/tool/text-to-pdf');
  await about(page).click();
  await expect(page).toHaveURL(/\/about$/);
  await page.goBack();
  await text(page).fill('Keep my draft');
  await about(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByText(/Your text and settings/)).toBeVisible();
  await expect(dialog(page).getByRole('button', { name: 'Stay here' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(text(page)).toHaveValue('Keep my draft');

  // Browser Forward is a router-created history entry, so it is blocked too.
  await page.evaluate(() => history.forward());
  await expect(dialog(page)).toHaveCount(1);
  await expect(dialog(page)).toBeVisible();
  await page.evaluate(() => history.forward());
  await expect(dialog(page)).toBeHidden();
  await expect(text(page)).toHaveValue('Keep my draft');

  await page.getByRole('button', { name: 'Clear all text' }).click();
  await about(page).click();
  await expect(page).toHaveURL(/\/about$/);
});

test('shared departure confirmation protects all 15 tools and explicit leave resets work', async ({ page }) => {
  test.setTimeout(90000);
  const pdfTools = ['merge', 'split', 'reorder', 'rotate', 'remove-pages', 'crop', 'combine-pages', 'compress', 'protect',
    'unlock', 'sign', 'pdf-to-images', 'extract-text'];
  for (const id of [...pdfTools, 'images-to-pdf', 'text-to-pdf']) {
    await page.goto('/tool/' + id);
    if (id === 'text-to-pdf') {
      await page.getByRole('radio', { name: 'Landscape' }).click();
    } else if (id === 'images-to-pdf') {
      await page.locator('input[type="file"]').first().setInputFiles({
        name: 'sample.png', mimeType: 'image/png',
        buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY9sAAAAASUVORK5CYII=', 'base64'),
      });
      await expect(page.getByRole('button', { name: 'Remove sample.png' })).toBeVisible();
    } else {
      await stagePdf(page);
    }
    await about(page).click();
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByRole('button', { name: 'Stay here' }).click();
    await expect(page).toHaveURL(new RegExp('/tool/' + id + '$'));
    if (id === 'text-to-pdf') {
      await expect(page.getByRole('radio', { name: 'Landscape' })).toHaveAttribute('aria-checked', 'true');
    } else {
      await expect(page.getByRole('button', { name: /Remove sample\./ })).toBeVisible();
    }
    await about(page).click();
    await dialog(page).getByRole('button', { name: 'Leave tool' }).click();
    await expect(page).toHaveURL(/\/about$/);
    await expect(page.locator('.ab')).toBeVisible();
    await page.goBack();
    await expect(dialog(page)).toBeHidden();
    if (id === 'text-to-pdf') {
      await expect(page.getByRole('radio', { name: 'Landscape' })).toHaveAttribute('aria-checked', 'false');
    } else {
      await expect(page.locator('input[type="file"]')).toBeAttached();
      await expect(page.getByRole('button', { name: /Remove sample\./ })).toHaveCount(0);
    }
  }
});

test('download starts without marking a result as a confirmed save', async ({ page }) => {
  await page.goto('/tool/text-to-pdf');
  await text(page).fill('Download and leave audit');
  await page.locator('button.cta').first().click();
  await expect(result(page)).toBeVisible();
  const download = page.waitForEvent('download');
  await result(page).getByRole('button', { name: 'Save PDF' }).click();
  await download;
  await about(page).click();
  await expect(dialog(page).getByText(/Your generated result has not been saved/)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Stay here' }).click();
  await expect(result(page)).toBeVisible();
  await result(page).getByRole('button', { name: 'Choose another PDF' }).click();
  await about(page).click();
  await expect(page).toHaveURL(/\/about$/);
});

test('Back asks before cancelling and an abandoned native encoding cannot publish', async ({ page }) => {
  await holdEncoder(page);
  await page.goto('/about');
  await page.locator('header.wh nav.wnav a[href="/"]').click();
  await page.locator('a[href="/tool/pdf-to-images"]').first().click();
  await stagePdf(page);
  await page.getByRole('button', { name: /^Convert / }).click();
  await expect(page.locator('html')).toHaveAttribute('data-encode-pending', 'yes');
  await page.evaluate(() => history.back());
  await expect(dialog(page)).toHaveAccessibleName('Cancel processing and leave?');
  await dialog(page).getByRole('button', { name: 'Stay here' }).click();
  await expect(cancel(page)).toBeEnabled();
  await expect(page).toHaveURL(/\/tool\/pdf-to-images$/);

  await page.evaluate(() => history.back());
  await expect(dialog(page)).toHaveAccessibleName('Cancel processing and leave?');
  await dialog(page).getByRole('button', { name: 'Cancel and leave' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.evaluate(() => window.dispatchEvent(new Event('release-test-encoder')));
  await expect(cancel(page)).toBeHidden();
  await page.goForward();
  await expect(page.locator('input[type="file"]')).toBeAttached();
  await expect(result(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Remove sample.pdf' })).toHaveCount(0);
  await stagePdf(page);
  await page.getByRole('button', { name: /^Convert / }).click();
  await expect(result(page)).toBeVisible();
});

test('Open in Viewer waits for explicit departure from an unsaved result', async ({ page }) => {
  await page.goto('/tool/text-to-pdf?platform=electron');
  await text(page).fill('Keep results until departure');
  await page.locator('button.cta').first().click();
  const open = result(page).getByRole('button', { name: 'Open in Viewer' });
  await open.click();
  await dialog(page).getByRole('button', { name: 'Stay here' }).click();
  await expect(open).toBeVisible();
  await open.click();
  await dialog(page).getByRole('button', { name: 'Leave tool' }).click();
  await expect(page).toHaveURL(/\/viewer\?platform=electron$/);
  await expect(dialog(page)).toBeHidden();
});


test('Android Back opens and dismisses the dialog without cancelling the job', async ({ page }) => {
  await holdEncoder(page);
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
  await page.goto('/#/');
  await page.locator('.sb a[href$="/tool/pdf-to-images"]').first().click();
  await expect(page.locator('.dz').filter({ hasText: 'PDF to images' })).toBeVisible();
  await stagePdf(page);
  await page.getByRole('button', { name: /^Convert / }).click();
  await expect(page.locator('html')).toHaveAttribute('data-encode-pending', 'yes');

  const back = () => page.evaluate(() => window.dispatchEvent(new Event('test-native-back')));
  await back();
  await expect(dialog(page)).toHaveAccessibleName('Cancel processing and leave?');
  await back();
  await expect(dialog(page)).toBeHidden();
  await expect(cancel(page)).toBeEnabled();
  await expect(page).toHaveURL(/#\/tool\/pdf-to-images$/);
  await page.evaluate(() => window.dispatchEvent(new Event('release-test-encoder')));
  await expect(result(page)).toBeVisible();
});

for (const platform of ['web', 'electron', 'android']) {
  for (const height of [450, 844]) {
    test(`keyboard submission reveals the completed result on ${platform} at 390×${height}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto(`/tool/text-to-pdf?platform=${platform}`);
      await text(page).fill('A draft that should become a visible result.');
      await page.getByRole('button', { name: /Create PDF/i }).press('Enter');

      const completed = result(page);
      await expect(completed).toBeFocused();
      await expect(completed.getByRole('button', { name: /^Save/ })).toBeInViewport();
      const bounds = await completed.evaluate((el) => ({
        top: el.getBoundingClientRect().top,
        headerBottom: document.querySelector('.wh, .hdr')?.getBoundingClientRect().bottom ?? 0,
      }));
      expect(bounds.top).toBeGreaterThanOrEqual(bounds.headerBottom);
      await page.keyboard.press('Tab');
      await expect(completed.getByRole('textbox')).toBeFocused();
    });
  }
}

test('processing owns keyboard focus until cancellation returns it to the submit button', async ({ page }) => {
  await holdEncoder(page);
  await page.goto('/tool/pdf-to-images');
  await stagePdf(page);
  const run = page.getByRole('button', { name: /^Convert / });
  await run.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-encode-pending', 'yes');
  await expect(cancel(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(cancel(page)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(cancel(page)).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Search tools' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.dispatchEvent(new Event('release-test-encoder')));
  await expect(cancel(page)).toBeHidden();
  await expect(result(page)).toHaveCount(0);
  await expect(run).toBeFocused();
});

test('failed conversion restores focus and lets the user dismiss the error', async ({ page }) => {
  await page.goto('/tool/pdf-to-images');
  await stagePdf(page);
  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toBlob = () => { throw new Error('Test encoding failure'); };
  });
  const run = page.getByRole('button', { name: /^Convert / });
  await run.press('Enter');
  await expect(page.getByText('Operation failed', { exact: true })).toBeVisible();
  const retry = page.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeFocused();
  await retry.click();
  await expect(page.getByText('Operation failed', { exact: true })).toBeHidden();
  await expect(run).toBeFocused();
});

test('confirmed removal hands focus to processing and back to its durable submit button', async ({ page }) => {
  await page.goto('/tool/remove-pages');
  const pdf = await PDFDocument.create();
  pdf.addPage();
  pdf.addPage();
  await page.locator('.dz input').setInputFiles({
    name: 'two.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()),
  });
  await page.getByPlaceholder('e.g. 1-3, 5').fill('1');
  const run = page.getByRole('button', { name: 'Remove pages from file' });
  const confirm = page.getByRole('button', { name: 'Confirm removal' });
  for (const action of ['keyboard', 'pointer', 'failure'] as const) {
    await run.press('Enter');
    await page.evaluate(fail => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (message) {
        Worker.prototype.postMessage = post;
        if (message.operation !== 'remove-pages') throw new Error('Unexpected worker job');
        document.documentElement.dataset.removal = 'pending';
        // Keep the actual job pending so cancellation still has to abort its worker.
        if (!fail) return;
        window.addEventListener('fail-removal', () => {
          this.dispatchEvent(new MessageEvent('message', {
            data: { id: message.id, ok: false, error: 'Test removal failure' },
          }));
        }, { once: true });
      };
    }, action === 'failure');
    await confirm.press('Enter');
    await expect(page.locator('html')).toHaveAttribute('data-removal', 'pending');
    await page.evaluate(() => delete document.documentElement.dataset.removal);
    await expect(cancel(page)).toBeFocused();
    for (const key of ['Tab', 'Shift+Tab', 'Control+k']) {
      await page.keyboard.press(key);
      await expect(cancel(page)).toBeFocused();
    }
    if (action === 'keyboard') await page.keyboard.press('Enter');
    if (action === 'pointer') await cancel(page).click();
    if (action === 'failure') {
      await page.evaluate(() => window.dispatchEvent(new Event('fail-removal')));
      const retry = page.getByRole('button', { name: 'Try again' });
      await expect(retry).toBeFocused();
      await retry.click();
    }
    await expect(cancel(page)).toBeHidden();
    await expect(run).toBeFocused();
    await expect(result(page)).toHaveCount(0);
  }
  await run.click();
  await confirm.click();
  await expect(result(page)).toBeFocused();
});
