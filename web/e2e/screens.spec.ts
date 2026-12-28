import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

// Every screen, on a desktop and a phone, by day and by night: accessible and not wider than the window.
for (const colorScheme of ['light', 'dark'] as const) {
  test(`screens are accessible in ${colorScheme} mode`, async ({ page }) => {
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    await page.emulateMedia({ colorScheme });
    await page.addInitScript(() => localStorage.setItem('gatebook.used', '1'));
    await page.goto('/#lists');
    await page.locator('[data-list=blocked]').getByLabel('Plate').fill('GX 1234-20');
    await page.locator('[data-list=blocked]').getByRole('button', { name: 'Add' }).click();
    await page.goto('/#log');
    await page.getByLabel('Plate to write by hand').fill('GX 1234-20');
    await page.keyboard.press('Enter');
    await expect(page.locator('tbody tr')).toHaveCount(1);
    for (const name of ['gate', 'log', 'lists', 'redact', 'about']) {
      await page.goto(`/#${name}`);
      await expect(page.locator('main h1:visible, main h1.sr').first()).toBeAttached();
      // Measure colours at rest, not halfway through the menu's fade.
      await page.evaluate(() => Promise.allSettled(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished)));
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
      expect(violations.map((v) => `${name}: ${v.id} ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} fits`).toBeLessThanOrEqual(0);
    }
    expect(problems).toEqual([]);
  });
}
