import { describe, expect, it } from 'vitest';
import { makeBenchState, makeRivalBenchState } from '../../bot/scenes';
import { toSaveFile } from '../../src/save/saveFile';
import { serializeState } from '../../src/save/serialize';
import { planDig } from '../../src/sim/build/digTool';
import { gridFor, toDir } from '../../src/sim/build/sections';
import { step } from '../../src/sim/engine';
import { founded, HOME } from '../helpers/game';

/** Median of 101 fine ticks, after 10 to settle. */
function medianTickMs(s: ReturnType<typeof makeBenchState>): number {
  for (let i = 0; i < 10; i++) step(s, { mode: 'fine' });
  const times: number[] = [];
  for (let i = 0; i < 101; i++) {
    const t0 = performance.now();
    step(s, { mode: 'fine' });
    times.push(performance.now() - t0);
  }
  return times.sort((a, b) => a - b)[50]!;
}

// The catch-up budget (480 game hours in < 10 s) lives in tests/sim/offline.test.ts.
describe('simulation performance', () => {
  it('the bench state (10,000 workers): median fine tick over 100 ticks < 4 ms', () => {
    expect(medianTickMs(makeBenchState(42))).toBeLessThan(4);
  }, 60_000);

  // Six companies with labs, care, a full training centre and haulers on the road.
  it('the rival bench (six companies, 10,000 workers): median fine tick over 100 ticks < 4 ms', () => {
    const s = makeRivalBenchState(1);
    expect(medianTickMs(s)).toBeLessThan(4);
    expect(s.haulers.filter((h) => h.run).length).toBeGreaterThan(s.haulers.length / 2);
    expect(s.training.filter((c) => c.centreId !== null).length).toBeGreaterThan(100);
  }, 60_000);

  it('the rival bench: the slowest tick over one game day < 100 ms', () => {
    const s = makeRivalBenchState(1);
    let slowest = 0;
    for (let i = 0; i < 1440; i++) {
      const t0 = performance.now();
      step(s, { mode: 'fine' });
      slowest = Math.max(slowest, performance.now() - t0);
    }
    expect(slowest).toBeLessThan(100);
  }, 120_000);

  // The page asks for a plan several times a second while the player draws.
  it.each([
    ['a knot over the whole section', 0.7, 1.1],
    ['a ring as long as a section allows', 0.0035, 0.0035],
  ])('the plan of %s: median < 40 ms', (_, east, north) => {
    const s = founded();
    const g = gridFor(s, HOME);
    const stroke = Array.from({ length: 2000 }, (_, i) =>
      toDir(g, [9 * Math.sin(i * east), 9 * Math.cos(i * north)]),
    );
    const times = Array.from({ length: 21 }, () => {
      const t0 = performance.now();
      planDig(s, HOME, stroke);
      return performance.now() - t0;
    });
    expect(times.sort((a, b) => a - b)[10]).toBeLessThan(40);
  });

  it('the rival-bench save is at least 50% smaller without trip and belt geometry, and encodes in < 60 ms', () => {
    const s = makeRivalBenchState(1);
    // An hour before the 06:00 shift some 590 buses are on the road.
    for (let i = 0; i < 60; i++) step(s, { mode: 'fine' });
    expect(s.trips.length).toBeGreaterThan(400);
    const lean = JSON.stringify(serializeState(s)).length;
    const full = JSON.stringify({
      ...(serializeState(s) as object),
      trips: s.trips,
      belts: s.belts,
    }).length;
    expect(lean).toBeLessThanOrEqual(full / 2);
    const times: number[] = [];
    for (let k = 0; k < 5; k++) {
      const t0 = performance.now();
      toSaveFile(s, 0);
      times.push(performance.now() - t0);
    }
    expect(Math.min(...times)).toBeLessThan(60);
  }, 60_000);
});
