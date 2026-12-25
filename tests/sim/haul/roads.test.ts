import { describe, expect, it } from 'vitest';
import { angleBetween, len } from '../../../src/shared/vec3';
import { hubDir, ownSection, sectionState } from '../../../src/sim/build/sections';
import { cashAccount, PLAYER } from '../../../src/sim/companies';
import { applyCommand } from '../../../src/sim/engine';
import { cashOut, openBooks } from '../../../src/sim/finance/books';
import { haulPath, haulPoints } from '../../../src/sim/haul/roads';
import { checkInvariants } from '../../../src/sim/invariants';
import { balance } from '../../../src/sim/ledger';
import type { GameState } from '../../../src/sim/state';
import { worldSignature } from '../../../src/sim/views';
import { worldOf } from '../../../src/sim/world/luna';
import { addTestCompany } from '../../helpers/companies';
import {
  beyond,
  chain,
  founded,
  haulRoad,
  HOME,
  research,
  run,
  takeSection,
} from '../../helpers/game';

const cash = (s: GameState) => balance(s.ledger, cashAccount(PLAYER));
const build = (s: GameState, from: number, to: number) =>
  applyCommand(s, { t: 'buildHaulRoad', from, to });

/** Two neighbours of one company, with the concrete for a road in the first. */
function neighbours(): { s: GameState; next: number; length: number } {
  const s = founded();
  const next = takeSection(s);
  sectionState(s, HOME)!.depot.sinteredConcrete = 200_000;
  openBooks(s, PLAYER);
  return { s, next, length: haulPoints(s, HOME, next).length };
}

describe('haul roads', () => {
  it('join two hubs, a point every quarter unit; the rules go by the straight way', () => {
    const { s, next, length } = neighbours();
    const { points } = haulPoints(s, HOME, next);
    const [from, to] = [hubDir(s, HOME), hubDir(s, next)];
    const { radius } = worldOf(s);
    expect(length).toBeCloseTo(angleBetween(from, to) * radius, 9);
    expect(length).toBeGreaterThan(20);
    expect(angleBetween(points[0]!, from)).toBeLessThan(1e-9);
    expect(angleBetween(points.at(-1)!, to)).toBeLessThan(1e-9);
    points.slice(1).forEach((p, i) => {
      expect(len(p)).toBeCloseTo(1, 9);
      expect(angleBetween(points[i]!, p) * radius).toBeLessThan(0.3);
    });
  });

  it('bend round the plots on their way, so that no building stands on one', () => {
    const s = founded();
    const { sections, plots, radius } = worldOf(s);
    for (const { id: a, neighbors } of sections) {
      for (const b of neighbors.filter((n) => n > a)) {
        const { points } = haulPoints(s, a, b);
        const onWay = plots.filter(
          (p) => p.kind !== 'hub' && (p.sectionId === a || p.sectionId === b),
        );
        const room = Math.min(
          ...onWay.flatMap((p) => points.map((q) => angleBetween(p.dir, q) * radius)),
        );
        expect(room, `between ${a} and ${b}`).toBeGreaterThan(0.6);
      }
    }
  });

  it('cost LM 300 and a tonne of concrete a unit, and an hour for five', () => {
    const { s, next, length } = neighbours();
    const home = sectionState(s, HOME)!;
    const [money, land] = [cash(s), home.landCents];
    const stock = home.depot.sinteredConcrete!;
    expect(build(s, HOME, next)).toEqual({ ok: true });
    const cents = Math.round(length * 30_000);
    const kg = Math.round(length * 1000);
    expect(money - cash(s)).toBe(cents);
    expect(home.depot.sinteredConcrete).toBe(stock - kg);
    // The road is part of the land that paid for it.
    expect(home.landCents - land).toBeGreaterThan(cents);
    expect(checkInvariants(s)).toEqual([]);
    const [a, b] = [Math.min(HOME, next), Math.max(HOME, next)];
    const id = s.haulRoads[0]!.id;
    expect(s.haulRoads).toEqual([{ id, a, b, progress: 0, workHours: length / 5 }]);
    const before = worldSignature(s);
    const hours = Math.ceil(length / 5);
    const events = run(s, hours - 1, 'coarse');
    expect(s.haulRoads[0]!.progress).toBeLessThan(1);
    expect(worldSignature(s)).toBe(before);
    events.push(...run(s, 1, 'coarse'));
    expect(s.haulRoads[0]!.progress).toBe(1);
    expect(worldSignature(s)).not.toBe(before);
    expect(events.filter((e) => e.t === 'haulRoadDone')).toEqual([
      { t: 'haulRoadDone', roadId: id, companyId: PLAYER },
    ]);
  });

  it('go on when an end is lost, and tell nobody then', () => {
    const { s, next } = neighbours();
    expect(build(s, HOME, next)).toEqual({ ok: true });
    sectionState(s, next)!.owner = 1;
    const events = run(s, 24, 'coarse');
    expect(s.haulRoads[0]!.progress).toBe(1);
    expect(events.filter((e) => e.t === 'haulRoadDone')).toEqual([]);
  });

  it('take less with cheaper building', () => {
    const { s, next, length } = neighbours();
    research(s, ['E4']);
    const money = cash(s);
    expect(build(s, HOME, next)).toEqual({ ok: true });
    expect(money - cash(s)).toBe(Math.round(length * 30_000 * 0.8));
    expect(s.haulRoads[0]!.workHours).toBeCloseTo((length / 5) * 0.8, 9);
  });

  it('go to no stranger, no far section and not twice', () => {
    const { s, next } = neighbours();
    const stranger = worldOf(s).sections[HOME]!.neighbors.find((n) => !sectionState(s, n))!;
    expect(build(s, HOME, stranger)).toEqual({ ok: false, error: 'NOT_OWNED' });
    addTestCompany(s, 1, stranger);
    expect(build(s, HOME, stranger)).toEqual({ ok: false, error: 'NOT_OWNED' });
    const far = beyond(s, next);
    ownSection(s, far, PLAYER);
    expect(build(s, HOME, far)).toEqual({ ok: false, error: 'NOT_ADJACENT' });
    expect(build(s, HOME, HOME)).toEqual({ ok: false, error: 'NOT_ADJACENT' });
    expect(build(s, HOME, 999)).toEqual({ ok: false, error: 'UNKNOWN_ID' });
    expect(build(s, HOME, next)).toEqual({ ok: true });
    expect(build(s, HOME, next)).toEqual({ ok: false, error: 'ROAD_EXISTS' });
    sectionState(s, next)!.depot.sinteredConcrete = 200_000;
    expect(build(s, next, HOME)).toEqual({ ok: false, error: 'ROAD_EXISTS' });
  });

  it('wait for the money and the concrete', () => {
    const { s, next, length } = neighbours();
    sectionState(s, HOME)!.depot.sinteredConcrete = Math.round(length * 1000) - 1;
    openBooks(s, PLAYER);
    expect(build(s, HOME, next)).toEqual({ ok: false, error: 'INSUFFICIENT_MATERIALS' });
    // The section that pays is the first one named.
    sectionState(s, next)!.depot.sinteredConcrete = 200_000;
    openBooks(s, PLAYER);
    const short = cash(s) - Math.round(length * 30_000) + 1;
    cashOut(s, PLAYER, short, { to: 'expense', line: 'other' }, 'operating');
    expect(build(s, next, HOME)).toEqual({ ok: false, error: 'INSUFFICIENT_CASH' });
    expect(s.haulRoads).toEqual([]);
    expect(checkInvariants(s)).toEqual([]);
  });
});

describe('the way between two hubs', () => {
  it('a rover crosses the finished roads of its company, a drone flies straight', () => {
    const { s, next, far } = chain();
    const path = (kind: 'rover' | 'drone') => haulPath(s, PLAYER, HOME, far, kind);
    expect(path('rover')).toBeNull();
    haulRoad(s, HOME, next);
    const second = haulRoad(s, next, far);
    second.progress = 0.9;
    expect(path('rover')).toBeNull();
    second.progress = 1;
    const legs = haulPoints(s, HOME, next).length + haulPoints(s, next, far).length;
    expect(path('rover')!.hops).toEqual([HOME, next, far]);
    expect(path('rover')!.length).toBeCloseTo(legs, 9);
    const straight = haulPoints(s, HOME, far).length;
    expect(path('drone')).toEqual({ hops: [HOME, far], length: straight });
    expect(straight).toBeLessThan(legs);
    // Losing the section in the middle cuts the road, not the air.
    sectionState(s, next)!.owner = 1;
    expect(path('rover')).toBeNull();
    expect(path('drone')).not.toBeNull();
  });

  it('a rover takes the shorter of two ways', () => {
    const { s, next } = chain();
    const { sections } = worldOf(s);
    // A third section that touches both: the detour over it is longer than the road straight across.
    const third = sections[HOME]!.neighbors.find((n) => sections[next]!.neighbors.includes(n))!;
    ownSection(s, third, PLAYER);
    haulRoad(s, HOME, third);
    haulRoad(s, third, next);
    const hops = (from: number, to: number) => haulPath(s, PLAYER, from, to, 'rover')!.hops;
    expect(hops(HOME, next)).toEqual([HOME, third, next]);
    haulRoad(s, HOME, next);
    expect(hops(HOME, next)).toEqual([HOME, next]);
    expect(hops(next, HOME)).toEqual([next, HOME]);
  });
});
