import { expect, test } from '@playwright/test';
import { foundCompany, gotoGame } from './helpers';

// At 1x, two real hours away are 120 game hours: past the 10 hours that bring up the away page.
test('two hours away brings up the away page until Back to work', async ({ page }) => {
  await gotoGame(page, { timescale: '1' });
  await foundCompany(page);
  await page.evaluate(() => window.__pmo.advanceRealMs(7_200_000));
  const away = page.getByRole('dialog', { name: 'While you were away' });
  await expect(away).toBeVisible({ timeout: 15_000 });
  await expect(away.getByRole('heading', { level: 2 })).toHaveText(/\s— cash (up|down|holds)/);
  await expect(away).toContainText('2 h');
  for (const label of ['Net income', 'Auctions won', 'Auctions lost', 'Credit rating']) {
    await expect(away).toContainText(label);
  }
  await away.getByRole('button', { name: 'Back to work' }).click();
  await expect(away).toBeHidden();
});

test('the away page reports what the labs, the training centre and the haulers did', async ({
  page,
}) => {
  test.slow();
  await gotoGame(page, { scene: 'rivalBench', timescale: '1' });
  await expect.poll(() => page.evaluate(() => window.__pmo.ui() !== null)).toBe(true);
  await page.evaluate(() => window.__pmo.advanceRealMs(28_800_000));
  const away = page.getByRole('dialog', { name: 'While you were away' });
  await expect(away).toBeVisible({ timeout: 60_000 });
  const fact = (label: string) =>
    away.locator('.away-stats > div', { hasText: label }).locator('dd');
  await expect(fact('Research done')).toContainText('Thermal ice coring');
  await expect(fact('Courses done')).toHaveText('24');
  await expect(fact('Hauled')).toHaveText(/^[\d,.]+ t$/);
  await expect(away).not.toContainText('Licences lost');
  // A long report opens at its headline, with the button ready for Enter below the fold.
  await expect(away.getByRole('heading', { level: 2 })).toBeInViewport();
  await expect(away.getByRole('button', { name: 'Back to work' })).toBeFocused();
});
