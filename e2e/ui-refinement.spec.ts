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

test('advanced formatting starts open and retains native field selections across keyboard toggles', async ({ page }) => {
  await page.goto('/tool/text-to-pdf');
  const trigger = page.locator('summary', { hasText: 'Advanced text formatting' });
  const size = page.getByLabel('Size (pt)');
  await expect(size).toBeVisible();
  await expect(size).toHaveValue('11');
  await size.selectOption('16');
  await trigger.press('Enter');
  await expect(size).toBeHidden();
  await expect(page.locator('textarea').first()).toBeVisible();
  await trigger.press('Space');
  await expect(size).toBeVisible();
  await expect(size).toHaveValue('16');
});
