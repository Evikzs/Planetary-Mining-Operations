import { describe, expect, it } from 'vitest';
import { HAUL, haulerLimit } from '../../../src/data/balance';
import type { GoodId } from '../../../src/data/goods';
import { ownSection, sectionState, storageCapKg } from '../../../src/sim/build/sections';
import type { Command, CommandResult } from '../../../src/sim/commands';
import { cashAccount, companyOf, PLAYER, type CompanyId } from '../../../src/sim/companies';
import { applyCommand } from '../../../src/sim/engine';
import type { SimEvent } from '../../../src/sim/events';
import { booksBalanced, openBooks } from '../../../src/sim/finance/books';
import {
  routeIssue,
  type Hauler,
  type HaulerKind,
  type HaulRoute,
  type HaulRule,
} from '../../../src/sim/haul/haulers';
import { haulPoints } from '../../../src/sim/haul/roads';
import { checkInvariants } from '../../../src/sim/invariants';
import { balance } from '../../../src/sim/ledger';
import { slotsPerShift } from '../../../src/sim/people/jobs';
import { addWorker, SKILL_CODE } from '../../../src/sim/people/store';
import { bankrupt, returnSection, takeOverSection } from '../../../src/sim/rivals/solvency';
import type { Building, GameState } from '../../../src/sim/state';
import { buildMotionView, buildUiSnapshot, buildWorldView } from '../../../src/sim/views';
import { fromSaveFile, toSaveFile } from '../../../src/save/saveFile';
import { hashState } from '../../../src/sim/hash';
import { addTestCompany } from '../../helpers/companies';
import {
  chain,
  founded,
  freeNeighbour,
  haulRoad,
  HOME,
  research,
  run,
  staff,
  takeSection,
} from '../../helpers/game';

const GOOD: GoodId = 'ilmenite';
const stock = (s: GameState, sectionId: number, g: GoodId = GOOD) =>
  sectionState(s, sectionId)!.depot[g] ?? 0;
const put = (s: GameState, sectionId: number, kg: number, g: GoodId = GOOD) => {
  sectionState(s, sectionId)!.depot[g] = kg;
};
const cash = (s: GameState, co: CompanyId = PLAYER) => balance(s.ledger, cashAccount(co));
const garageOf = (s: GameState) => s.buildings.find((b) => b.type === 'roverGarage')!;
const send = (s: GameState, cmd: Command, co: CompanyId = PLAYER): CommandResult =>
  applyCommand(s, cmd, co);
const ok = { ok: true };

/** Buys a hauler and returns it. */
function buy(s: GameState, kind: HaulerKind = 'rover', garage: Building = garageOf(s)): Hauler {
  expect(send(s, { t: 'buyHauler', garageId: garage.id, kind })).toEqual(ok);
  return s.haulers.at(-1)!;
}

function route(
  s: GameState,
  from: number,
  to: number,
  rule: HaulRule = { kind: 'above', kg: 0 },
  haulers: Hauler[] = s.haulers,
): HaulRoute {
  expect(send(s, { t: 'setRoute', routeId: null, goodId: GOOD, from, to, rule })).toEqual(ok);
  const r = s.haulRoutes.at(-1)!;
  for (const h of haulers) {
    expect(send(s, { t: 'assignHauler', haulerId: h.id, routeId: r.id })).toEqual(ok);
  }
  return r;
}

/** Two neighbours with a haul road, `n` staffed haulers and 100 t of ilmenite at home. */
function yard(n = 1, kind: HaulerKind = 'rover') {
  const s = founded();
  const next = takeSection(s);
  haulRoad(s, HOME, next);
  const garage = garageOf(s);
  put(s, HOME, 20_000, 'machinery');
  put(s, HOME, 20_000, 'electronics');
  put(s, HOME, 100_000);
  if (kind === 'drone') research(s, ['L5']);
  openBooks(s, PLAYER);
  const haulers = Array.from({ length: n }, () => buy(s, kind));
  staff(s, garage);
  const legMinutes = Math.ceil(haulPoints(s, HOME, next).length / 0.3);
  return { s, next, garage, haulers, hauler: haulers[0]!, legMinutes };
}

const delivered = (events: SimEvent[]) =>
  events.reduce((n, e) => n + (e.t === 'haulDelivered' ? e.kg : 0), 0);

/** Runs until a hauler has come to the end of its present run; returns the events. */
function arrive(s: GameState, h: Hauler): SimEvent[] {
  return run(s, h.run!.arriveTick - s.tick);
}

describe('haulers and their garage', () => {
  it('a garage keeps two, one more a level, and hires a pilot a shift for each', () => {
    const { s, garage, hauler } = yard();
    expect([1, 2, 5].map(haulerLimit)).toEqual([2, 3, 6]);
    expect(hauler).toEqual({
      id: hauler.id,
      kind: 'rover',
      garageId: garage.id,
      routeId: null,
      at: HOME,
      run: null,
    });
    expect(slotsPerShift(s, garage)).toEqual({ technician: 1, pilot: 1 });
    buy(s);
    expect(slotsPerShift(s, garage)).toEqual({ technician: 1, pilot: 2 });
    const third: Command = { t: 'buyHauler', garageId: garage.id, kind: 'rover' };
    expect(send(s, third)).toEqual({ ok: false, error: 'GARAGE_FULL' });
    garage.level = 2;
    expect(send(s, third)).toEqual(ok);
    // A level adds a mechanic, not pilots.
    expect(slotsPerShift(s, garage)).toEqual({ technician: 2, pilot: 3 });
    expect(checkInvariants(s)).toEqual([]);
  });

  it('an idle pilot gets the new slot at once', () => {
    const { s, garage } = yard();
    const home = s.buildings.find((b) => b.type === 'crewQuarters')!.id;
    addWorker(s.people, { first: 0, last: 0, skill: SKILL_CODE.pilot, level: 1, home });
    run(s, 1);
    expect(s.people.job[s.people.count - 1]).toBe(-1);
    buy(s);
    run(s, 1);
    expect(s.people.job[s.people.count - 1]).toBe(garage.id);
  });

  it('costs LM 4,000 and 2 t of machinery, on the books with its garage', () => {
    const { s, garage } = yard();
    const [money, book] = [cash(s), garage.bookCents];
    const machinery = stock(s, HOME, 'machinery');
    buy(s);
    expect(money - cash(s)).toBe(400_000);
    expect(machinery - stock(s, HOME, 'machinery')).toBe(2_000);
    expect(garage.bookCents - book).toBeGreaterThan(400_000);
    expect(garage.costCents).toBe(garage.bookCents);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('a drone waits for L5 and draws 30 kW', () => {
    const { s, garage } = yard();
    const drone: Command = { t: 'buyHauler', garageId: garage.id, kind: 'drone' };
    expect(send(s, drone)).toEqual({ ok: false, error: 'NEEDS_RESEARCH' });
    run(s, 1);
    const before = sectionState(s, HOME)!.power.demandKw;
    research(s, ['L5']);
    const [money, electronics] = [cash(s), stock(s, HOME, 'electronics')];
    expect(send(s, drone)).toEqual(ok);
    expect(money - cash(s)).toBe(900_000);
    expect(electronics - stock(s, HOME, 'electronics')).toBe(1_000);
    run(s, 1);
    expect(sectionState(s, HOME)!.power.demandKw - before).toBeCloseTo(30, 9);
  });

  it('is refused without money, goods, a finished garage or the right to it', () => {
    const { s, garage } = yard();
    const rover: Command = { t: 'buyHauler', garageId: garage.id, kind: 'rover' };
    expect(send(s, { ...rover, garageId: 999_999 })).toEqual({ ok: false, error: 'UNKNOWN_ID' });
    const quarters = s.buildings.find((b) => b.type === 'crewQuarters')!;
    expect(send(s, { ...rover, garageId: quarters.id })).toEqual({
      ok: false,
      error: 'UNKNOWN_ID',
    });
    put(s, HOME, 1_999, 'machinery');
    expect(send(s, rover)).toEqual({ ok: false, error: 'INSUFFICIENT_MATERIALS' });
    put(s, HOME, 20_000, 'machinery');
    garage.status = 'constructing';
    expect(send(s, rover)).toEqual({ ok: false, error: 'BUSY' });
    garage.status = 'active';
    addTestCompany(s, 1, freeNeighbour(s, HOME));
    expect(send(s, rover, 1)).toEqual({ ok: false, error: 'NOT_OWNED' });
    expect(s.haulers).toHaveLength(1);
  });

  it('scrapping one gives a quarter back, puts its load in the depot and lets its pilots go', () => {
    const { s, next, garage, haulers } = yard(2);
    route(s, HOME, next);
    run(s, 1);
    expect(stock(s, HOME)).toBe(60_000);
    openBooks(s, PLAYER);
    const p = s.people;
    const pilots = () =>
      [...Array(p.count).keys()].filter((i) => p.job[i] === garage.id && p.skill[i] === 4).length;
    expect(pilots()).toBe(6);
    const money = cash(s);
    const gain = companyOf(s, PLAYER)!.books.period.revenue.other;
    expect(send(s, { t: 'scrapHauler', haulerId: haulers[0]!.id })).toEqual(ok);
    expect(cash(s) - money).toBe(100_000);
    // Scrap is no income: it comes off what the garage is worth.
    expect(companyOf(s, PLAYER)!.books.period.revenue.other).toBe(gain);
    expect(stock(s, HOME)).toBe(80_000);
    expect(s.haulers).toEqual([haulers[1]]);
    expect(pilots()).toBe(3);
    expect(checkInvariants(s)).toEqual([]);
    expect(send(s, { t: 'scrapHauler', haulerId: haulers[0]!.id })).toEqual({
      ok: false,
      error: 'UNKNOWN_ID',
    });
  });

  it('a demolished garage puts the cargo in its depot and refunds a quarter', () => {
    const { s, next, garage } = yard(2);
    route(s, HOME, next);
    run(s, 1);
    const money = cash(s);
    expect(send(s, { t: 'demolish', buildingId: garage.id })).toEqual(ok);
    expect(cash(s) - money).toBe(150_000 + 2 * 100_000);
    expect(s.haulers).toEqual([]);
    expect(stock(s, HOME)).toBe(100_000);
    expect(checkInvariants(s)).toEqual([]);
    run(s, 5);
    expect(checkInvariants(s)).toEqual([]);
  });
});

describe('a run', () => {
  it('a rover carries 20 t at bus speed and comes back', () => {
    const { s, next, hauler, legMinutes } = yard();
    const r = route(s, HOME, next);
    run(s, 1);
    expect(hauler.run).toEqual({
      hops: [HOME, next],
      departTick: s.tick,
      arriveTick: s.tick + 5 + legMinutes,
      goodId: GOOD,
      kg: 20_000,
    });
    expect(stock(s, HOME)).toBe(80_000);
    run(s, 4 + legMinutes);
    expect(stock(s, next)).toBe(0);
    const events = run(s, 1);
    expect(stock(s, next)).toBe(20_000);
    expect(r.movedKg).toBe(20_000);
    expect(events.filter((e) => e.t === 'haulDelivered')).toEqual([
      { t: 'haulDelivered', routeId: r.id, goodId: GOOD, kg: 20_000, companyId: PLAYER },
    ]);
    // Unloading takes five minutes too, then it goes back empty.
    expect(hauler).toMatchObject({
      at: next,
      run: { hops: [next, HOME], arriveTick: s.tick + 5 + legMinutes, goodId: null, kg: 0 },
    });
    arrive(s, hauler);
    expect(hauler).toMatchObject({ at: HOME, run: { hops: [HOME, next], kg: 20_000 } });
    expect(stock(s, HOME)).toBe(60_000);
  });

  it('a drone flies 3 t at four times bus speed, and needs no road', () => {
    const { s, next, hauler } = yard(1, 'drone');
    s.haulRoads = [];
    route(s, HOME, next);
    run(s, 1);
    const minutes = 5 + Math.ceil(haulPoints(s, HOME, next).length / 1.2);
    expect(hauler.run).toMatchObject({ kg: 3_000, arriveTick: s.tick + minutes });
  });

  it('L3 loads a quarter more; L2 drives a tenth faster', () => {
    const { s, next, hauler } = yard();
    research(s, ['L2', 'L3']);
    route(s, HOME, next);
    run(s, 1);
    const minutes = 5 + Math.ceil(haulPoints(s, HOME, next).length / 0.33);
    expect(hauler.run).toMatchObject({ kg: 25_000, arriveTick: s.tick + minutes });
  });

  it('a rover crosses two haul roads when that is the way', () => {
    const { s, next, far } = chain();
    haulRoad(s, HOME, next);
    haulRoad(s, next, far);
    put(s, HOME, 100_000);
    put(s, HOME, 10_000, 'machinery');
    openBooks(s, PLAYER);
    const hauler = buy(s);
    staff(s, garageOf(s));
    route(s, HOME, far);
    run(s, 1);
    expect(hauler.run!.hops).toEqual([HOME, next, far]);
    arrive(s, hauler);
    expect(stock(s, far)).toBe(20_000);
    expect(hauler.at).toBe(far);
  });

  it('a new route brings it to its source empty; without one it stays where it is', () => {
    const { s, next, hauler, legMinutes } = yard();
    put(s, next, 50_000, 'steel');
    openBooks(s, PLAYER);
    run(s, 10);
    expect(hauler).toMatchObject({ at: HOME, run: null });
    const first = route(s, HOME, next);
    run(s, 1);
    // The route goes while it is on its way: it delivers, and stands there.
    expect(send(s, { t: 'deleteRoute', routeId: first.id })).toEqual(ok);
    expect(hauler.routeId).toBeNull();
    arrive(s, hauler);
    expect(stock(s, next)).toBe(20_000);
    run(s, 60);
    expect(hauler).toMatchObject({ at: next, run: null });
    route(s, HOME, next);
    run(s, 1);
    expect(hauler.run).toEqual({
      hops: [next, HOME],
      departTick: s.tick,
      arriveTick: s.tick + 5 + legMinutes,
      goodId: null,
      kg: 0,
    });
  });

  it('counts for its route only what that route asked for', () => {
    const { s, next, hauler } = yard();
    const old = route(s, HOME, next);
    run(s, 1);
    // Another route for the same good, the other way round, while the load is out.
    const back = route(s, next, HOME);
    const events = arrive(s, hauler);
    expect(stock(s, next)).toBe(0);
    expect(hauler.run).toMatchObject({ hops: [next, HOME], goodId: GOOD, kg: 20_000 });
    expect([old.movedKg, back.movedKg, delivered(events)]).toEqual([0, 0, 0]);
    expect(delivered(arrive(s, hauler))).toBe(20_000);
    expect([old.movedKg, back.movedKg]).toEqual([0, 20_000]);
  });

  it('a load lands even in a full depot', () => {
    const { s, next, hauler } = yard();
    const cap = storageCapKg(s, next);
    put(s, next, cap, 'regolith');
    openBooks(s, PLAYER);
    route(s, HOME, next);
    run(s, 1);
    arrive(s, hauler);
    expect(stock(s, next)).toBe(20_000);
    expect(stock(s, next, 'regolith')).toBe(cap);
  });

  it('cargo under way stays on the books', () => {
    const { s, next } = yard(2);
    route(s, HOME, next);
    for (let i = 0; i < 400; i++) {
      run(s, 1);
      expect(booksBalanced(s, PLAYER)).toEqual([]);
    }
    expect(stock(s, next)).toBeGreaterThan(0);
  });
});

describe('the rule of a route', () => {
  it('"above" empties the source down to its line', () => {
    const { s, next, haulers } = yard(2);
    route(s, HOME, next, { kind: 'above', kg: 70_000 });
    run(s, 1);
    expect(haulers.map((h) => h.run?.kg)).toEqual([20_000, 10_000]);
    expect(stock(s, HOME)).toBe(70_000);
  });

  it('"above" waits for a quarter load', () => {
    const { s, next, hauler } = yard();
    const r = route(s, HOME, next, { kind: 'above', kg: 95_001 });
    run(s, 2);
    expect(hauler.run).toBeNull();
    expect(routeIssue(s, r)).toBe('NOTHING_TO_MOVE');
    put(s, HOME, 100_001);
    run(s, 1);
    expect(hauler.run!.kg).toBe(5_000);
  });

  it('"keep" fills the target to its line, loads under way included', () => {
    const { s, next, haulers } = yard(2);
    const r = route(s, HOME, next, { kind: 'keep', kg: 30_000 });
    run(s, 1);
    expect(haulers.map((h) => h.run?.kg)).toEqual([20_000, 10_000]);
    while (haulers.some((h) => h.run)) run(s, 1);
    expect(stock(s, next)).toBe(30_000);
    expect(routeIssue(s, r)).toBe('NOTHING_TO_MOVE');
    // A quarter load missing sends the next one.
    put(s, next, 25_001);
    run(s, 1);
    expect(haulers.every((h) => !h.run)).toBe(true);
    put(s, next, 25_000);
    run(s, 1);
    expect(haulers.map((h) => h.run?.kg)).toEqual([5_000, undefined]);
  });

  it('counts only its own good as under way', () => {
    const { s, next, haulers } = yard(2);
    put(s, HOME, 100_000, 'steel');
    route(s, HOME, next, { kind: 'keep', kg: 20_000 }, [haulers[0]!]);
    const steel: Command = {
      t: 'setRoute',
      routeId: null,
      goodId: 'steel',
      from: HOME,
      to: next,
      rule: { kind: 'keep', kg: 20_000 },
    };
    expect(send(s, steel)).toEqual(ok);
    const routeId = s.haulRoutes.at(-1)!.id;
    send(s, { t: 'assignHauler', haulerId: haulers[1]!.id, routeId });
    run(s, 1);
    expect(haulers.map((h) => [h.run?.goodId, h.run?.kg])).toEqual([
      [GOOD, 20_000],
      ['steel', 20_000],
    ]);
  });

  it('a small line is kept with small loads, and none sends more than the source holds', () => {
    const { s, next, hauler } = yard();
    route(s, HOME, next, { kind: 'keep', kg: 4_000 });
    put(s, next, 3_000);
    run(s, 1);
    expect(hauler.run!.kg).toBe(1_000);
    const other = yard();
    put(other.s, HOME, 6_000);
    route(other.s, HOME, other.next, { kind: 'keep', kg: 30_000 });
    run(other.s, 1);
    expect(other.hauler.run!.kg).toBe(6_000);
    expect(stock(other.s, HOME)).toBe(0);
  });
});

describe('what stops a route', () => {
  it('without a pilot on shift a hauler waits and the route says why', () => {
    const { s, next, garage, haulers } = yard(2);
    const r = route(s, HOME, next, undefined, []);
    expect(routeIssue(s, r)).toBe('NO_HAULER');
    for (const h of haulers) send(s, { t: 'assignHauler', haulerId: h.id, routeId: r.id });
    const p = s.people;
    const pilots = [...Array(p.count).keys()].filter(
      (i) => p.job[i] === garage.id && p.skill[i] === 4 && p.present[i] === 1,
    );
    expect(pilots).toHaveLength(2);
    for (const i of pilots) p.present[i] = 0;
    run(s, 1);
    expect(haulers.map((h) => h.run)).toEqual([null, null]);
    expect(routeIssue(s, r)).toBe('NO_PILOT');
    // One pilot, one hauler.
    p.present[pilots[0]!] = 1;
    run(s, 1);
    expect(haulers.map((h) => h.run !== null)).toEqual([true, false]);
    expect(routeIssue(s, r)).toBeNull();
    p.present[pilots[1]!] = 1;
    garage.strike = true;
    for (let i = 0; i < p.count; i++) if (p.job[i] === garage.id) p.morale[i] = 30;
    run(s, 1);
    expect(haulers.map((h) => h.run !== null)).toEqual([true, false]);
  });

  it('a rover without a road says so', () => {
    const { s, next, hauler } = yard();
    Object.assign(s.haulRoads[0]!, { progress: 0.5, workHours: 10 });
    const r = route(s, HOME, next);
    run(s, 1);
    expect(hauler.run).toBeNull();
    expect(routeIssue(s, r)).toBe('NO_ROAD');
    s.haulRoads[0]!.progress = 1;
    run(s, 1);
    expect(routeIssue(s, r)).toBeNull();
  });

  it('refuses routes that lead nowhere', () => {
    const { s, next } = yard();
    const set = (over: Partial<Extract<Command, { t: 'setRoute' }>>) =>
      send(s, {
        t: 'setRoute',
        routeId: null,
        goodId: GOOD,
        from: HOME,
        to: next,
        rule: { kind: 'keep', kg: 1000 },
        ...over,
      });
    const bad = { ok: false, error: 'INVALID_ROUTE' };
    expect(set({ to: HOME })).toEqual(bad);
    for (const kg of [-1, 0.5, NaN, Infinity])
      expect(set({ rule: { kind: 'above', kg } })).toEqual(bad);
    expect(set({ rule: { kind: 'keep', kg: 0 } })).toEqual(bad);
    expect(set({ goodId: 'cheese' as GoodId })).toEqual(bad);
    expect(set({ to: 999 })).toEqual({ ok: false, error: 'NOT_OWNED' });
    expect(set({ routeId: 999 })).toEqual({ ok: false, error: 'UNKNOWN_ID' });
    expect(set({ rule: { kind: 'above', kg: 0 } })).toEqual(ok);
    const r = s.haulRoutes[0]!;
    r.movedKg = 5;
    // A changed route starts its count again and keeps its haulers.
    expect(set({ routeId: r.id, goodId: 'steel' })).toEqual(ok);
    expect(s.haulRoutes).toEqual([
      {
        id: r.id,
        companyId: PLAYER,
        goodId: 'steel',
        from: HOME,
        to: next,
        rule: { kind: 'keep', kg: 1000 },
        movedKg: 0,
      },
    ]);
  });

  it('nobody orders the haulers and routes of another company about', () => {
    const { s, next, hauler } = yard();
    const r = route(s, HOME, next);
    const other = freeNeighbour(s, HOME);
    addTestCompany(s, 1, other);
    const no = { ok: false, error: 'NOT_OWNED' };
    expect(send(s, { t: 'scrapHauler', haulerId: hauler.id }, 1)).toEqual(no);
    expect(send(s, { t: 'assignHauler', haulerId: hauler.id, routeId: null }, 1)).toEqual(no);
    expect(send(s, { t: 'deleteRoute', routeId: r.id }, 1)).toEqual(no);
    const rule: HaulRule = { kind: 'above', kg: 0 };
    expect(
      send(s, { t: 'setRoute', routeId: r.id, goodId: GOOD, from: other, to: HOME, rule }, 1),
    ).toEqual(no);
    s.haulRoutes.push({ ...r, id: 777_777, companyId: 1 });
    expect(send(s, { t: 'assignHauler', haulerId: hauler.id, routeId: 777_777 })).toEqual(no);
    expect(send(s, { t: 'assignHauler', haulerId: hauler.id, routeId: 999_999 })).toEqual({
      ok: false,
      error: 'UNKNOWN_ID',
    });
    expect(send(s, { t: 'assignHauler', haulerId: 999_999, routeId: r.id })).toEqual({
      ok: false,
      error: 'UNKNOWN_ID',
    });
    expect(send(s, { t: 'deleteRoute', routeId: 999_999 })).toEqual({
      ok: false,
      error: 'UNKNOWN_ID',
    });
  });
});

describe('a section that is lost', () => {
  /** Three sections in a row, a rover with 20 t half way from the first to the last. */
  function trek() {
    const { s, next, far } = chain();
    haulRoad(s, HOME, next);
    haulRoad(s, next, far);
    addTestCompany(s, 1, freeNeighbour(s, far));
    put(s, HOME, 100_000);
    put(s, HOME, 10_000, 'machinery');
    openBooks(s, PLAYER);
    const hauler = buy(s);
    staff(s, garageOf(s));
    const r = route(s, HOME, far);
    run(s, 100);
    expect(hauler.run).toMatchObject({ kg: 20_000 });
    return { s, next, far, hauler, r };
  }

  it('at the end of the road: hauler and cargo go back to the garage, the route is gone', () => {
    const { s, far, hauler } = trek();
    const roads = s.haulRoads.length;
    takeOverSection(s, far, 1, 0);
    expect(hauler).toMatchObject({ at: HOME, run: null, routeId: null });
    expect(stock(s, HOME)).toBe(100_000);
    expect(s.haulRoutes).toEqual([]);
    expect(s.haulRoads).toHaveLength(roads);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('in the middle: the route stays and says that it has no road', () => {
    const { s, next, hauler, r } = trek();
    takeOverSection(s, next, 1, 0);
    expect(hauler).toMatchObject({ at: HOME, run: null, routeId: r.id });
    expect(stock(s, HOME)).toBe(100_000);
    expect(routeIssue(s, r)).toBe('NO_ROAD');
    expect(checkInvariants(s)).toEqual([]);
  });

  it("with the garage: the cargo goes with it, and the hauler is the new owner's", () => {
    const { s, hauler } = trek();
    takeOverSection(s, HOME, 1, 0);
    expect(hauler).toMatchObject({ at: HOME, run: null, routeId: null });
    expect(stock(s, HOME)).toBe(100_000);
    expect(s.haulRoutes).toEqual([]);
    expect(checkInvariants(s)).toEqual([]);
    expect(send(s, { t: 'scrapHauler', haulerId: hauler.id }, 1)).toEqual(ok);
  });

  it('where a hauler stands: it comes home', () => {
    const { s, far, hauler, r } = trek();
    send(s, { t: 'deleteRoute', routeId: r.id });
    arrive(s, hauler);
    expect(hauler).toMatchObject({ at: far, run: null });
    takeOverSection(s, far, 1, 0);
    expect(hauler).toMatchObject({ at: HOME, run: null });
    expect(checkInvariants(s)).toEqual([]);
  });

  it('with the garage alone: its haulers leave the routes they serve elsewhere', () => {
    const { s, next, far, hauler } = trek();
    const r = route(s, next, far);
    takeOverSection(s, HOME, 1, 0);
    expect(hauler).toMatchObject({ at: HOME, run: null, routeId: null });
    expect(s.haulRoutes).toEqual([r]);
    expect(routeIssue(s, r)).toBe('NO_HAULER');
    expect(checkInvariants(s)).toEqual([]);
  });

  it('a road that is not on the way changes nothing', () => {
    const { s, next, far, hauler } = trek();
    const other = takeSection(s, next);
    const { run: before } = structuredClone(hauler);
    takeOverSection(s, other, 1, 0);
    expect(hauler.run).toEqual(before);
    expect(hauler.run!.hops).toEqual([HOME, next, far]);
  });

  it('to nobody: garage, haulers and cargo are gone with it', () => {
    const { s } = trek();
    returnSection(s, HOME, []);
    expect(s.haulers).toEqual([]);
    expect(s.haulRoutes).toEqual([]);
    expect(checkInvariants(s)).toEqual([]);
  });
});

describe('a company that goes under', () => {
  it('sets no haulers on the road any more', () => {
    const { s, next, hauler } = yard();
    route(s, HOME, next);
    run(s, 1);
    addTestCompany(s, 1, freeNeighbour(s, next));
    s.haulRoutes.push({ ...s.haulRoutes[0]!, id: 777_777, companyId: 1 });
    bankrupt(s, 1, []);
    expect(s.haulRoutes.map((r) => r.companyId)).toEqual([PLAYER]);
    expect(hauler.routeId).toBe(s.haulRoutes[0]!.id);
    bankrupt(s, PLAYER, []);
    expect(s.haulRoutes).toEqual([]);
    expect(hauler.routeId).toBeNull();
    // The load it has goes on to where it was sent.
    arrive(s, hauler);
    expect(hauler).toMatchObject({ at: next, run: null });
    expect(stock(s, next)).toBe(20_000);
  });
});

describe('the checks of a dev build', () => {
  it('see a hauler without a garage, on strange ground, on a strange route or with half a kilo', () => {
    const wrong = (change: (y: ReturnType<typeof yard>) => void) => {
      const y = yard();
      route(y.s, HOME, y.next);
      run(y.s, 1);
      openBooks(y.s, PLAYER);
      expect(checkInvariants(y.s)).toEqual([]);
      change(y);
      return checkInvariants(y.s).join('; ');
    };
    expect(wrong(({ hauler }) => (hauler.garageId = 1))).toContain('has no garage');
    expect(wrong(({ hauler }) => (hauler.run!.hops = [HOME, 0]))).toContain('is in section 0');
    expect(wrong(({ hauler }) => (hauler.routeId = 1))).toContain('serves route 1');
    expect(wrong(({ hauler }) => (hauler.run!.kg = 0.5))).toContain('carries invalid goods: 0.5');
  });
});

describe('time and saves', () => {
  it('coarse hours deliver what fine ticks deliver', () => {
    const moved = (mode: 'fine' | 'coarse') => {
      const { s, next } = yard(2);
      put(s, HOME, 5_000_000);
      openBooks(s, PLAYER);
      route(s, HOME, next);
      return delivered(run(s, mode === 'fine' ? 5 * 1440 : 5 * 24, mode));
    };
    const [fine, coarse] = [moved('fine'), moved('coarse')];
    expect(fine).toBeGreaterThan(20 * 20_000);
    // Two haulers, a load each.
    expect(Math.abs(fine - coarse)).toBeLessThanOrEqual(2 * 20_000);
  });

  it('a coarse hour keeps the minute at which a pilot comes free', () => {
    const { s, next, hauler: waits, legMinutes } = yard();
    // Two haulers, one pilot a shift.
    const first = buy(s);
    route(s, HOME, next, { kind: 'keep', kg: 5_000 }, [first]);
    run(s, 1, 'coarse');
    route(s, HOME, next, { kind: 'above', kg: 0 }, [waits]);
    const back = first.run!.departTick + 2 * (5 + legMinutes);
    run(s, Math.ceil(back / 60), 'coarse');
    expect(first).toMatchObject({ at: HOME, run: null });
    expect(waits.run!.departTick).toBe(back + 1);
  });

  it('time away moves goods at full speed: haulage makes nothing', () => {
    const { s, next } = yard();
    route(s, HOME, next);
    const { s: away, next: there } = yard();
    route(away, HOME, there);
    run(s, 24, 'coarse');
    run(away, 24, 'coarse', 0.5);
    expect(stock(away, there)).toBe(stock(s, next));
  });

  it('a save keeps a hauler on its way', () => {
    const { s, next } = yard(2);
    route(s, HOME, next, { kind: 'keep', kg: 60_000 });
    run(s, 100);
    const loaded = fromSaveFile(toSaveFile(s, 0, false));
    if (!loaded.ok) throw new Error(loaded.error);
    run(s, 300);
    run(loaded.state, 300);
    expect(hashState(loaded.state)).toBe(hashState(s));
  });
});

describe('a rival with haulers', () => {
  it('keeps its load, its power and its routes to itself', () => {
    const { s, next } = yard();
    const home = freeNeighbour(s, HOME);
    addTestCompany(s, 1, home);
    const other = freeNeighbour(s, home);
    ownSection(s, other, 1);
    haulRoad(s, home, other);
    research(s, ['L5'], 1);
    const garage = s.buildings.find((b) => b.type === 'roverGarage' && b.sectionId === home)!;
    expect(send(s, { t: 'buyHauler', garageId: garage.id, kind: 'drone' }, 1)).toEqual(ok);
    const [drone] = s.haulers.slice(-1);
    run(s, 1);
    const kw = sectionState(s, HOME)!.power.demandKw;
    drone!.kind = 'rover';
    run(s, 1);
    // Its drone draws nothing from the player's section.
    expect(sectionState(s, HOME)!.power.demandKw).toBe(kw);
    put(s, home, 50_000);
    openBooks(s, 1);
    const rule: HaulRule = { kind: 'above', kg: 0 };
    const set: Command = {
      t: 'setRoute',
      routeId: null,
      goodId: GOOD,
      from: home,
      to: other,
      rule,
    };
    expect(send(s, set, 1)).toEqual(ok);
    const routeId = s.haulRoutes.at(-1)!.id;
    expect(send(s, { t: 'assignHauler', haulerId: drone!.id, routeId }, 1)).toEqual(ok);
    staff(s, garage);
    run(s, 1);
    expect(drone!.run).toMatchObject({ kg: 20_000 });
    expect(checkInvariants(s)).toEqual([]);
    const { haulage } = buildUiSnapshot(s);
    expect(haulage.roads.map((r) => [r.a, r.b])).toEqual([
      [Math.min(HOME, next), Math.max(HOME, next)],
    ]);
    expect(haulage.haulers).toHaveLength(1);
    expect(haulage.routes).toEqual([]);
  });
});

describe('views', () => {
  it('show the roads, haulers and routes of the player, and what can be built', () => {
    const { s, next, garage, hauler, legMinutes } = yard();
    const third = takeSection(s, next);
    const r = route(s, HOME, next);
    run(s, 1);
    const { haulage } = buildUiSnapshot(s);
    const { length } = haulPoints(s, HOME, next);
    expect(haulage.roads).toEqual([
      { id: s.haulRoads[0]!.id, a: s.haulRoads[0]!.a, b: s.haulRoads[0]!.b, hoursLeft: 0 },
    ]);
    expect(length).toBeGreaterThan(0);
    expect(haulage.haulers).toEqual([
      {
        id: hauler.id,
        kind: 'rover',
        garageId: garage.id,
        routeId: r.id,
        at: HOME,
        run: { to: next, goodId: GOOD, kg: 20_000, minutesLeft: 5 + legMinutes },
      },
    ]);
    expect(haulage.routes).toEqual([
      {
        id: r.id,
        goodId: GOOD,
        from: HOME,
        to: next,
        rule: { kind: 'above', kg: 0 },
        movedKg: 0,
        issue: null,
      },
    ]);
    const offer = haulage.offers.find(
      (o) => o.a === Math.min(next, third) && o.b === Math.max(next, third),
    )!;
    const road = haulPoints(s, next, third).length;
    expect(offer).toEqual({
      a: Math.min(next, third),
      b: Math.max(next, third),
      cents: Math.round(road * HAUL.roadCentsPerUnit),
      concreteKg: Math.round(road * HAUL.roadConcreteKgPerUnit),
      hours: road / HAUL.roadUnitsPerHour,
    });
    // Every pair of neighbours once, none that has its road.
    expect(haulage.offers.some((o) => o.a === s.haulRoads[0]!.a && o.b === s.haulRoads[0]!.b)).toBe(
      false,
    );
  });

  it("say what a hauler takes with the company's research", () => {
    const s = founded();
    expect(buildUiSnapshot(s).haulage.loadKg).toEqual({ rover: 20_000, drone: 3_000 });
    research(s, ['L3']);
    expect(buildUiSnapshot(s).haulage.loadKg).toEqual({ rover: 25_000, drone: 3_750 });
  });

  it("show every company's haul roads and haulers on the map", () => {
    const { s, next, hauler } = yard();
    route(s, HOME, next);
    run(s, 1);
    const [road] = buildWorldView(s, 1).haulRoads;
    expect(road).toMatchObject({ id: s.haulRoads[0]!.id, built: true });
    expect(road!.points).toEqual(haulPoints(s, road!.a, road!.b).points);
    expect(buildMotionView(s).hauls).toEqual([
      {
        id: hauler.id,
        kind: 'rover',
        hops: [HOME, next],
        departTick: hauler.run!.departTick,
        arriveTick: hauler.run!.arriveTick,
        goodId: GOOD,
        kg: 20_000,
      },
    ]);
  });
});
