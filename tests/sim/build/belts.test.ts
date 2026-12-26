import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyCommand, createGame, step } from '../../../src/sim/engine';
import type { SimEvent } from '../../../src/sim/events';
import { beltCapacityKgPerTick, createBelt, directTargets } from '../../../src/sim/build/belts';
import { plotOccupied } from '../../../src/sim/build/construction';
import {
  addBuilding,
  hubDir,
  ownSection,
  sectionState,
  storageCapKg,
} from '../../../src/sim/build/sections';
import type { Command } from '../../../src/sim/commands';
import { PLAYER } from '../../../src/sim/companies';
import { holdings, openBooks } from '../../../src/sim/finance/books';
import { hashState } from '../../../src/sim/hash';
import { checkInvariants } from '../../../src/sim/invariants';
import { totalKg } from '../../../src/sim/inventory';
import { NEEDS } from '../../../src/sim/people/needs';
import { removeWorkerAt } from '../../../src/sim/people/store';
import type { Building, GameState } from '../../../src/sim/state';
import { buildUiSnapshot, buildWorldView, worldSignature } from '../../../src/sim/views';
import { worldOf } from '../../../src/sim/world/luna';
import { cratePositions } from '../../../src/shared/lanes';
import { angleBetween, localToDir, tangentBasis, type Vec3 } from '../../../src/shared/vec3';
import { addTestCompany } from '../../helpers/companies';
import {
  founded,
  freeNeighbour,
  HOME,
  place,
  research,
  run,
  staff,
  takeSection,
} from '../../helpers/game';
import { cash, setCash } from '../../helpers/rivals';

const world = worldOf({ seed: 42 });
const home = world.foundingSectionId;
const ilmenite = world.plots.find((p) => p.sectionId === home && p.deposit?.goodId === 'ilmenite')!;

function withMine(): { s: GameState; mine: Building } {
  const s = createGame(42, { rivals: false });
  applyCommand(s, { t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
  applyCommand(s, { t: 'build', plotId: ilmenite.id, type: 'mine' });
  const mine = s.buildings.find((b) => b.type === 'mine')!;
  mine.status = 'active';
  mine.progress = 1;
  return { s, mine };
}

const beltOf = (s: GameState, b: Building) => s.belts.find((x) => x.id === b.beltId)!;
const inTransit = (s: GameState) =>
  s.belts.reduce(
    (sum, b) => sum + [...b.out.batches, ...b.in.batches].reduce((a, x) => a + x.kg, 0),
    0,
  );
const total = (s: GameState, mine: Building) =>
  totalKg(sectionState(s, home)!.depot) + totalKg(mine.output) + totalKg(mine.input) + inTransit(s);
// Residents breathe, drink and eat from the depot; every other good is conserved.
const needsKg = (s: GameState) =>
  NEEDS.reduce((sum, n) => sum + (sectionState(s, home)!.depot[n.good] ?? 0), 0);

describe('belts', () => {
  it('building a belt building creates a belt to the hub', () => {
    const { s, mine } = withMine();
    const belt = beltOf(s, mine);
    expect(belt.length).toBeGreaterThan(0);
    expect(belt.transitTicks).toBe(Math.ceil(belt.length / 0.5));
    expect(belt.points[0]).toEqual(ilmenite.dir);
  });

  it('a batch arrives exactly transitTicks after entering', () => {
    const { s, mine } = withMine();
    mine.output = { ilmenite: 400 };
    const belt = beltOf(s, mine);
    step(s, { mode: 'fine' });
    const entered = s.tick;
    expect(belt.out.batches).toHaveLength(1);
    const before = sectionState(s, home)!.depot.ilmenite ?? 0;
    while (s.tick < entered + belt.transitTicks - 1) step(s, { mode: 'fine' });
    expect(sectionState(s, home)!.depot.ilmenite ?? 0).toBe(before);
    step(s, { mode: 'fine' });
    expect(sectionState(s, home)!.depot.ilmenite).toBe(before + 400);
  });

  it('moves at most the per-tick capacity', () => {
    const { s, mine } = withMine();
    mine.output = { ilmenite: 10_000 };
    step(s, { mode: 'fine' });
    expect(beltOf(s, mine).out.batches[0]!.kg).toBe(beltCapacityKgPerTick(1));
    expect(beltCapacityKgPerTick(1)).toBe(500);
  });

  it('jams when the depot is full and stops new entries', () => {
    const { s, mine } = withMine();
    const depot = sectionState(s, home)!.depot;
    depot.regolith = storageCapKg(s, home) - totalKg(depot);
    mine.output = { ilmenite: 1_000_000 };
    const belt = beltOf(s, mine);
    const events: SimEvent[] = [];
    for (let i = 0; i < belt.transitTicks + 20; i++) events.push(...step(s, { mode: 'fine' }));
    expect(belt.out.jammed).toBe(true);
    expect(events.filter((e) => e.t === 'beltJammed')).toHaveLength(1);
    expect(belt.out.batches.length).toBeLessThanOrEqual(belt.transitTicks + 1);
    expect(totalKg(depot)).toBe(storageCapKg(s, home));
  });

  it('conserves goods across 500 ticks: only production adds goods (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 200_000 }),
        fc.integer({ min: 0, max: 50_000 }),
        (out, inp) => {
          const { s, mine } = withMine();
          mine.output = out ? { ilmenite: out } : {};
          mine.input = inp ? { steel: inp } : {};
          const t0 = total(s, mine) - needsKg(s);
          for (let i = 0; i < 500; i++) step(s, { mode: 'fine' });
          expect(total(s, mine) - needsKg(s)).toBe(t0 + (s.stats.producedKg.ilmenite ?? 0));
        },
      ),
      { numRuns: 15 },
    );
  });

  it('coarse moves capacity×60 within one step', () => {
    const { s, mine } = withMine();
    mine.output = { ilmenite: 100_000 };
    const before = sectionState(s, home)!.depot.ilmenite ?? 0;
    step(s, { mode: 'coarse' });
    expect((sectionState(s, home)!.depot.ilmenite ?? 0) - before).toBe(30_000);
    expect(mine.output.ilmenite).toBe(70_000);
  });

  it('demolishing returns belt contents to the depot', () => {
    const { s, mine } = withMine();
    mine.output = { ilmenite: 2000 };
    for (let i = 0; i < 3; i++) step(s, { mode: 'fine' });
    const t0 = total(s, mine);
    applyCommand(s, { t: 'demolish', buildingId: mine.id });
    expect(s.belts).toHaveLength(0);
    expect(totalKg(sectionState(s, home)!.depot)).toBe(t0);
  });
});

describe('the belt tools', () => {
  const plotIn = (s: GameState, sectionId: number, kind: string) =>
    worldOf(s).plots.find(
      (p) => p.sectionId === sectionId && p.kind === kind && !plotOccupied(s, p.id),
    )!;
  const ok = { ok: true };
  const refused = (error: string) => ({ ok: false, error });
  /** A point some units east and north of the hub. */
  const at = (s: GameState, east: number, north: number): Vec3 => {
    const hub = hubDir(s, HOME);
    return localToDir(hub, tangentBasis(hub), east, north, world.radius);
  };
  const reroute = (s: GameState, b: Building, waypoints: Vec3[]) =>
    applyCommand(s, { t: 'rerouteBelt', beltId: b.beltId!, waypoints });
  const link = (s: GameState, b: Building, target: Building) =>
    applyCommand(s, { t: 'buildDirectBelt', buildingId: b.id, targetId: target.id });
  const depotOf = (s: GameState) => sectionState(s, HOME)!.depot;

  /** A mine that gives ilmenite and a smelter that makes steel of it, and nobody at work. */
  function works() {
    const s = founded();
    for (let i = s.people.count - 1; i >= 0; i--) removeWorkerAt(s.people, i);
    const mine = place(s, 'mine');
    const smelter = place(s, 'smelter');
    expect([worldOf(s).plots[mine.plotId]!.deposit!.goodId, smelter.recipeId]).toEqual([
      'ilmenite',
      'steel',
    ]);
    depotOf(s).ilmenite = 0;
    Object.assign(depotOf(s), { steel: 50_000 });
    openBooks(s, PLAYER);
    return { s, mine, smelter };
  }

  /** The same with a direct belt from the mine to the smelter. */
  function linked() {
    const w = works();
    expect(link(w.s, w.mine, w.smelter)).toEqual(ok);
    return { ...w, direct: w.s.belts.at(-1)! };
  }

  it('a re-routed belt passes its waypoints in order and takes the time of its new length', () => {
    const { s, mine } = works();
    const belt = beltOf(s, mine);
    const [first, last] = [belt.points[0]!, belt.points.at(-1)!];
    const way = [at(s, -6, 4), at(s, 5, 6), at(s, 3, -5)];
    expect(reroute(s, mine, way)).toEqual(ok);
    expect(belt.waypoints).toHaveLength(3);
    const stops = [first, ...way, last];
    const places = stops.map((p) => belt.points.findIndex((x) => angleBetween(x, p) < 1e-12));
    expect(places[0]).toBe(0);
    expect(places.at(-1)).toBe(belt.points.length - 1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(new Set(places).size).toBe(5);
    const length = stops
      .slice(1)
      .reduce((sum, p, i) => sum + angleBetween(stops[i]!, p) * world.radius, 0);
    expect(belt.length).toBeCloseTo(length, 9);
    expect(belt.transitTicks).toBe(Math.ceil(length / 0.5));
    for (let i = 1; i < belt.points.length; i++) {
      expect(angleBetween(belt.points[i - 1]!, belt.points[i]!)).toBeGreaterThan(0);
    }
    // The same point twice adds nothing.
    reroute(s, mine, [way[0]!, way[0]!]);
    const once = beltOf(s, mine).points;
    reroute(s, mine, [way[0]!]);
    expect(beltOf(s, mine).points).toEqual(once);
  });

  it('no waypoints: the straight line again', () => {
    const { s, mine } = works();
    const before = structuredClone(beltOf(s, mine));
    reroute(s, mine, [at(s, -6, 4)]);
    expect(beltOf(s, mine)).not.toEqual(before);
    expect(reroute(s, mine, [])).toEqual(ok);
    expect(beltOf(s, mine)).toEqual(before);
  });

  it('goods on the belt keep their arrival time', () => {
    const { s, mine, smelter } = works();
    smelter.input = { ilmenite: 8000 }; // it takes no more
    const belt = beltOf(s, mine);
    mine.output = { ilmenite: 400 };
    run(s, 3);
    const { arriveTick } = belt.out.batches[0]!;
    reroute(s, mine, [at(s, -8, 8), at(s, 8, 8)]);
    mine.output = { ilmenite: 300 };
    run(s, 1);
    expect(belt.out.batches.map((b) => b.arriveTick)).toEqual([
      arriveTick,
      s.tick + belt.transitTicks,
    ]);
    // They ride the new line from where they reach its end in time.
    const lane = { ...belt.out };
    const ahead = cratePositions(lane, s.tick, belt.transitTicks, belt.length, 0.5)[0]!;
    const speed = belt.length / belt.transitTicks;
    expect((belt.length - ahead) / speed).toBeCloseTo(arriveTick - s.tick, 9);
    run(s, arriveTick - s.tick - 1);
    expect(depotOf(s).ilmenite).toBe(0);
    run(s, 1);
    expect(depotOf(s).ilmenite).toBe(400);
    run(s, belt.out.batches[0]!.arriveTick - s.tick);
    expect(depotOf(s).ilmenite).toBe(700);
  });

  it('a waypoint outside the section, a fifth one or a broken number is refused', () => {
    const { s, mine } = works();
    const before = hashState(s);
    const next = worldOf(s).sections[worldOf(s).sections[HOME]!.neighbors[0]!]!.center;
    for (const bad of [next, [NaN, 0, 0], [0, 0, 0], [1, Infinity, 0]] as Vec3[]) {
      expect(reroute(s, mine, [at(s, 2, 2), bad])).toEqual(refused('OUTSIDE_SECTION'));
    }
    const five = [1, 2, 3, 4, 5].map((n) => at(s, n, n));
    expect(reroute(s, mine, five)).toEqual(refused('TOO_MANY_POINTS'));
    expect(hashState(s)).toBe(before);
    expect(reroute(s, mine, five.slice(1))).toEqual(ok);
    // A broken number is no point of the first section either.
    ownSection(s, 0, PLAYER);
    const first = place(s, 'smelter', { sectionId: 0 });
    expect(reroute(s, first, [[NaN, 0, 0]])).toEqual(refused('OUTSIDE_SECTION'));
  });

  it('a direct belt feeds the target first and the depot gets the rest', () => {
    const { s, mine, smelter, direct } = linked();
    expect(direct).toMatchObject({ buildingId: mine.id, targetId: smelter.id, sectionId: HOME });
    const plots = worldOf(s).plots;
    expect(direct.points[0]).toEqual(plots[mine.plotId]!.dir);
    expect(direct.points.at(-1)).toEqual(plots[smelter.plotId]!.dir);
    mine.output = { ilmenite: 900 };
    run(s, 1);
    expect(direct.out.batches.map((b) => b.kg)).toEqual([500]);
    expect(beltOf(s, mine).out.batches.map((b) => b.kg)).toEqual([400]);
    run(s, direct.transitTicks);
    expect(smelter.input).toEqual({ ilmenite: 500 });
    // A full target leaves all of it to the depot.
    smelter.input = { ilmenite: 8000 };
    mine.output = { ilmenite: 300 };
    run(s, 1);
    expect(direct.out.batches).toEqual([]);
    expect(beltOf(s, mine).out.batches.at(-1)!.kg).toBe(300);
  });

  it('a direct belt stands still while its source is upgraded', () => {
    const { s, mine, smelter, direct } = linked();
    mine.output = { ilmenite: 900 };
    mine.status = 'upgrading';
    mine.workHours = 1;
    mine.progress = 0;
    run(s, 59);
    expect([direct.out.batches, mine.output]).toEqual([[], { ilmenite: 900 }]);
    run(s, 1 + direct.transitTicks);
    expect(smelter.input.ilmenite).toBeGreaterThan(0);
  });

  it('nor does it carry what the target does not take', () => {
    const { s, mine, smelter, direct } = linked();
    applyCommand(s, { t: 'setRecipe', buildingId: smelter.id, recipeId: 'glass' });
    mine.output = { ilmenite: 900 };
    run(s, 1);
    expect(direct.out.batches).toEqual([]);
    // It carries again when the recipe takes the goods again.
    applyCommand(s, { t: 'setRecipe', buildingId: smelter.id, recipeId: 'titaniumAlloy' });
    run(s, 1);
    expect(direct.out.batches).toHaveLength(1);
  });

  it('an hour at a time, the target gets its two hours of input and the depot the rest', () => {
    const { s, mine, smelter, direct } = linked();
    mine.output = { ilmenite: 11_000 };
    run(s, 1, 'coarse');
    expect(smelter.input).toEqual({ ilmenite: 8000 });
    expect(depotOf(s).ilmenite).toBe(3000);
    expect([direct.out, beltOf(s, mine).out]).toEqual([
      { batches: [], jammed: false },
      { batches: [], jammed: false },
    ]);
  });

  it('a full depot jams the depot belt, not the direct one', () => {
    const { s, mine, smelter, direct } = linked();
    depotOf(s).regolith = storageCapKg(s, HOME) - totalKg(depotOf(s));
    mine.output = { ilmenite: 20_000 };
    for (const mode of ['fine', 'coarse'] as const) {
      smelter.input = { ilmenite: 7000 };
      const events = run(s, mode === 'fine' ? beltOf(s, mine).transitTicks + 2 : 1, mode);
      const jams = events.flatMap((e) => (e.t === 'beltJammed' ? [e.beltId] : []));
      expect(jams).toEqual(mode === 'fine' ? [mine.beltId] : []);
      expect([direct.out.jammed, beltOf(s, mine).out.jammed]).toEqual([false, true]);
      while (s.tick % 60 > 0) run(s, 1);
    }
    expect(smelter.input).toEqual({ ilmenite: 8000 });
  });

  it('goods that wait for room at a building are no jam', () => {
    const { s, mine, smelter, direct } = linked();
    smelter.input = { ilmenite: 7400 };
    mine.output = { ilmenite: 300 };
    depotOf(s).ilmenite = 300;
    const fromDepot = beltOf(s, smelter);
    run(s, 1);
    // Two nodes lower what the smelter keeps while the goods are on their way.
    research(s, ['P5', 'P8']);
    const events = run(s, Math.max(direct.transitTicks, fromDepot.transitTicks) + 1);
    expect([direct.out.batches, fromDepot.in.batches].map((b) => b.length)).toEqual([1, 1]);
    expect(events.filter((e) => e.t === 'beltJammed')).toEqual([]);
  });

  it('target stock, its depot belt and its direct belts together never pass two hours of input', () => {
    const { s, mine, smelter, direct } = linked();
    // A second source, and the depot is full of the same ore.
    const drill = place(s, 'mine');
    const other = createBelt(s, drill, smelter.id);
    depotOf(s).ilmenite = 500_000;
    openBooks(s, PLAYER);
    let most = 0;
    for (let i = 0; i < 60; i++) {
      mine.output = { ilmenite: 5000 };
      drill.output = { ilmenite: 5000 };
      run(s, 1);
      const lanes = [direct.out, other.out, beltOf(s, smelter).in];
      const under = lanes.flatMap((l) => l.batches).reduce((n, b) => n + b.kg, 0);
      most = Math.max(most, under + (smelter.input.ilmenite ?? 0));
    }
    expect(most).toBe(8000);
    expect(smelter.input).toEqual({ ilmenite: 8000 });
  });

  it('better belts widen both', () => {
    const { s, mine, direct } = linked();
    research(s, ['L1']);
    mine.output = { ilmenite: 5000 };
    run(s, 1);
    expect(direct.out.batches[0]!.kg).toBe(575);
    expect(beltOf(s, mine).out.batches[0]!.kg).toBe(575);
  });

  it('it costs LM 2,000 and a tonne of steel for five units, and books on the source', () => {
    const { s, mine, smelter } = works();
    const [money, steel] = [cash(s, PLAYER), depotOf(s).steel!];
    const { costCents, bookCents } = mine;
    expect(link(s, mine, smelter)).toEqual(ok);
    const { length } = s.belts.at(-1)!;
    expect(length).toBeGreaterThan(1);
    expect(money - cash(s, PLAYER)).toBe(200_000);
    expect(steel - depotOf(s).steel!).toBe(Math.round(200 * length));
    expect(mine.costCents - costCents).toBeGreaterThan(200_000);
    expect(mine.bookCents - bookCents).toBe(mine.costCents - costCents);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('a building can feed those in its section that take what it makes, once each', () => {
    const { s, mine, smelter } = works();
    const air = place(s, 'airPlant'); // oxygen from ilmenite
    const farm = place(s, 'hydroponicsFarm');
    const far = takeSection(s);
    const abroad = addBuilding(s, plotIn(s, far, 'build'), 'smelter', 'active');
    expect(directTargets(s, mine)).toEqual([smelter.id, air.id]);
    expect(directTargets(s, smelter)).toEqual([]);
    for (const other of [farm, abroad, mine]) {
      expect(link(s, mine, other)).toEqual(refused('NO_BELT_MATCH'));
    }
    expect(link(s, smelter, mine)).toEqual(refused('NO_BELT_MATCH'));
    expect(link(s, mine, smelter)).toEqual(ok);
    expect(directTargets(s, mine)).toEqual([air.id]);
    expect(link(s, mine, smelter)).toEqual(refused('NO_BELT_MATCH'));
    expect(link(s, mine, air)).toEqual(ok);
    const view = buildUiSnapshot(s).buildings.find((b) => b.id === mine.id)!;
    reroute(s, mine, [at(s, 2, 2)]);
    expect(view.belts.map((b) => b.targetId)).toEqual([null, smelter.id, air.id]);
    expect(view.beltTargets).toEqual([]);
    const after = buildUiSnapshot(s).buildings.find((b) => b.id === mine.id)!;
    expect(after.belts[0]).toEqual({ id: mine.beltId, targetId: null, waypoints: 1 });
  });

  it('needs the money, the steel, and buildings of your own', () => {
    const { s, mine, smelter } = works();
    const { steel } = depotOf(s);
    depotOf(s).steel = 0;
    expect(link(s, mine, smelter)).toEqual(refused('INSUFFICIENT_MATERIALS'));
    depotOf(s).steel = steel!;
    setCash(s, PLAYER, 199_999);
    expect(link(s, mine, smelter)).toEqual(refused('INSUFFICIENT_CASH'));
    expect(s.belts.every((b) => b.targetId === undefined)).toBe(true);

    addTestCompany(s, 1, freeNeighbour(s, HOME));
    const cmds: Command[] = [
      { t: 'rerouteBelt', beltId: mine.beltId!, waypoints: [] },
      { t: 'buildDirectBelt', buildingId: mine.id, targetId: smelter.id },
      { t: 'removeDirectBelt', beltId: mine.beltId! },
    ];
    for (const cmd of cmds) expect(applyCommand(s, cmd, 1)).toEqual(refused('NOT_OWNED'));
    // A depot belt stays: it is no direct belt.
    expect(applyCommand(s, cmds[2]!)).toEqual(refused('UNKNOWN_ID'));
    expect(applyCommand(s, { ...cmds[0]!, beltId: 1e6 } as Command)).toEqual(refused('UNKNOWN_ID'));
    expect(applyCommand(s, { ...cmds[1]!, targetId: 1e6 } as Command)).toEqual(
      refused('UNKNOWN_ID'),
    );
    const early = createGame(42, { rivals: false });
    for (const cmd of cmds) expect(applyCommand(early, cmd)).toEqual(refused('NOT_FOUNDED'));
  });

  it('removing it, either building or the recipe puts its goods in the depot', () => {
    const ends: Record<string, (w: ReturnType<typeof linked>) => Command> = {
      belt: ({ direct }) => ({ t: 'removeDirectBelt', beltId: direct.id }),
      source: ({ mine }) => ({ t: 'demolish', buildingId: mine.id }),
      target: ({ smelter }) => ({ t: 'demolish', buildingId: smelter.id }),
      recipe: ({ smelter }) => ({ t: 'setRecipe', buildingId: smelter.id, recipeId: 'glass' }),
    };
    for (const [end, cmd] of Object.entries(ends)) {
      const w = linked();
      w.mine.output = { ilmenite: 1500 };
      openBooks(w.s, PLAYER);
      run(w.s, 2);
      expect(w.direct.out.batches).toHaveLength(2);
      const all = holdings(w.s, PLAYER).ilmenite;
      expect(applyCommand(w.s, cmd(w))).toEqual(ok);
      expect(w.s.belts.includes(w.direct)).toBe(end === 'recipe');
      expect(w.direct.out.batches).toEqual([]);
      expect(depotOf(w.s).ilmenite).toBeGreaterThanOrEqual(1000);
      expect(holdings(w.s, PLAYER).ilmenite).toBe(all);
      expect(checkInvariants(w.s)).toEqual([]);
    }
  });

  it('the page draws each change of a line', () => {
    const { s, mine, smelter } = works();
    const air = place(s, 'airPlant');
    const seen = new Set([worldSignature(s)]);
    const change = (cmd: Command) => {
      expect(applyCommand(s, cmd)).toEqual(ok);
      seen.add(worldSignature(s));
    };
    change({ t: 'rerouteBelt', beltId: mine.beltId!, waypoints: [at(s, 2, 3)] });
    change({ t: 'rerouteBelt', beltId: mine.beltId!, waypoints: [at(s, 3, 2)] });
    change({ t: 'buildDirectBelt', buildingId: mine.id, targetId: smelter.id });
    const first = s.belts.at(-1)!.id;
    change({ t: 'buildDirectBelt', buildingId: mine.id, targetId: air.id });
    change({ t: 'removeDirectBelt', beltId: first });
    expect(seen.size).toBe(6);
    // One link in place of another, both before the page looks again.
    applyCommand(s, { t: 'removeDirectBelt', beltId: s.belts.at(-1)!.id });
    change({ t: 'buildDirectBelt', buildingId: mine.id, targetId: smelter.id });
    expect(seen.size).toBe(7);
    const line = buildWorldView(s, 1).belts.find((b) => b.id === mine.beltId)!;
    expect(line).toMatchObject({ length: beltOf(s, mine).length, points: beltOf(s, mine).points });
  });

  it('no kilogram is lost under random links, lines, recipes and hours', () => {
    const point = fc.tuple(fc.integer({ min: -9, max: 9 }), fc.integer({ min: -9, max: 9 }));
    const act = fc.oneof(
      fc.record({ t: fc.constant('line' as const), way: fc.array(point, { maxLength: 4 }) }),
      fc.record({ t: fc.constantFrom('link', 'cut', 'glass', 'steel', 'hour' as const) }),
    );
    fc.assert(
      fc.property(
        fc.array(fc.tuple(act, fc.integer({ min: 1, max: 25 })), { minLength: 3, maxLength: 12 }),
        fc.integer({ min: 0, max: 60_000 }),
        (acts, out) => {
          const { s, mine, smelter } = works();
          staff(s, mine);
          staff(s, smelter);
          mine.output = { ilmenite: out };
          openBooks(s, PLAYER);
          for (const [a, ticks] of acts) {
            const direct = s.belts.find((b) => b.targetId !== undefined);
            if (a.t === 'line') {
              const belt = direct ?? beltOf(s, mine);
              const waypoints = a.way.map(([x, y]) => at(s, x, y));
              applyCommand(s, { t: 'rerouteBelt', beltId: belt.id, waypoints });
            } else if (a.t === 'link') link(s, mine, smelter);
            else if (a.t === 'cut' && direct) {
              applyCommand(s, { t: 'removeDirectBelt', beltId: direct.id });
            } else if (a.t === 'glass' || a.t === 'steel') {
              applyCommand(s, { t: 'setRecipe', buildingId: smelter.id, recipeId: a.t });
            }
            run(s, ticks);
            if (a.t === 'hour') {
              while (s.tick % 60 > 0) run(s, 1);
              run(s, 1, 'coarse');
            }
            expect(checkInvariants(s)).toEqual([]);
          }
        },
      ),
      { numRuns: 25 },
    );
  });
});

describe('cratePositions', () => {
  it('is monotonic, within [0,length] and respects jam spacing', () => {
    const lane = { batches: [0, 1, 2, 3, 4].map((t) => ({ enterTick: t })), jammed: true };
    const pos = cratePositions(lane, 50, 10, 5, 0.5);
    for (const p of pos) {
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(5);
    }
    for (let i = 1; i < pos.length; i++)
      expect(pos[i - 1]! - pos[i]!).toBeGreaterThanOrEqual(0.5 - 1e-9);
    expect(pos[0]).toBe(5);
  });

  it('places a fresh batch along the belt by elapsed time', () => {
    const pos = cratePositions({ batches: [{ enterTick: 10 }], jammed: false }, 15, 10, 5, 0.5);
    expect(pos[0]).toBeCloseTo(2.5, 9);
  });
});
