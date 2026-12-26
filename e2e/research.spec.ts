import { expect, test, type Locator, type Page } from '@playwright/test';
import { gotoGame } from './helpers';

test('research and queue a node', async ({ page }) => {
  await gotoGame(page, { scene: 'demo', timescale: '600' });
  await expect.poll(() => page.evaluate(() => window.__pmo.ui() !== null)).toBe(true);
  // A lab, and beds for the scientists that it brings.
  await page.evaluate(() => {
    const sectionId = window.__pmo.ui()!.sections[0]!.id;
    return window.__pmo.send({
      t: 'placeOrder',
      goodId: 'prefabStructures',
      side: 'buy',
      kind: 'market',
      qtyKg: 60_000,
      sectionId,
    });
  });
  await expect
    .poll(() => page.evaluate(() => window.__pmo.ui()!.sections[0]!.stockKg.prefabStructures ?? 0))
    .toBeGreaterThan(60_000);
  const built = await page.evaluate(async () => {
    const w = window.__pmo.world()!;
    const used = new Set(w.buildings.map((b) => b.plotId));
    const home = window.__pmo.ui()!.sections[0]!.id;
    const [lab, quarters] = w.plots.filter(
      (p) => p.sectionId === home && p.kind === 'build' && !used.has(p.id),
    );
    return [
      await window.__pmo.send({ t: 'build', plotId: lab!.id, type: 'researchLab' }),
      await window.__pmo.send({ t: 'build', plotId: quarters!.id, type: 'crewQuarters' }),
    ];
  });
  expect(built).toEqual([{ ok: true }, { ok: true }]);
  await expect
    .poll(() => page.evaluate(() => window.__pmo.ui()!.research!.rpPerHour.plain), {
      timeout: 40_000,
    })
    .toBeGreaterThan(0);

  await page.evaluate(() => window.__pmo.freeze(true));
  await page.keyboard.press('r');
  const tab = page.getByTestId('research-tab');
  await expect(tab).toContainText('Nothing in work');

  // The six branches stand side by side, and only the chart scrolls.
  const view = page.viewportSize()!;
  const tops = new Set<number>();
  for (const branch of [
    'Extraction',
    'Processing',
    'Logistics',
    'Society',
    'Finance',
    'Exploration',
  ]) {
    const box = (await tab.getByRole('region', { name: branch }).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(view.width);
    tops.add(Math.round(box.y));
  }
  expect(tops.size).toBe(1);
  const over = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  expect(over).toBeLessThanOrEqual(0);

  await tab.getByTestId('node-X1').getByRole('button', { name: 'Research now' }).click();
  await expect(tab.getByTestId('node-X1')).toContainText('In work');
  await tab.getByTestId('node-X4').getByRole('button', { name: 'Queue' }).click();
  await expect(tab.getByTestId('node-X4')).toContainText('Queued');
  const queue = tab.getByRole('list', { name: 'Queue' });
  await expect(queue).toContainText('Ore sorting');

  await page.evaluate(() => window.__pmo.freeze(false));
  const bar = tab.getByRole('progressbar', { name: 'Progress of Hardened drill bits' }).first();
  await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow'))).toBeGreaterThan(0);

  await queue.getByRole('button', { name: 'Take Ore sorting off the queue' }).click();
  await expect(queue).toHaveText('Nothing is queued.');
});

/** The rival bench with its clock stopped, and the Research tab open. */
async function openRivalResearch(page: Page): Promise<Locator> {
  await gotoGame(page, { scene: 'rivalBench', freeze: '1', timescale: '240' });
  await expect.poll(() => page.evaluate(() => window.__pmo.ui() !== null)).toBe(true);
  await page.keyboard.press('r');
  return page.getByTestId('research-tab');
}

test('buy a licence', async ({ page }) => {
  test.slow();
  const tab = await openRivalResearch(page);
  const recipes = tab.getByTestId('node-P5');
  const robots = tab.getByTestId('node-P7');
  const royalties = tab.locator('.readings > div', { hasText: 'Royalties paid' });
  await expect(recipes).toContainText('Patented by Grey Ledger Capital until 2093-02-');
  await expect(robots).toContainText('Needs Lean recipes.');
  await expect(royalties).toContainText('LM 4,200.00');
  const cash = () => page.evaluate(() => window.__pmo.ui()!.cashCents);
  const before = await cash();

  await recipes
    .getByRole('button', { name: 'License for LM 45,000.00, then LM 4,500.00 a month' })
    .click();
  await expect(recipes).toContainText('Licensed from Grey Ledger Capital');
  await expect(royalties).toContainText('LM 8,700.00');
  expect(await cash()).toBe(before - 4_500_000);
  // The licence counts as knowledge: what stands on the node opens.
  await expect(
    robots.getByRole('button', { name: 'Research now: Robotic assembly' }),
  ).toBeVisible();
});

test('win a patent race against a rival', async ({ page }) => {
  test.slow();
  const tab = await openRivalResearch(page);
  const node = tab.getByTestId('node-S7');
  await expect(node).toContainText('Ready. 1,450 of 1,500 points, patent open');
  await node.getByRole('button', { name: 'Research now: Telemedicine' }).click();
  await expect(node).toContainText('In work');

  // The rivals work on it too; without the player one of them has it within two days. The clock
  // stops with the patent, so the news of it stays in view.
  await page.evaluate(() => window.__pmo.freeze(false));
  await page.waitForFunction(
    () => {
      const race = window.__pmo.ui()!.research!.nodes.find((n) => n.id === 'S7')!;
      if (!race.patent) return false;
      window.__pmo.freeze(true);
      return true;
    },
    undefined,
    { timeout: 60_000 },
  );
  await expect(node).toContainText('Done, your patent until 2093-02-');
  await expect(tab.locator('.readings > div', { hasText: 'Patents held' })).toContainText('2');
  await expect(page.getByTestId('news-ticker')).toContainText('You patented Telemedicine.');
});
