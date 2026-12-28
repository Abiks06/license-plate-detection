import { expect, test } from '@playwright/test';

const photo = (n: number) => `public/samples/gate-${n}.webp`;

test.beforeEach(async ({ page }) => {
  // A quiet gate: the demo is tested on its own.
  await page.addInitScript(() => localStorage.setItem('gatebook.used', '1'));
});

test('reads photos and writes them in the log, without sending anything anywhere', async ({ page, baseURL }) => {
  const elsewhere: string[] = [];
  const sent: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith(baseURL!) && !/^(blob|data):/.test(r.url())) elsewhere.push(r.url());
    if (r.method() !== 'GET') sent.push(r.url());
  });
  await page.goto('/');
  await page.locator('input[accept="image/*"]').first().setInputFiles([photo(1), photo(3)]);
  await expect(page.getByRole('heading', { name: 'One plate' })).toBeVisible();
  await expect(page.locator('.found .plate')).toContainText(/GC\s*5572-22/);
  await page.getByRole('button', { name: 'Write all 2 in the log' }).click();
  await page.getByRole('button', { name: 'See the log' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await expect(page.getByRole('table')).toContainText(/GC\s*6133-21/);
  expect(elsewhere).toEqual([]);
  expect(sent).toEqual([]);
});

test('the demo reads cars as they arrive, and leaves nothing behind', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Demo', exact: true }).click();
  await expect(page.locator('.ticker li').first()).toBeVisible();
  await expect(page.locator('.sign .plate')).toBeVisible();
  await page.getByRole('button', { name: 'Stop demo' }).click();
  await page.getByRole('link', { name: 'Log', exact: true }).click();
  await expect(page.getByText('Nothing written yet.')).toBeVisible();
});

test('flags listed vehicles, corrects a plate, and undoes a deletion', async ({ page }) => {
  await page.goto('/#lists');
  const blocked = page.locator('[data-list=blocked]');
  await blocked.getByLabel('Plate').fill('gx123420');
  await blocked.getByLabel('Note').fill('Unpaid parking');
  await blocked.getByRole('button', { name: 'Add' }).click();
  await page.goto('/#log');
  await page.getByLabel('Plate to write by hand').fill('GX 1234-21');
  await page.keyboard.press('Enter');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: /^Correct/ }).click();
  await page.locator('td .plate-input').fill('GX 1234-20');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('table')).toContainText('Unpaid parking');
  await page.getByRole('button', { name: /^Delete GX/ }).click();
  await expect(page.getByText('Nothing written yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
});

test('hides plates in a photo', async ({ page }) => {
  await page.goto('/#redact');
  await page.locator('input[accept="image/*"]').last().setInputFiles(photo(1));
  await expect(page.getByText('One plate covered.')).toBeVisible();
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save photo' }).click();
  expect((await saved).suggestedFilename()).toBe('gate-1-plates-hidden.jpg');
});

test('opens and reads with no connection after the first visit', async ({ page, context }) => {
  await page.goto('/');
  await page.waitForFunction(async () => (await navigator.serviceWorker.ready).active?.state === 'activated');
  await context.setOffline(true);
  await page.reload();
  await page.locator('input[accept="image/*"]').first().setInputFiles(photo(1));
  await expect(page.locator('.found .plate')).toContainText(/GC\s*5572-22/);
});

test('reads a video, writing each car once', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[accept="video/*"]').setInputFiles('e2e/two-cars.webm');
  await expect(page.locator('.ticker li')).toHaveCount(2, { timeout: 50_000 });
  await expect(page.locator('.ticker')).toContainText(/GC\s*5572-22/);
  await expect(page.locator('.ticker')).toContainText(/GW\s*4166-23/);
});
