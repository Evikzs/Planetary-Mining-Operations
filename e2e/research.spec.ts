import { expect, test } from '@playwright/test';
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
