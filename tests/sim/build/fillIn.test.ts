import { describe, expect, it } from 'vitest';
import { fromSaveFile, toSaveFile } from '../../../src/save/saveFile';
import { smoothStroke, strokeLength } from '../../../src/shared/dig';
import type { Vec3 } from '../../../src/shared/vec3';
import type { Dig } from '../../../src/sim/build/digs';
import { fillCost, planDig } from '../../../src/sim/build/digTool';
import { CITY_PLOTS, plotOf } from '../../../src/sim/build/plots';
import { addBuilding, gridFor, ownSection, sectionState } from '../../../src/sim/build/sections';
import type { CommandError } from '../../../src/sim/commands';
import { companyOf, PLAYER } from '../../../src/sim/companies';
import { applyCommand, createGame } from '../../../src/sim/engine';
import { cashOut, receiveGoods, releaseGoods } from '../../../src/sim/finance/books';
import { hashState } from '../../../src/sim/hash';
import { checkInvariants } from '../../../src/sim/invariants';
import { add, take } from '../../../src/sim/inventory';
import { returnSection, takeOverSection } from '../../../src/sim/rivals/solvency';
import { newId, type GameState } from '../../../src/sim/state';
import { connectToNetwork } from '../../../src/sim/world/roads';
import { addTestCompany } from '../../helpers/companies';
import { ground, putDig, putRing, ringAt, ringSpots, round } from '../../helpers/digs';
import { founded, freeNeighbour, HOME, place, run, staff, takeSection } from '../../helpers/game';
import { cash, setCash } from '../../helpers/rivals';

const ok = { ok: true };
const refused = (error: CommandError) => ({ ok: false, error });
const order = (s: GameState, points: Vec3[], sectionId = HOME, actor = PLAYER) =>
  applyCommand(s, { t: 'dig', sectionId, points }, actor);
const fill = (s: GameState, d: Pick<Dig, 'id'>, actor = PLAYER) =>
  applyCommand(s, { t: 'fillIn', digId: d.id }, actor);
const books = (s: GameState, co = PLAYER) => companyOf(s, co)!.books;
const depot = (s: GameState, id = HOME) => sectionState(s, id)!.depot;
/** Goods for a company's section, at no cost. */
function give(s: GameState, kg: number, sectionId = HOME, co = PLAYER): void {
  add(depot(s, sectionId), 'regolith', kg);
  receiveGoods(s, co, 'regolith', kg, 0);
}
/** A trench of 2 units that a crew dug, at LM 40 a tonne of regolith. */
function dug(): { s: GameState; trench: Dig } {
  const s = founded();
  s.market.regolith.lastCents = 4_000;
  const [x, y] = ringSpots(s)[0]!;
  const line = ground(s, [
    [x - 1, y],
    [x + 1, y],
  ]);
  expect(order(s, line)).toEqual(ok);
  run(s, 20);
  return { s, trench: s.digs[0]! };
}

describe('filling in', () => {
  it('takes LM 200 and 10 t of regolith a unit, and writes the land off', () => {
    const { s, trench } = dug();
    expect(fillCost(trench)).toEqual({ cents: 40_000, materials: { regolith: 20 } });
    const before = {
      cash: cash(s, PLAYER),
      kg: depot(s).regolith!,
      off: books(s).period.expense.writeOffs,
    };
    expect(sectionState(s, HOME)!.landCents).toBe(50_000);
    expect(fill(s, trench)).toEqual(ok);
    expect(s.digs).toEqual([]);
    expect(before.cash - cash(s, PLAYER)).toBe(40_000);
    expect(before.kg - (depot(s).regolith ?? 0)).toBe(20_000);
    expect(sectionState(s, HOME)!.landCents).toBe(0);
    expect(books(s).landCents).toBe(0);
    // The land, the cash, and the regolith at what it cost.
    expect(books(s).period.expense.writeOffs - before.off).toBe(50_000 + 40_000 + 80_000);
    expect(checkInvariants(s)).toEqual([]);
  });

  const cases: [string, CommandError, (s: GameState) => { id: number }][] = [
    ['a trench that is gone', 'UNKNOWN_ID', () => ({ id: 999_999 })],
    [
      'a trench next door',
      'NOT_OWNED',
      (s) => putRing(s, HOME, { sectionId: freeNeighbour(s, HOME) }),
    ],
    ['a trench that the crew still digs', 'DIGGING', (s) => putRing(s, HOME, { minutes: 5 })],
    [
      'a ring with a building on its plot',
      'PLOT_IN_USE',
      (s) => {
        const ring = putRing(s);
        addBuilding(s, plotOf(s, CITY_PLOTS + ring.id)!, 'warehouse', 'active');
        return ring;
      },
    ],
    [
      'without the regolith',
      'INSUFFICIENT_MATERIALS',
      (s) => {
        const ring = putRing(s);
        const kg = depot(s).regolith! - ring.kg + 1;
        take(depot(s), 'regolith', kg);
        releaseGoods(s, PLAYER, 'regolith', kg, 'other');
        return ring;
      },
    ],
    [
      'without the cash',
      'INSUFFICIENT_CASH',
      (s) => {
        const ring = putRing(s);
        setCash(s, PLAYER, fillCost(ring).cents - 1);
        return ring;
      },
    ],
  ];
  it.each(cases)('is refused: %s', (_, error, of) => {
    const s = founded();
    give(s, 100_000);
    const { id } = of(s);
    const before = hashState(s);
    expect(fill(s, { id })).toEqual(refused(error));
    expect(hashState(s)).toBe(before);
  });

  it('is refused before founding', () => {
    expect(fill(createGame(42), { id: 1 })).toEqual(refused('NOT_FOUNDED'));
  });

  it('gives the plot and the length back', () => {
    const s = founded();
    give(s, 1_000_000);
    const rings = [1, 2, 3, 4].map((n) =>
      putDig(s, round([200 + 10 * n, 0], 2), { middle: [200 + 10 * n, 0] }),
    );
    const at = ringSpots(s)[0]!;
    const next = () => {
      const p = planDig(s, HOME, ground(s, round(at)));
      if (typeof p === 'string') throw new Error(p);
      return p;
    };
    expect(next().noPlot).toBe('full');
    const long = putDig(s, [
      [300, 0],
      [305, 0],
    ]);
    expect(next().error).toBe('TRENCH_LIMIT');
    expect(fill(s, long)).toEqual(ok);
    expect(next()).toMatchObject({ error: null, noPlot: 'full' });
    expect(fill(s, rings[2]!)).toEqual(ok);
    expect(plotOf(s, CITY_PLOTS + rings[2]!.id)).toBeUndefined();
    expect(next()).toMatchObject({ error: null, noPlot: null });
  });

  it('a new ring on the same place is another plot', () => {
    const s = founded();
    give(s, 200_000);
    const first = putRing(s);
    expect(fill(s, first)).toEqual(ok);
    expect(order(s, ringAt(s))).toEqual(ok);
    expect(s.digs[0]!.id).not.toBe(first.id);
  });

  it('a bus from a filled plot drives on, also through a save', () => {
    const s = founded();
    give(s, 200_000);
    const ring = putRing(s);
    const plot = plotOf(s, CITY_PLOTS + ring.id)!;
    connectToNetwork(gridFor(s, HOME), sectionState(s, HOME)!.roadNet!, plot.dir, () => newId(s));
    const home = addBuilding(s, plot, 'crewQuarters', 'active');
    staff(s, place(s, 'mine'));
    // Everybody lives on the new plot.
    for (let i = 0; i < s.people.count; i++) s.people.home[i] = home.id;
    for (let i = 0; i < 1440 && !s.trips.some((t) => t.originPlotId === plot.id); i++) run(s, 1);
    const bus = s.trips.find((t) => t.originPlotId === plot.id)!;
    const line = bus.points;
    expect(applyCommand(s, { t: 'demolish', buildingId: home.id })).toEqual(ok);
    expect(fill(s, ring)).toEqual(ok);
    const res = fromSaveFile(JSON.parse(JSON.stringify(toSaveFile(s, 0))));
    if (!res.ok) throw new Error(JSON.stringify(res));
    expect(hashState(res.state)).toBe(hashState(s));
    expect(res.state.trips.find((t) => t.id === bus.id)!.points).toHaveLength(line.length);
    run(s, 60);
    run(res.state, 60);
    expect(hashState(res.state)).toBe(hashState(s));
    expect(checkInvariants(res.state)).toEqual([]);
  });
});

describe('a section with digs changes hands', () => {
  /** The player's second section, with a finished ring, a home on it, and a ring in work. */
  function two() {
    const s = founded();
    const id = takeSection(s);
    expect(order(s, ringAt(s, id), id)).toEqual(ok);
    run(s, 100);
    const home = addBuilding(s, plotOf(s, CITY_PLOTS + s.digs[0]!.id)!, 'crewQuarters', 'active');
    expect(order(s, ringAt(s, id), id)).toEqual(ok);
    run(s, 25);
    addTestCompany(s, 1, freeNeighbour(s, id));
    expect(checkInvariants(s)).toEqual([]);
    return { s, id, home };
  }

  it('digs and city plots stay with it, at no cost of their own', () => {
    const { s, id, home } = two();
    const [ring, running] = s.digs;
    const land = books(s).landCents;
    // The auction takes the price before it hands the section over.
    cashOut(s, 1, 3_000_000, { to: 'asset' }, 'investing');
    takeOverSection(s, id, 1, 3_000_000);
    expect(books(s).landCents).toBeLessThan(land);
    expect(sectionState(s, id)!.landCents).toBe(3_000_000);
    expect(ring).toMatchObject({ landCents: 0, soilCents: 0 });
    expect(running).toMatchObject({ landCents: 0, soilCents: 0, minutes: 25 });
    expect(plotOf(s, home.plotId)!.sectionId).toBe(id);
    expect(checkInvariants(s)).toEqual([]);
    // The work goes on for the winner, whose books take the rest of the regolith at no cost.
    const before = { kg: depot(s, id).regolith!, basis: books(s, 1).pools.regolith!.basisCents };
    const events = run(s, 100);
    expect(running!.givenKg).toBe(running!.kg);
    expect(depot(s, id).regolith!).toBeGreaterThan(before.kg);
    expect(books(s, 1).pools.regolith!.basisCents).toBe(before.basis);
    expect(events).toContainEqual({ t: 'digDone', digId: running!.id, companyId: 1 });
    expect(checkInvariants(s)).toEqual([]);
    // Filling in is the winner's now, and takes no land off its price.
    expect(fill(s, running!)).toEqual(refused('NOT_OWNED'));
    expect(fill(s, running!, 1)).toEqual(ok);
    expect(sectionState(s, id)!.landCents).toBe(3_000_000);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('a dig waits for an owner and goes on for the next one', () => {
    const { s, id } = two();
    const [ring, running] = s.digs;
    returnSection(s, id, []);
    expect(s.digs).toEqual([ring, running]);
    expect(checkInvariants(s)).toEqual([]);
    run(s, 60);
    expect(running!.minutes).toBe(25);
    expect(plotOf(s, CITY_PLOTS + ring!.id)).toBeDefined();
    const res = fromSaveFile(JSON.parse(JSON.stringify(toSaveFile(s, 0))));
    expect(res.ok && hashState(res.state)).toBe(hashState(s));
    ownSection(s, id, 1);
    run(s, 100);
    expect(running!.minutes).toBe(running!.workMinutes);
    expect(depot(s, id).regolith!).toBe(
      running!.kg - Math.round((running!.kg * 25) / (running!.workMinutes - 30)),
    );
    expect(checkInvariants(s)).toEqual([]);
  });

  it('the length of a stored trench is the length that the player paid for', () => {
    const { s } = two();
    for (const d of s.digs) {
      expect(Math.round(strokeLength(d) * 10_000)).toBe(d.kg);
      // Smoothing it again would make another trench: nothing may do that.
      expect(strokeLength(smoothStroke(d.line))).not.toBe(strokeLength(d));
    }
  });
});
