import { expect, type Page } from '@playwright/test';
import type { BuildingTypeId } from '../src/data/buildings';
import type { GoodId } from '../src/data/goods';
import { formatMoney } from '../src/ui/format';

/**
 * Opens the game with e2e debug flags; defaults speed time up 60x on seed 42. Waits for the test
 * API, which arrives once the page holds the game's tab lock, a moment after load, and for the
 * renderer, without which `setCamera` does nothing; `api: false` skips that for pages that never
 * start the game.
 */
export async function gotoGame(
  page: Page,
  params: Record<string, string> = {},
  opts: { api?: boolean } = {},
): Promise<void> {
  const query = new URLSearchParams({ timescale: '60', seed: '42', ...params });
  await page.goto(`/?${query.toString()}`);
  if (opts.api ?? params.nowebgl !== '1') {
    await page.waitForFunction(() => window.__pmo !== undefined && window.__pmo.camera() !== null);
  }
}

/** Founds Selene Rock Co with the veteran through the test API, once the worker is ready. */
export async function foundCompany(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.__pmo.ui() !== null)).toBe(true);
  await page.evaluate(() =>
    window.__pmo.send({ t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' }),
  );
  await expect(page.getByTestId('top-bar')).toContainText('Selene Rock Co');
}

/** Opens a tab from the rail. */
export async function openTab(page: Page, label: string): Promise<void> {
  await page.getByTestId('tab-rail').getByRole('button', { name: label }).click();
}

/** The unowned section nearest the player's charter, with no lot open on it. */
export function nearestFreeSection(page: Page): Promise<number> {
  return page.evaluate(() => {
    const w = window.__pmo.world()!;
    const home = w.sections.find((s) => s.owner === 0)!.center;
    const dist = (c: readonly number[]) => Math.hypot(...c.map((v, i) => v - home[i]!));
    const free = w.sections.filter((s) => s.owner === null && !s.onAuction);
    return free.sort((a, b) => dist(a.center) - dist(b.center))[0]!.id;
  });
}

/**
 * Opens a lot on the free section nearest the charter and sets a proxy, in the context panel.
 * Game time stands still meanwhile: at e2e speeds a lot can close before a slow runner has typed.
 */
export async function bidOnNeighbour(page: Page, ceilingLm: number): Promise<number> {
  await page.evaluate(() => window.__pmo.freeze(true));
  const id = await nearestFreeSection(page);
  await page.evaluate((section) => window.__pmo.select({ kind: 'section', id: section }), id);
  const context = page.getByTestId('context-panel');
  await context.getByRole('button', { name: 'Open an auction — LM 2,000.00' }).click();
  const lot = context.getByRole('region', { name: `Auction for section ${id}` });
  await lot.getByLabel('Bid for me up to (LM)').fill(String(ceilingLm));
  await lot.getByRole('button', { name: 'Set' }).click();
  await expect(lot).toContainText(formatMoney(ceilingLm * 100));
  await page.evaluate(() => window.__pmo.freeze(false));
  return id;
}

/** Buys goods at market and waits until they stand in the first section's depot. */
export async function buyGoods(page: Page, goodId: GoodId, qtyKg: number): Promise<void> {
  const stock = () => page.evaluate((g) => window.__pmo.ui()!.sections[0]!.stockKg[g] ?? 0, goodId);
  const before = await stock();
  const result = await page.evaluate(
    (order) => {
      const sectionId = window.__pmo.ui()!.sections[0]!.id;
      return window.__pmo.send({
        t: 'placeOrder',
        side: 'buy',
        kind: 'market',
        sectionId,
        ...order,
      });
    },
    { goodId, qtyKg },
  );
  expect(result).toEqual({ ok: true });
  await expect.poll(stock).toBeGreaterThan(before + qtyKg / 2);
}

/** Builds on free plots of the demo's section, with prefab parts from the market. */
export async function buildInDemo(page: Page, types: BuildingTypeId[]): Promise<void> {
  await buyGoods(page, 'prefabStructures', 60_000);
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
