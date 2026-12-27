import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BUILDING_IDS,
  BUILDINGS,
  canStandOn,
  type BuildingTypeId,
} from '../../../src/data/buildings';
import { NODE_IDS } from '../../../src/data/research';
import type { GoodId } from '../../../src/data/goods';
import { fillCost } from '../../../src/sim/build/digTool';
import { CITY_PLOTS, cityPlots } from '../../../src/sim/build/plots';
import { sectionPower } from '../../../src/sim/build/power';
import { sectionState, storageCapKg } from '../../../src/sim/build/sections';
import type { CommandError } from '../../../src/sim/commands';
import { cashAccount, PLAYER } from '../../../src/sim/companies';
import { applyCommand } from '../../../src/sim/engine';
import { assets, receiveGoods } from '../../../src/sim/finance/books';
import { checkInvariants } from '../../../src/sim/invariants';
import { add } from '../../../src/sim/inventory';
import { balance } from '../../../src/sim/ledger';
import { housingCapacity } from '../../../src/sim/people/housing';
import type { GameState } from '../../../src/sim/state';
import { ground, putRing, ringAt, ringSpots, round } from '../../helpers/digs';
import { founded, HOME, research, run, staff } from '../../helpers/game';
import { cash, charterOf, contested } from '../../helpers/rivals';

const ok = { ok: true };
const refused = (error: CommandError) => ({ ok: false, error });
const CITY: BuildingTypeId[] = [
  'solarArray',
  'crewQuarters',
  'habitatDome',
  'warehouse',
  'roverGarage',
  'clinic',
  'recreationCentre',
  'trainingCentre',
  'arcology',
];
const depot = (s: GameState) => sectionState(s, HOME)!.depot;
function give(s: GameState, goods: Partial<Record<GoodId, number>>): void {
  for (const [g, kg] of Object.entries(goods) as [GoodId, number][]) {
    add(depot(s), g, kg);
    receiveGoods(s, PLAYER, g, kg, 0);
  }
}
/** A company with a free city plot, every node researched and materials for any building. */
function ringed() {
  const s = founded();
  const ring = putRing(s);
  research(s, NODE_IDS);
  give(s, {
    prefabStructures: 2_000_000,
    glass: 500_000,
    steel: 500_000,
    machinery: 100_000,
    solarPanels: 50_000,
    electronics: 50_000,
    regolith: 500_000,
  });
  return { s, ring, plotId: CITY_PLOTS + ring.id };
}

describe('building on a city plot', () => {
  it('takes homes, care, training, storage, garages and solar arrays, and nothing else', () => {
    const plot = { kind: 'city', deposit: null } as const;
    expect(BUILDING_IDS.filter((id) => canStandOn(BUILDINGS[id], plot))).toEqual(CITY);
    // On the plots of the world nothing changes.
    for (const id of BUILDING_IDS) {
      const def = BUILDINGS[id];
      expect(canStandOn(def, { kind: 'build', deposit: null })).toBe(def.plot === 'build');
      const rock = { kind: 'deposit', deposit: { goodId: 'regolith' } } as const;
      expect(canStandOn(def, rock)).toBe(id === 'regolithScoop');
      expect(canStandOn(def, { kind: 'hub', deposit: null })).toBe(false);
      expect(canStandOn(def, { kind: 'public', deposit: null })).toBe(false);
    }
  });

  it.each(BUILDING_IDS)('answers an order for a %s as the rule says', (type) => {
    const { s, plotId } = ringed();
    const before = cash(s, PLAYER);
    const result = applyCommand(s, { t: 'build', plotId, type });
    expect(result).toEqual(CITY.includes(type) ? ok : refused('WRONG_PLOT_KIND'));
    if (!CITY.includes(type)) expect(cash(s, PLAYER)).toBe(before);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('joins crew quarters by road and gives homes', () => {
    const { s, plotId } = ringed();
    const roads = sectionState(s, HOME)!.roadNet!.polylines.length;
    expect(applyCommand(s, { t: 'build', plotId, type: 'crewQuarters' })).toEqual(ok);
    expect(applyCommand(s, { t: 'build', plotId, type: 'warehouse' })).toEqual(
      refused('PLOT_OCCUPIED'),
    );
    const home = s.buildings.at(-1)!;
    expect(home).toMatchObject({ plotId, sectionId: HOME, status: 'constructing' });
    expect(sectionState(s, HOME)!.roadNet!.polylines.length).toBeGreaterThan(roads);
    run(s, 180);
    expect(home.status).toBe('active');
    expect(housingCapacity(home)).toBe(36);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('a garage, an array and a warehouse on a ring work as on a build plot', () => {
    for (const type of ['roverGarage', 'solarArray', 'warehouse'] as const) {
      const { s, plotId } = ringed();
      const before = { kw: sectionPower(s, HOME).supplyKw, cap: storageCapKg(s, HOME) };
      expect(applyCommand(s, { t: 'build', plotId, type })).toEqual(ok);
      run(s, 60 * BUILDINGS[type].buildHours);
      const b = s.buildings.at(-1)!;
      expect(b.status).not.toBe('constructing');
      staff(s, b);
      run(s, 1);
      if (type === 'solarArray') expect(sectionPower(s, HOME).supplyKw).toBe(before.kw + 400);
      // 8,000 t beside the 3,000 t of the depot, both with the research on storage.
      if (type === 'warehouse') expect(storageCapKg(s, HOME)).toBe((before.cap * 11) / 3);
      if (type === 'roverGarage') {
        expect(applyCommand(s, { t: 'buyHauler', garageId: b.id, kind: 'rover' })).toEqual(ok);
        run(s, 1440);
        expect(s.buses[HOME]!.total).toBeGreaterThan(4);
      }
      expect(checkInvariants(s)).toEqual([]);
    }
  });

  it('demolishing frees the plot', () => {
    const { s, plotId } = ringed();
    applyCommand(s, { t: 'build', plotId, type: 'clinic' });
    const [clinic] = s.buildings.slice(-1);
    expect(applyCommand(s, { t: 'demolish', buildingId: clinic!.id })).toEqual(ok);
    expect(applyCommand(s, { t: 'build', plotId, type: 'habitatDome' })).toEqual(ok);
  });

  it('a ring in work takes no building yet', () => {
    const { s, ring, plotId } = ringed();
    ring.minutes = ring.workMinutes - 1;
    expect(applyCommand(s, { t: 'build', plotId, type: 'clinic' })).toEqual(refused('UNKNOWN_ID'));
    run(s, 1);
    expect(applyCommand(s, { t: 'build', plotId, type: 'clinic' })).toEqual(ok);
  });
});

describe('digging and money', () => {
  const equity = (s: GameState) => assets(s, PLAYER).total;

  it('a dig never pays for itself, at any price of regolith', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 500, max: 60_000 }),
        fc.integer({ min: 1, max: 3 }),
        (price, rings) => {
          const [s, idle] = [founded(), founded()];
          for (const x of [s, idle]) {
            x.market.regolith.lastCents = price;
            x.market.regolith.pRefCents = price;
          }
          for (let n = 0; n < rings; n++) {
            expect(applyCommand(s, { t: 'dig', sectionId: HOME, points: ringAt(s) })).toEqual(ok);
          }
          for (const x of [s, idle]) run(x, 100);
          // The work turned cash into land and goods of the same worth.
          expect(equity(s)).toBe(equity(idle));
          const qtyKg = depot(s).regolith!;
          expect(qtyKg).toBe(s.digs.reduce((kg, d) => kg + d.kg, 0));
          const sell = {
            t: 'placeOrder',
            goodId: 'regolith',
            side: 'sell',
            kind: 'market',
          } as const;
          expect(applyCommand(s, { ...sell, qtyKg, sectionId: HOME })).toEqual(ok);
          for (const x of [s, idle]) run(x, 60);
          expect(cash(s, PLAYER)).toBeLessThan(cash(idle, PLAYER));
          // Regolith from the market would gain as much, if its price rises before the sale.
          const rise = Math.max(0, s.market.regolith.lastCents - price);
          expect(equity(s) - equity(idle)).toBeLessThanOrEqual((qtyKg * rise) / 1000 + rings);
          expect(checkInvariants(s)).toEqual([]);
        },
      ),
      { numRuns: 12 },
    );
  });
});

describe('play in any order', () => {
  const act = fc.oneof(
    fc.record({ t: fc.constant('dig' as const), n: fc.nat() }),
    fc.record({ t: fc.constant('run' as const), minutes: fc.integer({ min: 1, max: 90 }) }),
    fc.record({ t: fc.constant('build' as const), n: fc.nat(), type: fc.constantFrom(...CITY) }),
    fc.record({ t: fc.constant('demolish' as const), n: fc.nat() }),
    fc.record({ t: fc.constant('fillIn' as const), n: fc.nat() }),
  );

  it('digs, buildings, demolitions and fill-ins keep books and goods whole', () => {
    const spots = ringSpots(ringed().s, 6);
    fc.assert(
      fc.property(fc.array(act, { minLength: 5, maxLength: 20 }), (acts) => {
        const { s } = ringed();
        const pick = <T>(list: T[], n: number) => (list.length ? list[n % list.length] : undefined);
        const given = () => s.digs.reduce((kg, d) => kg + d.givenKg, 0);
        // Regolith in the depot that no trench gave.
        let base = depot(s).regolith! - given();
        for (const a of acts) {
          if (a.t === 'dig') {
            const points = ground(s, round(pick(spots, a.n)!));
            applyCommand(s, { t: 'dig', sectionId: HOME, points });
          } else if (a.t === 'run') {
            run(s, a.minutes);
          } else if (a.t === 'build') {
            const plot = pick(cityPlots(s), a.n);
            if (plot) applyCommand(s, { t: 'build', plotId: plot.id, type: a.type });
          } else if (a.t === 'demolish') {
            const b = pick(
              s.buildings.filter((x) => x.plotId >= CITY_PLOTS),
              a.n,
            );
            if (b) expect(applyCommand(s, { t: 'demolish', buildingId: b.id })).toEqual(ok);
          } else {
            const d = pick(s.digs, a.n);
            const before = depot(s).regolith!;
            if (d && applyCommand(s, { t: 'fillIn', digId: d.id }).ok) {
              expect(before - (depot(s).regolith ?? 0)).toBe(
                Math.round(fillCost(d).materials.regolith! * 1000),
              );
              // What it gave went back into the ground.
              base += d.givenKg - d.kg;
            }
          }
          expect(checkInvariants(s)).toEqual([]);
          expect(depot(s).regolith ?? 0).toBe(base + given());
          expect(balance(s.ledger, cashAccount(PLAYER))).toBeGreaterThanOrEqual(0);
        }
      }),
      { numRuns: 15 },
    );
  });
});

describe('rivals', () => {
  it('neither dig nor build on a city plot, and their days go on', () => {
    const s = contested();
    const ids = [1, 2, 3, 4, 5].map((co) => charterOf(s, co));
    const rings = ids.map((id) => putRing(s, id));
    const built = () => ids.map((id) => s.buildings.filter((b) => b.sectionId === id).length);
    const before = built();
    run(s, 24 * 10, 'coarse');
    expect(s.digs).toEqual(rings);
    expect(s.buildings.some((b) => b.plotId >= CITY_PLOTS)).toBe(false);
    built().forEach((n, i) => expect(n).toBeGreaterThan(before[i]!));
    expect(checkInvariants(s)).toEqual([]);
  });
});
