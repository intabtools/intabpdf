import type { Page } from '@playwright/test';

export async function addShape(page: Page, name: string, touch = false) {
  const trigger = page.getByRole('button', { name: 'Shapes', exact: true });
  const option = page.getByRole('menuitemradio', { name, exact: true });
  if (touch) {
    await trigger.tap();
    await option.tap();
  } else {
    await trigger.click();
    await option.click();
  }
}
