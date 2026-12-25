import { expect, test, type Page } from '@playwright/test';
import type { BuildingTypeId } from '../src/data/buildings';
import { gotoGame } from './helpers';

/** Builds on free plots of the demo's section, with prefab parts from the market. */
async function build(page: Page, types: BuildingTypeId[]): Promise<void> {
  await page.evaluate(() =>
    window.__pmo.send({
      t: 'placeOrder',
      goodId: 'prefabStructures',
      side: 'buy',
      kind: 'market',
      qtyKg: 60_000,
      sectionId: window.__pmo.ui()!.sections[0]!.id,
    }),
  );
  await expect
    .poll(() => page.evaluate(() => window.__pmo.ui()!.sections[0]!.stockKg.prefabStructures ?? 0))
    .toBeGreaterThan(60_000);
  const results = await page.evaluate((wanted) => {
    const w = window.__pmo.world()!;
    const used = new Set(w.buildings.map((b) => b.plotId));
    const home = window.__pmo.ui()!.sections[0]!.id;
    const free = w.plots.filter(
      (p) => p.sectionId === home && p.kind === 'build' && !used.has(p.id),
    );
    return Promise.all(
      wanted.map((type, i) => window.__pmo.send({ t: 'build', plotId: free[i]!.id, type })),
    );
  }, types);
  expect(results).toEqual(types.map(() => ({ ok: true })));
}

test('train a worker', async ({ page }) => {
  await gotoGame(page, { scene: 'demo', timescale: '600' });
  await expect.poll(() => page.evaluate(() => window.__pmo.ui() !== null)).toBe(true);
  // The quarters bring the crew that the centre needs.
  await build(page, ['trainingCentre', 'crewQuarters', 'solarArray']);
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
