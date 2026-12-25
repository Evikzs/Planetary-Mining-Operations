import { expect, test } from '@playwright/test';
import { buildInDemo, gotoGame } from './helpers';

test('train a worker', async ({ page }) => {
  await gotoGame(page, { scene: 'demo', timescale: '600' });
  await expect.poll(() => page.evaluate(() => window.__pmo.ui() !== null)).toBe(true);
  // The quarters bring the crew that the centre needs.
  await buildInDemo(page, ['trainingCentre', 'crewQuarters', 'solarArray']);
  await expect
    .poll(() => page.evaluate(() => window.__pmo.ui()!.training.seats), { timeout: 30_000 })
    .toBe(6);

  await page.evaluate(() => window.__pmo.freeze(true));
  await page.keyboard.press('p');
  const people = page.getByTestId('tab-panel');
  await people.getByLabel('Skill', { exact: true }).selectOption('engineer');
  const rows = people.getByRole('list', { name: 'Workers' }).getByRole('listitem');
  await expect(rows.first()).toContainText('Engineer, level 1');
  await rows.nth(0).getByRole('checkbox').check();
  await rows.nth(1).getByRole('checkbox').check();
  await expect(people).toContainText('LM 2,000.00 in all, 1 d each with a full staff.');
  await people.getByLabel('Course').selectOption('Raise a level');
  await people.getByRole('button', { name: 'Train', exact: true }).click();
  await expect(rows.nth(0).getByRole('checkbox')).not.toBeChecked();

  await people.locator('summary', { hasText: 'Training' }).click();
  const queue = people.getByRole('list', { name: 'Training queue' }).getByRole('listitem');
  await expect(queue).toHaveCount(2);
  await expect(queue.first()).toContainText('Engineer to level 2');

  await page.evaluate(() => window.__pmo.freeze(false));
  await expect(rows.nth(0)).toContainText('Engineer, level 2', { timeout: 40_000 });
  await expect(rows.nth(1)).toContainText('Engineer, level 2');
  await expect(people).toContainText('Nobody is in training.');
});

test('locked buildings say which research opens them', async ({ page }) => {
  await gotoGame(page, { scene: 'demo', freeze: '1' });
  await expect.poll(() => page.evaluate(() => window.__pmo.ui() !== null)).toBe(true);
  await page.keyboard.press('b');
  const panel = page.getByTestId('tab-panel');
  await panel
    .getByRole('button', { name: /^Build plot/ })
    .first()
    .click();
  const option = (name: string) =>
    panel.getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) });
  await expect(option('Patent lab')).toContainText('Research Intellectual property office first.');
  await expect(option('Patent lab').getByRole('button', { name: /^Build/ })).toHaveCount(0);
  await expect(option('Research lab').getByRole('button', { name: /^Build/ })).toBeVisible();
  await option('Arcology').getByRole('button', { name: 'Open Research' }).click();
  await expect(page.getByTestId('research-tab')).toBeVisible();
});
