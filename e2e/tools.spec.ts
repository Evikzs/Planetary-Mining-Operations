import { expect, test, type Page } from '@playwright/test';
import type { Vec3 } from '../src/shared/vec3';
import { buyGoods, gotoGame } from './helpers';

/** Opens the demo and looks down on its hub from where the whole town shows. */
async function gotoTown(page: Page): Promise<number> {
  await gotoGame(page, { scene: 'demo' });
  await expect.poll(() => page.evaluate(() => window.__pmo.ui() !== null)).toBe(true);
  return page.evaluate(() => {
    const home = window.__pmo.ui()!.sections[0]!.id;
    const hub = window.__pmo.world()!.plots.find((p) => p.sectionId === home && p.kind === 'hub')!;
    const [x, y, z] = hub.dir;
    const deg = 180 / Math.PI;
    window.__pmo.setCamera(Math.asin(y) * deg, Math.atan2(x, z) * deg, 20, 0);
    return home;
  });
}

/** Clicks a point of the ground. */
async function clickGround(page: Page, dir: Vec3, button: 'left' | 'right' = 'left') {
  const at = await page.evaluate((d) => window.__pmo.project(d), dir);
  await page.mouse.click(at!.x, at!.y, { button });
}

/** Those of some points of the ground that a click reaches: on the screen, and under no panel. */
const inSight = (page: Page, dirs: Vec3[]) =>
  page.evaluate(
    (all) =>
      all.filter((dir) => {
        const at = window.__pmo.project(dir);
        return at && document.elementFromPoint(at.x, at.y) instanceof HTMLCanvasElement;
      }),
    dirs,
  );

const roads = (page: Page) => page.evaluate(() => window.__pmo.world()!.roads);
const middle = ({ points }: { points: Vec3[] }) => points[Math.floor(points.length / 2)]!;

/** The section's free build plots that are in sight. */
async function freePlots(page: Page): Promise<Vec3[]> {
  const dirs = await page.evaluate(() => {
    const w = window.__pmo.world()!;
    const used = new Set(w.buildings.map((b) => b.plotId));
    const home = window.__pmo.ui()!.sections[0]!.id;
    return w.plots
      .filter((p) => p.sectionId === home && p.kind === 'build' && !used.has(p.id))
      .map((p) => p.dir);
  });
  return inSight(page, dirs);
}

test('edit a road', async ({ page }) => {
  const home = await gotoTown(page);
  await page.evaluate((id) => window.__pmo.select({ kind: 'section', id }), home);
  const details = page.getByTestId('context-panel');
  await details.getByRole('button', { name: 'Edit roads' }).click();
  const bar = page.getByRole('region', { name: 'Edit roads' });
  await expect(bar).toContainText('Click where a road starts.');
  await expect(details).toBeHidden();

  // From the middle of a road to a free plot.
  const before = await roads(page);
  const [end] = await freePlots(page);
  const [start] = await inSight(page, before.map(middle));
  await clickGround(page, start!);
  await expect(bar).toContainText('Remove this stretch, or click where a new road ends.');
  await clickGround(page, end!);
  await expect(bar).toContainText(/\d+ m of new road for LM [\d,.]+/);
  const cash = await page.evaluate(() => window.__pmo.ui()!.cashCents);
  await bar.getByRole('button', { name: 'Build' }).click();
  await expect(bar).toContainText('Click where a road starts.');
  await expect.poll(async () => (await roads(page)).length).toBeGreaterThan(before.length);
  expect(await page.evaluate(() => window.__pmo.ui()!.cashCents)).toBeLessThan(cash);

  // The new road serves no building: it can go again.
  const after = await roads(page);
  await clickGround(page, middle(after.at(-1)!));
  await bar.getByRole('button', { name: 'Remove' }).click();
  await expect.poll(async () => (await roads(page)).length).toBe(after.length - 1);

  // The way to a building stays.
  await clickGround(page, start!);
  await bar.getByRole('button', { name: 'Remove' }).click();
  await expect(bar).toContainText('A building would lose its way to the hub.');

  // A right-click takes back the click, a second one leaves the tool.
  await clickGround(page, end!, 'right');
  await expect(bar).toContainText('Click where a road starts.');
  await clickGround(page, end!, 'right');
  await expect(bar).toBeHidden();
  await expect(details).toBeVisible();

  // Esc leaves it too, and keeps the selection; a tab takes the tool's place.
  await details.getByRole('button', { name: 'Edit roads' }).click();
  await expect(bar).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();
  await details.getByRole('button', { name: 'Edit roads' }).click();
  await page.keyboard.press('p');
  await expect(bar).toBeHidden();
  await expect(page.getByTestId('tab-panel')).toBeVisible();
});

test('re-route a belt and add a direct belt', async ({ page }) => {
  await gotoTown(page);
  await buyGoods(page, 'steel', 6_000);
  const mine = await page.evaluate(() => {
    const b = window.__pmo.ui()!.buildings.find((x) => x.type === 'mine' && x.beltTargets.length)!;
    window.__pmo.select({ kind: 'building', id: b.id });
    return b.id;
  });
  const line = () =>
    page.evaluate((id) => window.__pmo.world()!.belts.find((b) => b.buildingId === id)!, mine);
  const { length } = await line();
  await page.keyboard.press('b');
  const tab = page.getByTestId('tab-panel');
  const belts = tab.getByRole('list', { name: 'Belts', exact: true });
  await expect(belts).toContainText('To the depotRuns straight.');
  await belts.getByRole('button', { name: 'Re-route belt to the depot' }).click();

  const bar = page.getByRole('region', { name: 'Re-route belt' });
  await expect(bar).toContainText('Click up to 4 points');
  await expect(tab).toBeHidden();
  const [first, second] = await freePlots(page);
  await clickGround(page, first!);
  await clickGround(page, second!);
  await expect(bar).toContainText('The belt passes 2 points.');
  await clickGround(page, second!, 'right');
  await expect(bar).toContainText('The belt passes 1 point.');
  await bar.getByRole('button', { name: 'Re-route' }).click();
  await expect(bar).toBeHidden();
  await expect(belts).toContainText('To the depotPasses 1 point.');
  expect((await line()).length).toBeGreaterThan(length);

  await tab.getByText('Belt to…').click();
  await tab.getByRole('button', { name: /^Build belt to Smelter, Build plot \d+$/ }).click();
  await expect(belts).toContainText(/To Smelter, Build plot \d+Carries Ilmenite\. Runs straight\./);
  await belts.getByRole('button', { name: 'Remove' }).click();
  await belts
    .getByRole('group', { name: 'Remove' })
    .getByRole('button', { name: 'Remove' })
    .click();
  await expect(belts.getByRole('listitem')).toHaveCount(1);
});
