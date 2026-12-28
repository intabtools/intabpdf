import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

test('light splash preserves the logo and keeps its soft shadow inside the Android mask', async ({ page }) => {
  const png = (path: string) => readFileSync('android/app/src/main/res/' + path).toString('base64');
  const result = await page.evaluate(async (images) => {
    const [original, light] = await Promise.all(images.map(async (data) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + data;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, image.width, image.height);
    }));
    const { data, width, height } = light;
    let radius = 0;
    let changed = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (original.data[i + 3] === 255) {
        for (let c = 0; c < 4; c++) if (original.data[i + c] !== data[i + c]) changed++;
      }
      if (data[i + 3]) {
        radius = Math.max(radius, Math.hypot(i / 4 % width - width / 2, Math.floor(i / 4 / width) - height / 2));
      }
    }
    const alpha = (y: number) => data[4 * (width * y + width / 2) + 3];
    return { width, height, changed, radius, near: alpha(317), far: alpha(320) };
  }, [png('mipmap-xxxhdpi/ic_launcher_foreground.png'), png('drawable-xxxhdpi/splash_logo.png')]);

  expect(result).toMatchObject({ width: 432, height: 432, changed: 0 });
  // Without an icon background the safe diameter is 192 dp on a 288 dp canvas.
  expect(result.radius).toBeLessThan(result.width / 3);
  expect(result.near).toBeLessThanOrEqual(41);
  expect(result.near).toBeGreaterThan(result.far);
  expect(result.far).toBeGreaterThan(0);
});
