import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const clip = fileURLToPath(new URL('two-cars.mjpeg', import.meta.url));

// Chrome plays a clip of two cars as if it were a camera.
test.use({
  permissions: ['camera'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${clip}`] },
});

test('reads a live camera and stops when asked', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect(page.locator('.ticker')).toContainText(/GC\s*5572-22/, { timeout: 50_000 });
  await page.getByRole('button', { name: 'Stop camera' }).click();
  await expect(page.locator('video')).toHaveCount(0);
});
