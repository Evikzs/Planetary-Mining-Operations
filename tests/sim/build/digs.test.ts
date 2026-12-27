import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DIG } from '../../../src/data/balance';
import { nearest, strokeLength, type Flat } from '../../../src/shared/dig';
import { angleBetween, type Vec3 } from '../../../src/shared/vec3';
import { planDig, type DigPlan } from '../../../src/sim/build/digTool';
import { CITY_PLOTS, plotOf } from '../../../src/sim/build/plots';
import {
  addBuilding,
  gridFor,
  ownSection,
  sectionState,
  storageCapKg,
  toDir,
  toFlat,
} from '../../../src/sim/build/sections';
import type { CommandError } from '../../../src/sim/commands';
import { companyOf, PLAYER } from '../../../src/sim/companies';
import { applyCommand, createGame } from '../../../src/sim/engine';
import { receiveGoods } from '../../../src/sim/finance/books';
import { haulPoints } from '../../../src/sim/haul/roads';
import { hashState } from '../../../src/sim/hash';
import { checkInvariants } from '../../../src/sim/invariants';
import { add, totalKg } from '../../../src/sim/inventory';
import type { GameState } from '../../../src/sim/state';
import { worldOf } from '../../../src/sim/world/luna';
import { cellDir, cellOf, GRID_SIZE, REACH } from '../../../src/sim/world/roads';
import { sectionAt } from '../../../src/sim/world/sections';
import { addTestCompany } from '../../helpers/companies';
import { ground, putDig, putRing, ringAt, ringSpots, round } from '../../helpers/digs';
import { founded, freeNeighbour, haulRoad, HOME, run, takeSection } from '../../helpers/game';
import { cash, setCash } from '../../helpers/rivals';

const ok = { ok: true };
const refused = (error: CommandError) => ({ ok: false, error });
const order = (s: GameState, points: Vec3[], sectionId = HOME, actor = PLAYER) =>
  applyCommand(s, { t: 'dig', sectionId, points }, actor);
/** The plan of a stroke that the section can judge. */
function plan(s: GameState, points: Vec3[], sectionId = HOME): DigPlan {
  const p = planDig(s, sectionId, points);
  if (typeof p === 'string') throw new Error(p);
  return p;
}
/** A line east through a place, `length` units long. */
const east = ([x, y]: Flat, length = 2): Flat[] => [
  [x - length / 2, y],
  [x + length / 2, y],
];
const apart = (a: Flat, b: Flat) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const flat = (s: GameState, dir: Vec3, sectionId = HOME) => toFlat(gridFor(s, sectionId), dir);
/** The middles of the plots of HOME, on its flat plane. */
const plotsOf = (s: GameState, kind: string) =>
  worldOf(s)
    .plots.filter((p) => p.sectionId === HOME && p.kind === kind)
    .map((p) => flat(s, p.dir));

describe('planning a dig', () => {
  it('a trench costs LM 250 and the price of 10 t of regolith a unit', () => {
    const s = founded();
    s.market.regolith.lastCents = 4_000;
    const p = plan(s, ground(s, east(ringSpots(s)[0]!)));
    expect(p).toMatchObject({ closed: false, middle: null, noPlot: null, error: null, bad: [] });
    expect(p).toMatchObject({ cents: 130_000, kg: 20_000, minutes: 20 });
    expect(p.length).toBeCloseTo(2, 3);
    expect(p.points).toHaveLength(11);
  });

  it('a ring costs LM 5,000 and 30 minutes more and shows its plot', () => {
    const s = founded();
    const [at] = ringSpots(s);
    s.market.regolith.lastCents = 1_500;
    const p = plan(s, ground(s, round(at!)));
    expect(p).toMatchObject({ closed: true, noPlot: null, error: null, bad: [] });
    expect(p.length).toBeGreaterThan(6.2);
    expect(p.kg).toBe(Math.round(p.length * 10_000));
    expect(p.cents).toBe(500_000 + Math.round(p.length * 25_000) + Math.round(p.kg * 1.5));
    expect(p.minutes).toBe(Math.ceil(p.length * 10) + 30);
    expect(apart(flat(s, p.middle!), at!)).toBeLessThan(0.1);
  });

  it('orders what the plan shows, and pays for it', () => {
    const s = founded();
    const stroke = ringAt(s);
    const p = plan(s, stroke);
    const before = cash(s, PLAYER);
    expect(order(s, stroke)).toEqual(ok);
    const [dig] = s.digs;
    expect(s.digs).toHaveLength(1);
    expect(dig).toMatchObject({ sectionId: HOME, closed: true, minutes: 0, givenKg: 0 });
    expect(dig).toMatchObject({ kg: p.kg, workMinutes: p.minutes });
    expect(dig!.landCents + dig!.soilCents).toBe(p.cents);
    expect(dig!.soilCents).toBe(Math.round((p.kg * s.market.regolith.lastCents) / 1000));
    expect(ground(s, dig!.line)).toEqual(p.points);
    expect(ground(s, [dig!.middle!])[0]).toEqual(p.middle);
    expect(before - cash(s, PLAYER)).toBe(p.cents);
    expect(sectionState(s, HOME)!.landCents).toBe(p.cents);
    expect(companyOf(s, PLAYER)!.books.landCents).toBe(p.cents);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('works for a rival too', () => {
    const s = founded();
    const id = freeNeighbour(s, HOME);
    addTestCompany(s, 1, id);
    const stroke = ringAt(s, id);
    const before = cash(s, 1);
    expect(order(s, stroke, id)).toEqual(refused('NOT_OWNED'));
    expect(order(s, stroke, id, 1)).toEqual(ok);
    expect(cash(s, 1)).toBeLessThan(before);
    expect(s.digs[0]!.sectionId).toBe(id);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('a dig may pass under a belt', () => {
    const s = founded();
    const [at] = ringSpots(s);
    s.belts.push({ id: 900, buildingId: 0, points: ground(s, east(at!, 3)) } as never);
    const [x, y] = at!;
    expect(
      plan(
        s,
        ground(s, [
          [x, y - 1],
          [x, y + 1],
        ]),
      ).error,
    ).toBeNull();
  });
});

/** The first place, going out from the hub in 64 directions, for which `is` holds. */
function outward(s: GameState, is: (p: Flat, dir: Vec3) => boolean, sectionId = HOME): Flat {
  for (let r = 1; r < 20; r += 0.25) {
    for (let k = 0; k < 64; k++) {
      const a = (2 * Math.PI * k) / 64;
      const p: Flat = [r * Math.cos(a), r * Math.sin(a)];
      if (is(p, toDir(gridFor(s, sectionId), p))) return p;
    }
  }
  throw new Error('no such place');
}

describe('where nobody can dig', () => {
  /** A stroke of 1.6 units that starts at a place and goes on away from the hub. */
  const from = ([x, y]: Flat): Flat[] => {
    const r = Math.hypot(x, y) || 1;
    return [
      [x, y],
      [x + (1.6 * x) / r, y + (1.6 * y) / r],
    ];
  };
  const open = (s: GameState, p: Flat, plotRoom = 1.2): boolean => {
    const g = gridFor(s, HOME);
    const cell = cellOf(g, toDir(g, p));
    const plots = worldOf(s).plots.filter((q) => q.sectionId === HOME);
    return (
      cell !== null &&
      [0, 1, -1, GRID_SIZE, -GRID_SIZE].every((d) => g.passable[cell + d]) &&
      plots.every((q) => apart(flat(s, q.dir), p) > plotRoom)
    );
  };
  const cases: [string, CommandError, (s: GameState) => Flat[]][] = [
    [
      'across the border',
      'OUTSIDE_SECTION',
      (s) => from(outward(s, (_, d) => sectionAt(worldOf(s).sections, d) !== HOME)),
    ],
    [
      'on ground too steep for a road',
      'TOO_STEEP',
      (s) =>
        from(
          outward(s, (p, dir) => {
            const g = gridFor(s, HOME);
            const cell = cellOf(g, dir)!;
            const { sections } = worldOf(s);
            return (
              Math.hypot(...p) < 12 &&
              !g.passable[cell] &&
              sectionAt(sections, cellDir(g, cell)) === HOME
            );
          }),
        ),
    ],
    [
      'on a road',
      'ON_ROAD',
      (s) => {
        const road = sectionState(s, HOME)!.roadNet!.polylines.flatMap((l) => l.points);
        return from(road.map((p) => flat(s, p)).find((p) => open(s, p))!);
      },
    ],
    [
      'on a haul road',
      'ON_ROAD',
      (s) => {
        const r = haulRoad(s, HOME, takeSection(s));
        const line = haulPoints(s, r.a, r.b, r.id).points.map((p) => flat(s, p));
        const near = line.filter((p) => Math.hypot(...p) < 10 && Math.hypot(...p) > 2);
        return from(near.find((p) => open(s, p))!);
      },
    ],
    ['at the hub', 'ON_PLOT', () => from([0.5, 0])],
    ['beside a build plot', 'ON_PLOT', (s) => from(aside(plotsOf(s, 'build')[0]!, 0.5))],
    ['beside a deposit', 'ON_PLOT', (s) => from(aside(plotsOf(s, 'deposit')[0]!, 0.5))],
    ['beside a public plot', 'ON_PLOT', (s) => from(aside(plotsOf(s, 'public')[0]!, 0.5))],
    [
      'beside a plot in a ring',
      'ON_PLOT',
      (s) => {
        // The trench of the ring is wide enough to dig inside it, but not next to the plot.
        const [at] = ringSpots(s);
        putDig(s, round(at!, 6, 90), { middle: at! });
        return east([at![0], at![1] + 0.8], 1.2);
      },
    ],
    [
      'along another trench',
      'ON_TRENCH',
      (s) => {
        const [x, y] = ringSpots(s)[0]!;
        putDig(s, east([x, y]));
        return east([x, y + 0.5]);
      },
    ],
    [
      'back beside itself',
      'ON_TRENCH',
      (s) => {
        const [x, y] = ringSpots(s)[0]!;
        return [
          [x - 1.5, y - 0.2],
          [x + 1.5, y - 0.2],
          [x + 1.5, y + 0.2],
          [x + 0.6, y + 0.2],
        ];
      },
    ],
    ['of 20 m', 'TOO_SHORT', (s) => east(ringSpots(s)[0]!, 0.5)],
    [
      'past the 60 units of a section',
      'TRENCH_LIMIT',
      (s) => {
        // 59 units of trench, far away.
        putDig(s, [
          [200, 0],
          [259, 0],
        ]);
        return east(ringSpots(s)[0]!, 1.4);
      },
    ],
  ];
  function aside([x, y]: Flat, d: number): Flat {
    const r = Math.hypot(x, y);
    return [x + (d * x) / r, y + (d * y) / r];
  }

  it.each(cases)('refuses a dig %s', (_, error, stroke) => {
    const s = founded();
    const points = ground(s, stroke(s));
    const before = hashState(s);
    expect(plan(s, points).error).toBe(error);
    expect(order(s, points)).toEqual(refused(error));
    expect(hashState(s)).toBe(before);
  });

  it('stops 14 units from the hub, also inside the section', () => {
    // The first section that runs on past the reach of its roads.
    const s = founded();
    const { sections } = worldOf(s);
    const past = (id: number, r: number) => (p: Flat, dir: Vec3) =>
      Math.hypot(...p) > r && Math.hypot(...p) < r + 1 && sectionAt(sections, dir) === id;
    let found: { id: number; at: Flat } | null = null;
    for (const { id } of sections) {
      if (sectionState(s, id)) continue;
      try {
        found = { id, at: outward(s, past(id, REACH + 0.1), id) };
        break;
      } catch {
        // This one ends before.
      }
    }
    ownSection(s, found!.id, PLAYER);
    expect(plan(s, ground(s, from(found!.at), found!.id), found!.id).error).toBe('OUTSIDE_SECTION');
  });

  it('refuses a dig before founding, in an unknown section, on foreign ground and without cash', () => {
    const s = founded();
    const stroke = ringAt(s);
    const fresh = createGame(42, { rivals: false });
    expect(order(fresh, stroke)).toEqual(refused('NOT_FOUNDED'));
    expect(order(s, stroke, 9999)).toEqual(refused('UNKNOWN_ID'));
    expect(order(s, stroke, freeNeighbour(s, HOME))).toEqual(refused('NOT_OWNED'));
    const { cents } = plan(s, stroke);
    setCash(s, PLAYER, cents - 1);
    const before = hashState(s);
    expect(order(s, stroke)).toEqual(refused('INSUFFICIENT_CASH'));
    expect(hashState(s)).toBe(before);
    setCash(s, PLAYER, cents);
    expect(order(s, stroke)).toEqual(ok);
    expect(cash(s, PLAYER)).toBe(0);
  });

  it('marks only the part at fault', () => {
    const s = founded();
    const [x, y] = ringSpots(s)[0]!;
    const other = putDig(s, [
      [x, y - 1],
      [x, y + 1],
    ]);
    const p = plan(s, ground(s, east([x, y], 2.2)));
    expect(p.error).toBe('ON_TRENCH');
    expect(p.bad).toHaveLength(1);
    const part = p.bad[0]!.map((dir) => flat(s, dir));
    // It crosses the other trench in its middle, and is too near for 0.6 units on both sides.
    expect(part[0]![0]).toBeCloseTo(x - 0.7, 0);
    expect(part.at(-1)![0]).toBeCloseTo(x + 0.7, 0);
    expect(nearest(other, part[0]!).d).toBeLessThan(0.81);
  });

  it('marks what is past the limit, and nothing before it', () => {
    const s = founded();
    putDig(s, [
      [200, 0],
      [258.8, 0],
    ]);
    const [at] = ringSpots(s);
    const p = plan(s, ground(s, east(at!, 2.2)));
    expect(p.error).toBe('TRENCH_LIMIT');
    expect(p.bad).toHaveLength(1);
    const part = p.bad[0]!.map((dir) => flat(s, dir)[0] - at![0]);
    expect(part[0]).toBeGreaterThan(-0.11);
    expect(part[0]).toBeLessThan(0.21);
    expect(part.at(-1)).toBeCloseTo(1.1, 2);
  });
});

describe('a closed line that makes no plot', () => {
  const why = (s: GameState, stroke: Flat[]) => {
    const p = plan(s, ground(s, stroke));
    expect(p).toMatchObject({ closed: true, middle: null, error: null });
    expect(p.minutes).toBe(Math.ceil(p.length * 10));
    return p.noPlot;
  };

  it('is too small', () => {
    const s = founded();
    const [at] = ringSpots(s);
    expect(why(s, round(at!, 0.85))).toBe('small');
    // The smallest one that makes a plot.
    expect(plan(s, ground(s, round(at!, 0.97))).noPlot).toBeNull();
  });

  it('is too near a plot in a ring, and one in work keeps its place too', () => {
    const s = founded();
    const [at] = ringSpots(s, 1, HOME, 1.75);
    const ring = putDig(s, round(at!), { middle: at! });
    expect(why(s, round(at!, 1.75))).toBe('nearPlot');
    ring.minutes = 0;
    expect(why(s, round(at!, 1.75))).toBe('nearPlot');
  });

  it('is the fifth of its section', () => {
    const s = founded();
    for (let n = 1; n <= DIG.maxPlots; n++) {
      expect(plan(s, ringAt(s)).noPlot).toBeNull();
      putDig(s, round([200 + 5 * n, 0]), { middle: [200 + 5 * n, 0] });
    }
    expect(why(s, round(ringSpots(s)[0]!))).toBe('full');
  });

  it('has no ground for a road', () => {
    const s = founded();
    const [at] = ringSpots(s);
    // A trench gives the section a grid of its own, so no other test sees the change.
    putDig(s, east([200, 0]));
    const g = gridFor(s, HOME);
    g.hubComponent = new Uint8Array(GRID_SIZE ** 2);
    expect(why(s, round(at!))).toBe('cutOff');
  });

  it('keeps a plot 1.4 units off a haul road and 2.2 off the plots of the section', () => {
    const s = founded();
    const next = takeSection(s);
    const road = haulRoad(s, HOME, next);
    const line = haulPoints(s, road.a, road.b, road.id).points.map((p) => flat(s, p));
    const plots = worldOf(s)
      .plots.filter((p) => p.sectionId === HOME)
      .map((p) => flat(s, p.dir));
    let made = 0;
    const g = gridFor(s, HOME);
    for (let c = 0; c < GRID_SIZE ** 2; c += 37) {
      if (!g.hubComponent[c]) continue;
      const p = plan(s, ground(s, round(flat(s, cellDir(g, c)), 1.2)));
      if (!p.middle) continue;
      made++;
      const m = flat(s, p.middle);
      expect(Math.min(...line.map((q) => apart(q, m)))).toBeGreaterThan(1.39);
      expect(Math.min(...plots.map((q) => apart(q, m)))).toBeGreaterThan(2.199);
    }
    expect(made).toBeGreaterThan(20);
  });
});

describe('the crew at work', () => {
  const soil = (s: GameState) => sectionState(s, HOME)!.depot.regolith ?? 0;
  const pool = (s: GameState) => companyOf(s, PLAYER)!.books.pools.regolith?.basisCents ?? 0;
  /** A company with an ordered trench of 2 units, at LM 40 a tonne of regolith. */
  function trench() {
    const s = founded();
    s.market.regolith.lastCents = 4_000;
    expect(order(s, ground(s, east(ringSpots(s)[0]!)))).toEqual(ok);
    return s;
  }

  it('the regolith comes in step with the trench', () => {
    const s = trench();
    const before = soil(s);
    run(s, 10);
    expect(soil(s) - before).toBe(10_000);
    run(s, 9);
    expect(soil(s) - before).toBe(19_000);
    run(s, 30);
    expect(soil(s) - before).toBe(20_000);
    expect(s.digs[0]).toMatchObject({ minutes: 20, givenKg: 20_000 });
  });

  it('the regolith goes on the books at its price, and the rest stays land', () => {
    const s = trench();
    const land = () => sectionState(s, HOME)!.landCents;
    expect([land(), pool(s)]).toEqual([130_000, 0]);
    run(s, 10);
    expect([land(), pool(s)]).toEqual([90_000, 40_000]);
    run(s, 10);
    expect([land(), pool(s)]).toEqual([50_000, 80_000]);
    expect(companyOf(s, PLAYER)!.books.landCents).toBe(50_000);
    expect(s.digs[0]).toMatchObject({ landCents: 50_000, soilCents: 0 });
  });

  it('a ring opens its plot after the levelling, not before', () => {
    const s = founded();
    order(s, ringAt(s));
    const [ring] = s.digs;
    const plot = () => plotOf(s, CITY_PLOTS + ring!.id);
    const levelling = run(s, ring!.workMinutes - 30);
    expect(ring!.givenKg).toBe(ring!.kg);
    expect(ring!.soilCents).toBe(0);
    levelling.push(...run(s, 29));
    expect(levelling.filter((e) => e.t === 'digDone')).toEqual([]);
    expect(plot()).toBeUndefined();
    const last = run(s, 1);
    expect(last.filter((e) => e.t === 'digDone')).toEqual([
      { t: 'digDone', digId: ring!.id, companyId: PLAYER },
    ]);
    expect(plot()).toMatchObject({ kind: 'city', sectionId: HOME });
    expect(run(s, 60).filter((e) => e.t === 'digDone')).toEqual([]);
  });

  it('the depot takes the regolith above its cap', () => {
    const s = trench();
    const { depot } = sectionState(s, HOME)!;
    const full = storageCapKg(s, HOME) - totalKg(depot);
    add(depot, 'regolith', full);
    receiveGoods(s, PLAYER, 'regolith', full, 0);
    const before = soil(s);
    run(s, 20);
    expect(soil(s) - before).toBe(20_000);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('coarse steps dig what fine ticks dig', () => {
    const [fine, coarse] = [founded(), founded()];
    for (const s of [fine, coarse]) order(s, ringAt(s));
    run(fine, 60);
    run(coarse, 1, 'coarse');
    expect(coarse.digs).toEqual(fine.digs);
    run(fine, 60);
    run(coarse, 1, 'coarse');
    expect(coarse.digs).toEqual(fine.digs);
    expect(coarse.digs[0]).toMatchObject({ soilCents: 0, givenKg: coarse.digs[0]!.kg });
    expect(sectionState(coarse, HOME)!.landCents).toBe(sectionState(fine, HOME)!.landCents);
  });

  it('books and goods stay whole at every minute, for two digs side by side', () => {
    const s = founded();
    order(s, ringAt(s));
    order(s, ringAt(s));
    expect(s.digs).toHaveLength(2);
    const [a, b] = s.digs;
    for (let i = 0; i < 100; i++) {
      run(s, 1);
      expect(checkInvariants(s)).toEqual([]);
    }
    expect([a!.minutes, b!.minutes]).toEqual([a!.workMinutes, b!.workMinutes]);
  });

  it('counts what it dug among the goods made', () => {
    const s = trench();
    const made = s.stats.producedKg.regolith ?? 0;
    run(s, 20);
    expect((s.stats.producedKg.regolith ?? 0) - made).toBe(20_000);
  });

  it('an unfinished dig that lost regolith or money is a broken state', () => {
    const s = founded();
    const ring = putRing(s);
    expect(checkInvariants(s)).toEqual([]);
    ring.givenKg = ring.kg + 1;
    expect(checkInvariants(s)).toHaveLength(1);
    ring.givenKg = ring.kg;
    ring.soilCents = 5;
    expect(checkInvariants(s)).not.toEqual([]);
    ring.soilCents = 0;
    addBuilding(s, plotOf(s, CITY_PLOTS + ring.id)!, 'warehouse', 'active');
    expect(checkInvariants(s)).toEqual([]);
    s.digs.length = 0;
    expect(checkInvariants(s)).toHaveLength(1);
  });
});

describe('a stroke that no careful person draws', () => {
  const s = founded();
  putRing(s);
  const g = gridFor(s, HOME);
  const near = fc
    .tuple(
      fc.double({ min: -16, max: 16, noNaN: true }),
      fc.double({ min: -16, max: 16, noNaN: true }),
    )
    .map((p): Vec3 => toDir(g, p));
  const wild = fc.tuple(fc.double(), fc.double(), fc.double()) as fc.Arbitrary<Vec3>;

  it('gets a plan or a reason, and never throws', () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof({ weight: 9, arbitrary: near }, { weight: 1, arbitrary: wild }), {
          maxLength: 60,
        }),
        (points) => {
          const p = planDig(s, HOME, points);
          if (typeof p === 'string') return;
          expect(Number.isSafeInteger(p.cents) && Number.isSafeInteger(p.kg)).toBe(true);
          expect(p.points.flat().every(Number.isFinite)).toBe(true);
          // A plan says at once whether the order goes through.
          const before = hashState(s);
          if (p.error) expect(order(s, points)).toEqual(refused(p.error));
          expect(hashState(s)).toBe(before);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('keeps a legal line on legal ground', () => {
    fc.assert(
      fc.property(fc.array(near, { minLength: 2, maxLength: 4 }), (points) => {
        const p = planDig(s, HOME, points);
        if (typeof p === 'string' || p.error) return;
        for (const dir of p.points) {
          expect(angleBetween(dir, g.hub) * g.radius).toBeLessThan(REACH + 0.01);
          expect(g.passable[cellOf(g, dir)!]).toBe(1);
        }
        expect(
          strokeLength({ line: p.points.map((d) => flat(s, d)), closed: p.closed }),
        ).toBeCloseTo(p.length, 6);
      }),
      { numRuns: 200 },
    );
  });

  it('has an end: too many points, or points on the far side, are no trench', () => {
    const [at] = ringSpots(s);
    const many = Array.from({ length: 100_000 }, () => toDir(g, at!));
    expect(planDig(s, HOME, many)).toBe('TRENCH_LIMIT');
    const away: Vec3 = [-g.hub[0], -g.hub[1], -g.hub[2]];
    expect(planDig(s, HOME, [toDir(g, at!), away])).toBe('OUTSIDE_SECTION');
    expect(planDig(s, HOME, [toDir(g, at!), [0, 0, 0]])).toBe('OUTSIDE_SECTION');
    expect(planDig(s, HOME, [toDir(g, at!), [Number.NaN, 0, 1]])).toBe('OUTSIDE_SECTION');
    expect(plan(s, []).error).toBe('TOO_SHORT');
    expect(plan(s, [toDir(g, at!)]).error).toBe('TOO_SHORT');
    expect(order(s, [])).toEqual(refused('TOO_SHORT'));
  });
});
