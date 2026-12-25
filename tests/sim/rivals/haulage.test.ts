import { describe, expect, it } from 'vitest';
import type { GoodId } from '../../../src/data/goods';
import { plotOccupied } from '../../../src/sim/build/construction';
import { addBuilding, ownSection, sectionState } from '../../../src/sim/build/sections';
import type { Command } from '../../../src/sim/commands';
import { companyOf, type CompanyId } from '../../../src/sim/companies';
import { applyCommand } from '../../../src/sim/engine';
import { openBooks } from '../../../src/sim/finance/books';
import { haulRoadCost } from '../../../src/sim/haul/roads';
import { checkInvariants } from '../../../src/sim/invariants';
import { payrollCentsPerHour } from '../../../src/sim/people/payroll';
import { haulage } from '../../../src/sim/rivals/haulage';
import { view } from '../../../src/sim/rivals/options';
import type { GameState } from '../../../src/sim/state';
import { worldOf } from '../../../src/sim/world/luna';
import { haulRoad, place, research, run, staff } from '../../helpers/game';
import { charterOf, contested, decision, setCash } from '../../helpers/rivals';

const HAULS: Command['t'][] = ['buildHaulRoad', 'buyHauler', 'setRoute', 'assignHauler'];
const hauls = (s: GameState, co: CompanyId = 1) => decision(s, co, HAULS);

/** Goods for any step in every depot of a rival, and money. */
function stock(s: GameState, co: CompanyId, cents = 100_000_000): void {
  for (const sec of s.sections) {
    if (sec.owner !== co) continue;
    const goods = { sinteredConcrete: 500_000, machinery: 50_000, electronics: 10_000 };
    Object.assign(sec.depot, goods, { prefabStructures: 500_000, solarPanels: 500_000 });
  }
  openBooks(s, co);
  setCash(s, co, cents);
}

/** Rival 1 with a mine on ilmenite at home and a steel smelter in the section next door. */
function pair(plant = 32): { s: GameState; ore: number; plant: number; garageId: number } {
  const s = contested();
  const ore = charterOf(s, 1);
  ownSection(s, plant, 1);
  expect(worldOf(s).plots[place(s, 'mine', { sectionId: ore }).plotId]!.deposit!.goodId).toBe(
    'ilmenite',
  );
  expect(place(s, 'smelter', { sectionId: plant }).recipeId).toBe('steel');
  stock(s, 1);
  const garageId = s.buildings.find((b) => b.type === 'roverGarage' && b.sectionId === ore)!.id;
  return { s, ore, plant, garageId };
}

const due = (s: GameState, co: CompanyId = 1) => haulage(view(s, companyOf(s, co)!));

/** Takes every free build plot of a section. */
function fill(s: GameState, sectionId: number): void {
  for (const p of worldOf(s).plots) {
    if (p.sectionId !== sectionId || p.kind !== 'build' || plotOccupied(s, p.id)) continue;
    addBuilding(s, p, 'warehouse', 'constructing');
  }
}

/** Decisions until the rival has nothing left to do for its haulage. */
function setUp(s: GameState, co: CompanyId = 1): Command[] {
  const sent: Command[] = [];
  for (let cmds = hauls(s, co); cmds.length; cmds = hauls(s, co)) {
    expect(cmds).toHaveLength(1);
    sent.push(...cmds);
  }
  return sent;
}

describe('rival haulage', () => {
  it('a rival with ore in one section and its smelter next door builds the road, buys a rover and routes the ore', () => {
    const { s, ore, plant, garageId } = pair();
    expect(due(s)).toMatchObject([{ costCents: haulRoadCost(s, 1, ore, plant).cents }]);
    expect(hauls(s)).toEqual([{ t: 'buildHaulRoad', from: ore, to: plant }]);
    expect(hauls(s)).toEqual([{ t: 'buyHauler', garageId, kind: 'rover' }]);
    // Two days of the four tonnes an hour the smelter takes.
    const rule = { kind: 'keep', kg: 192_000 };
    expect(hauls(s)).toEqual([
      { t: 'setRoute', routeId: null, goodId: 'ilmenite', from: ore, to: plant, rule },
    ]);
    const [rover] = s.haulers;
    const [route] = s.haulRoutes;
    expect(hauls(s)).toEqual([{ t: 'assignHauler', haulerId: rover!.id, routeId: route!.id }]);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('it stops at two haulers a route', () => {
    // 55 units apart, a rover carries 76 t of the 96 t a day.
    const { s } = pair();
    setUp(s);
    const [route] = s.haulRoutes;
    expect(s.haulers.map((h) => h.routeId)).toEqual([route!.id, route!.id]);
    // Three smelters take 288 t a day, and two mines dig that: more than two rovers carry.
    place(s, 'smelter', { sectionId: route!.to });
    place(s, 'smelter', { sectionId: route!.to });
    place(s, 'mine', { sectionId: route!.from });
    expect(setUp(s).map((c) => c.t)).toEqual(['setRoute']);
    expect(s.haulers).toHaveLength(2);
  });

  it('one rover is enough where it carries the need', () => {
    // 39 units apart, a rover carries 106 t a day.
    const { s } = pair(37);
    setUp(s);
    expect(s.haulers).toHaveLength(1);
  });

  it('the line follows the refineries', () => {
    const { s, ore, plant } = pair();
    setUp(s);
    const { id } = s.haulRoutes[0]!;
    place(s, 'mine', { sectionId: ore });
    place(s, 'smelter', { sectionId: plant });
    const rule = { kind: 'keep', kg: 384_000 };
    expect(hauls(s)).toEqual([
      { t: 'setRoute', routeId: id, goodId: 'ilmenite', from: ore, to: plant, rule },
    ]);
    expect(hauls(s)).toEqual([]);
  });

  it('the garage may stand at either end', () => {
    const s = contested();
    const plant = charterOf(s, 1);
    ownSection(s, 37, 1);
    place(s, 'mine', { sectionId: 37 });
    place(s, 'smelter', { sectionId: plant });
    stock(s, 1);
    const garageId = s.buildings.find((b) => b.type === 'roverGarage' && b.sectionId === plant)!.id;
    expect(hauls(s)).toEqual([{ t: 'buildHaulRoad', from: 37, to: plant }]);
    expect(hauls(s)).toEqual([{ t: 'buyHauler', garageId, kind: 'rover' }]);
  });

  it('it buys no hauler where a pilot finds no bed', () => {
    const { s, ore, plant } = pair();
    // The mine lacks more hands than the quarters have beds, and no plot is left for more.
    fill(s, ore);
    expect(due(s).map((o) => o.cmd)).toMatchObject([{ t: 'build', type: 'roverGarage' }]);
    fill(s, plant);
    expect(due(s)).toEqual([]);
    const quarters = s.buildings.find((b) => b.sectionId === ore && b.type === 'warehouse')!;
    Object.assign(quarters, { type: 'crewQuarters', status: 'active' });
    expect(due(s).map((o) => o.cmd.t)).toEqual(['buildHaulRoad']);
  });

  it('after L5 it buys a drone when no road is up', () => {
    const { s, garageId } = pair();
    // A rover that stands idle does not fly.
    expect(applyCommand(s, { t: 'buyHauler', garageId, kind: 'rover' }, 1)).toEqual({ ok: true });
    research(s, ['L5'], 1);
    expect(hauls(s)).toEqual([{ t: 'buyHauler', garageId, kind: 'drone' }]);
    const other = pair();
    research(other.s, ['L5'], 1);
    haulRoad(other.s, other.ore, other.plant);
    expect(hauls(other.s)).toEqual([{ t: 'buyHauler', garageId: other.garageId, kind: 'rover' }]);
  });

  it("it does not haul what the refinery's own section makes", () => {
    const { s, plant } = pair(37);
    const mine = place(s, 'mine', { sectionId: plant });
    expect(worldOf(s).plots[mine.plotId]!.deposit!.goodId).toBe('ilmenite');
    expect(hauls(s)).toEqual([]);
    mine.status = 'constructing';
    expect(hauls(s)).toHaveLength(1);
  });

  it('nor what the source uses itself, nor less than a load a day', () => {
    // The mine digs 8.3 t an hour: two smelters at home leave 8 t a day.
    const { s, ore } = pair();
    place(s, 'smelter', { sectionId: ore });
    // One leaves 104 t: more than one rover carries.
    setUp(s);
    expect(s.haulers).toHaveLength(2);
    const second = pair();
    place(second.s, 'smelter', { sectionId: second.ore });
    place(second.s, 'smelter', { sectionId: second.ore });
    expect(hauls(second.s)).toEqual([]);
  });

  it('one source is enough for a refinery', () => {
    const { s, plant } = pair();
    setUp(s);
    ownSection(s, 37, 1);
    place(s, 'mine', { sectionId: 37 });
    stock(s, 1);
    expect(worldOf(s).sections[37]!.neighbors).toContain(plant);
    expect(due(s)).toEqual([]);
  });

  it('the most valuable link goes first', () => {
    const { s, ore, plant, garageId } = pair();
    s.buildings.find((b) => b.type === 'smelter')!.recipeId = 'aluminium';
    place(s, 'smelter', { sectionId: plant });
    // The second mine takes ilmenite too, the third anorthite.
    place(s, 'mine', { sectionId: ore });
    place(s, 'mine', { sectionId: ore });
    setUp(s);
    expect(s.haulRoutes.map((r) => r.goodId)).toEqual(['ilmenite']);
    // Its garage is full: the anorthite needs another.
    expect(s.haulers.map((h) => h.garageId)).toEqual([garageId, garageId]);
    expect(due(s).map((o) => o.cmd)).toMatchObject([{ t: 'build', type: 'roverGarage' }]);
  });

  it('one link at a time: the next waits until the first runs', () => {
    const { s, ore, plant } = pair();
    ownSection(s, 58, 1);
    place(s, 'smelter', { sectionId: 58 });
    place(s, 'mine', { sectionId: ore });
    stock(s, 1);
    delete sectionState(s, ore)!.depot.machinery;
    openBooks(s, 1);
    expect(hauls(s)).toEqual([{ t: 'buildHaulRoad', from: ore, to: plant }]);
    const [buy] = due(s).map((o) => o.cmd);
    expect(buy).toMatchObject({ t: 'placeOrder', goodId: 'machinery', sectionId: ore });
    expect(applyCommand(s, buy!, 1)).toEqual({ ok: true });
    expect(due(s)).toEqual([]);
    sectionState(s, ore)!.depot.machinery = 50_000;
    openBooks(s, 1);
    // A second garage, for the third rover, is a build.
    for (let i = 0; i < 6; i++) decision(s, 1, HAULS);
    expect(s.haulRoutes.map((r) => r.to)).toEqual([plant]);
    expect(due(s).map((o) => o.cmd)).toMatchObject([{ t: 'build', type: 'roverGarage' }]);
  });

  it('it leaves sections that do not touch alone', () => {
    const { neighbors } = worldOf({ seed: 42 }).sections[45]!;
    const away = worldOf({ seed: 42 }).sections.find(
      (x) => x.id !== 45 && !neighbors.includes(x.id) && x.id > 5 && x.id < 30,
    )!.id;
    const { s } = pair(away);
    research(s, ['L5'], 1);
    expect(hauls(s)).toEqual([]);
  });

  it('it hauls refined goods too: water from its plant to the farms next door', () => {
    const s = contested();
    const water = charterOf(s, 5);
    const farms = 7;
    ownSection(s, farms, 5);
    place(s, 'iceDrill', { sectionId: water });
    place(s, 'waterPlant', { sectionId: water });
    for (let i = 0; i < 4; i++) place(s, 'hydroponicsFarm', { sectionId: farms });
    stock(s, 5);
    // Four farms drink 19 t a day: less than a rover takes in one go.
    expect(hauls(s, 5)).toEqual([]);
    place(s, 'hydroponicsFarm', { sectionId: farms });
    setUp(s, 5);
    const rule = { kind: 'keep', kg: 48_000 };
    expect(s.haulRoutes).toMatchObject([
      { companyId: 5, goodId: 'potableWater', from: water, to: farms, rule },
    ]);
    // What the haulers take stays off the market, and nothing else does.
    const sells = (sectionId: number, goodId: GoodId, kg: number) => {
      sectionState(s, sectionId)!.depot[goodId] = kg;
      openBooks(s, 5);
      s.orders = [];
      // Three orders a decision, the most valuable first.
      const orders = Array.from({ length: 5 }, () => decision(s, 5, ['placeOrder'])).flat();
      return orders.some(
        (c) =>
          c.t === 'placeOrder' &&
          c.side === 'sell' &&
          c.goodId === goodId &&
          c.sectionId === sectionId,
      );
    };
    expect(sells(water, 'potableWater', 48_000)).toBe(false);
    expect(sells(water, 'potableWater', 60_000)).toBe(true);
    expect(sells(water, 'regolith', 160_000)).toBe(true);
    expect(sells(farms, 'potableWater', 60_000)).toBe(true);
  });

  it('it buys the goods a step lacks, when it can pay for the step as well', () => {
    const { s, ore, plant } = pair();
    delete sectionState(s, ore)!.depot.sinteredConcrete;
    // Nothing else to buy.
    sectionState(s, plant)!.depot.ilmenite = 200_000;
    openBooks(s, 1);
    const buys = (g: GoodId) =>
      decision(s, 1, [...HAULS, 'placeOrder']).filter(
        (c) => c.t !== 'placeOrder' || (c.side === 'buy' && c.goodId === g),
      );
    const { cents, concreteKg } = haulRoadCost(s, 1, ore, plant);
    const goods = Math.round((concreteKg * s.market.sinteredConcrete.lastCents) / 1000);
    const wages = Math.ceil(3 * 24 * payrollCentsPerHour(s, 1));
    setCash(s, 1, cents + goods + wages - 1_000);
    expect(buys('sinteredConcrete')).toEqual([]);
    setCash(s, 1, cents + goods + wages + 1_000);
    const qtyKg = Math.ceil(concreteKg / 1000) * 1000;
    expect(buys('sinteredConcrete')).toMatchObject([{ t: 'placeOrder', sectionId: ore, qtyKg }]);
    // It waits for them.
    expect(buys('sinteredConcrete')).toEqual([]);
  });

  it('without a garage in either section it builds one', () => {
    const s = contested();
    const [ore, plant] = [50, 42];
    for (const id of [ore, plant]) ownSection(s, id, 1);
    place(s, 'mine', { sectionId: ore });
    place(s, 'smelter', { sectionId: plant });
    stock(s, 1);
    const next = () => due(s).map((o) => o.cmd);
    const [build] = next();
    expect(build).toMatchObject({ t: 'build', type: 'roverGarage' });
    expect(applyCommand(s, build!, 1)).toEqual({ ok: true });
    const garage = s.buildings.at(-1)!;
    expect(garage.sectionId).toBe(ore);
    // Nothing goes on before it stands.
    expect(next()).toEqual([]);
    garage.status = 'active';
    expect(next()).toEqual([{ t: 'buildHaulRoad', from: ore, to: plant }]);
    hauls(s);
    expect(next()).toEqual([{ t: 'buyHauler', garageId: garage.id, kind: 'rover' }]);
  });

  it('the smelter lives on the ore from next door', () => {
    const { s, ore, plant, garageId } = pair();
    setUp(s);
    place(s, 'crewQuarters', { sectionId: plant });
    for (let i = 0; i < 3; i++) place(s, 'solarArray', { sectionId: plant });
    for (const b of [...s.buildings]) {
      if (b.id === garageId || b.sectionId === plant) staff(s, b);
    }
    sectionState(s, ore)!.depot.ilmenite = 500_000;
    openBooks(s, 1);
    // It trades, and builds nothing more.
    const company = companyOf(s, 1)!;
    const { archetype } = company;
    const day = () => {
      const sent: Command[] = [];
      for (let h = 0; h < 24; h++) {
        sent.push(...decision(s, 1, ['placeOrder']));
        company.archetype = null;
        run(s, 1, 'coarse');
        company.archetype = archetype;
      }
      return sent.flatMap((c) =>
        c.t === 'placeOrder' && c.side === 'buy' && c.sectionId === plant ? [c.goodId] : [],
      );
    };
    // The road takes half a day: the smelter starts on ore from the market.
    expect(day()).toContain('ilmenite');
    day();
    const [route] = s.haulRoutes;
    const before = route!.movedKg;
    // Then the rovers bring what it takes: 96 t a day, less in hours short of hands or power.
    expect([...day(), ...day(), ...day()]).not.toContain('ilmenite');
    expect(route!.movedKg - before).toBeGreaterThan(200_000);
    expect(sectionState(s, plant)!.depot.ilmenite).toBeGreaterThan(150_000);
    expect(checkInvariants(s)).toEqual([]);
  });
});
