import { expect, test } from '@playwright/test';
import { bidOnNeighbour, buildInDemo, buyGoods, gotoGame } from './helpers';

test('build a haul road and run a route', async ({ page }) => {
  await gotoGame(page, { scene: 'demo', timescale: '600' });
  await expect.poll(() => page.evaluate(() => window.__pmo.ui() !== null)).toBe(true);
  // Wages run on while a slow machine clicks.
  const loan = await page.evaluate(() =>
    window.__pmo.send({ t: 'takeLoan', amountCents: 10_000_000, months: 12 }),
  );
  expect(loan).toEqual({ ok: true });
  await buyGoods(page, 'sinteredConcrete', 60_000);
  const home = await page.evaluate(() => window.__pmo.ui()!.sections[0]!.id);
  const next = await bidOnNeighbour(page, 60_000);
  await expect
    .poll(() => page.evaluate(() => window.__pmo.ui()!.sections.length), { timeout: 20_000 })
    .toBe(2);

  await page.evaluate((id) => window.__pmo.select({ kind: 'section', id }), home);
  await page.keyboard.press('b');
  const tab = page.getByTestId('tab-panel');
  await tab.getByRole('button', { name: `Build haul road to section ${next}` }).click();
  await expect(tab.getByRole('list', { name: 'Haul roads', exact: true })).toContainText(
    new RegExp(`Haul road to section ${next}(Ready in|Open)`),
  );

  await tab.getByRole('button', { name: 'Open the rover garage' }).click();
  await tab.getByRole('button', { name: 'Buy Hauler rover' }).click();
  await expect(tab.getByRole('list', { name: 'Haulers', exact: true })).toContainText(
    `Stands at section ${home} without a route.`,
  );
  // A pilot needs a free bed, and the demo's are all taken. With a rover in the garage the first
  // newcomer drives it; quarters that stand before that can fill up with other skills.
  await buildInDemo(page, ['crewQuarters']);

  await tab.getByRole('button', { name: 'New route' }).click();
  const form = tab.getByRole('form', { name: 'New route' });
  await form.getByLabel('Good').selectOption('Ilmenite');
  await form.getByRole('button', { name: 'Save route' }).click();
  const route = tab.getByRole('list', { name: 'Haul routes' }).getByRole('listitem');
  await expect(route).toContainText(`Ilmenite, section ${home} to section ${next}`);
  await expect(route).toContainText('No hauler serves it.');
  await route.getByRole('button', { name: 'Add a rover' }).click();
  await expect(route).toContainText(/Moved [\d.]+ t\./, { timeout: 30_000 });
  await page.keyboard.press('b');

  // Stop the clock while the rover is well on its way, and look down on the whole road.
  await expect(async () => {
    await page.evaluate(() => window.__pmo.freeze(false));
    await page.waitForTimeout(100);
    await page.evaluate(() => window.__pmo.freeze(true));
    const left = await page.evaluate(
      () => window.__pmo.ui()!.haulage.haulers[0]!.run?.minutesLeft ?? 0,
    );
    expect(left).toBeGreaterThan(40);
    expect(left).toBeLessThan(120);
  }).toPass();
  await page.evaluate(() => {
    const { points } = window.__pmo.world()!.haulRoads[0]!;
    const [x, y, z] = points[Math.floor(points.length / 2)]!;
    const deg = 180 / Math.PI;
    window.__pmo.setCamera(Math.asin(y) * deg, Math.atan2(x, z) * deg, 45, 0);
  });
  await expect.poll(() => page.evaluate(() => window.__pmo.renderStats()?.haulers)).toBe(1);
  const at = await page.evaluate(() => {
    const [rover] = window.__pmo.ui()!.haulage.haulers;
    return window.__pmo.locate({ kind: 'hauler', id: rover!.id })!;
  });
  await page.mouse.click(at.x, at.y);
  const details = page.getByTestId('context-panel');
  await expect(details.getByRole('heading', { name: 'Hauler rover' })).toBeVisible();
  await expect(details).toContainText('OwnerYou');
  await expect(details).toContainText('Arrives in');
});
