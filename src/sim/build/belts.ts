import { BELT_CAPACITY_TPH, directBeltCost, levelOutput, MAX_WAYPOINTS } from '../../data/balance';
import { RECIPES } from '../../data/buildings';
import type { GoodId } from '../../data/goods';
import { BELT_SPEED } from '../../shared/scale';
import { arc, len, normalize, type Vec3 } from '../../shared/vec3';
import { fail, OK, type CommandError, type CommandResult } from '../commands';
import { activeCompany, buildingOwner, PLAYER, sectionOwner, type CompanyId } from '../companies';
import type { StepContext, System } from '../engine';
import { add as addKg, take, totalKg, type Inventory } from '../inventory';
import { modifiersAt } from '../research/modifiers';
import { busy, newId, type Building, type GameState } from '../state';
import { worldOf } from '../world/luna';
import { sectionAt } from '../world/sections';
import { inputTargetsKg, nominalOutputTph } from './buffers';
import { pay, shortFor } from './cost';
import { hubDir, sectionState, storageCapKg } from './sections';

export interface Batch {
  enterTick: number;
  arriveTick: number;
  goodId: GoodId;
  kg: number;
}

export interface Lane {
  batches: Batch[];
  jammed: boolean;
}

export interface Belt {
  id: number;
  buildingId: number;
  sectionId: number;
  points: Vec3[];
  length: number;
  transitTicks: number;
  out: Lane;
  in: Lane;
  /** Points the line passes on its way, set by the re-route tool. */
  waypoints?: Vec3[];
  /** The building a direct belt feeds; a belt without one runs to the depot. */
  targetId?: number;
}

export function beltCapacityKgPerTick(level: number, factor = 1): number {
  return Math.round((BELT_CAPACITY_TPH * levelOutput(level) * factor * 1000) / 60);
}

type Route = Pick<Belt, 'buildingId' | 'sectionId' | 'waypoints' | 'targetId'>;

/**
 * A belt's line, a point at least every 0.2 units: from its plot past its waypoints to the hub, or
 * to the building it feeds. The world fixes it, so saves leave it out.
 */
export function beltPath(state: GameState, belt: Route): { points: Vec3[]; length: number } {
  const { plots, radius } = worldOf(state);
  const plotOf = (id: number) => plots[state.buildings.find((b) => b.id === id)!.plotId]!.dir;
  const stops = [
    plotOf(belt.buildingId),
    ...(belt.waypoints ?? []),
    belt.targetId === undefined ? hubDir(state, belt.sectionId) : plotOf(belt.targetId),
  ];
  const points = [stops[0]!];
  let length = 0;
  for (let i = 1; i < stops.length; i++) {
    const leg = arc(stops[i - 1]!, stops[i]!, radius, 0.2);
    if (leg.length === 0) continue;
    points.push(...leg.points.slice(1));
    length += leg.length;
  }
  return { points, length };
}

const transitTicks = (length: number) => Math.max(1, Math.ceil(length / BELT_SPEED));

/** Puts up a belt from a building: to the depot, or straight to another building. */
export function createBelt(state: GameState, building: Building, targetId?: number): Belt {
  const route: Route = { buildingId: building.id, sectionId: building.sectionId };
  if (targetId !== undefined) route.targetId = targetId;
  const { points, length } = beltPath(state, route);
  const belt: Belt = {
    id: newId(state),
    ...route,
    points,
    length,
    transitTicks: transitTicks(length),
    out: { batches: [], jammed: false },
    in: { batches: [], jammed: false },
  };
  state.belts.push(belt);
  if (targetId === undefined) building.beltId = belt.id;
  return belt;
}

/** Puts a lane's batches in the depot, even past its storage cap: goods never vanish. */
function unload(state: GameState, belt: Belt, lane: Lane): void {
  const depot = sectionState(state, belt.sectionId)!.depot;
  for (const batch of lane.batches) addKg(depot, batch.goodId, batch.kg);
  lane.batches = [];
}

/** Takes belts away; the goods on them go to the depot. */
function takeDown(state: GameState, gone: (b: Belt) => boolean): void {
  for (const belt of state.belts.filter(gone)) {
    unload(state, belt, belt.out);
    unload(state, belt, belt.in);
  }
  state.belts = state.belts.filter((b) => !gone(b));
}

/** Removes a building's belt and the direct belts that start or end at it. */
export function removeBelts(state: GameState, building: Building): void {
  takeDown(state, (b) => b.buildingId === building.id || b.targetId === building.id);
  building.beltId = null;
}

/** A new recipe needs other inputs: what is on its way to the building goes back to the depot. */
export function returnInputs(state: GameState, building: Building): void {
  for (const b of state.belts) {
    if (b.targetId === building.id) unload(state, b, b.out);
    else if (b.id === building.beltId) unload(state, b, b.in);
  }
}

/** The buildings whose recipe takes a good, by section and good. */
export function takers(state: GameState): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const b of state.buildings) {
    if (b.recipeId === null) continue;
    for (const g in RECIPES[b.recipeId].inputs) {
      const key = `${b.sectionId} ${g}`;
      const ids = out.get(key);
      if (ids) ids.push(b.id);
      else out.set(key, [b.id]);
    }
  }
  return out;
}

/** Buildings that take a good this one makes and get none straight from it yet. */
export function directTargets(
  state: GameState,
  b: Building,
  goods = Object.keys(nominalOutputTph(state, b)),
  by = takers(state),
  belts = state.belts,
): number[] {
  return goods
    .flatMap((g) => by.get(`${b.sectionId} ${g}`) ?? [])
    .filter((id) => !belts.some((x) => x.buildingId === b.id && x.targetId === id));
}

/** The actor's belt, or why the actor cannot change it. */
function ownBelt(state: GameState, beltId: number, actor: CompanyId): Belt | CommandError {
  if (!activeCompany(state, actor)) return 'NOT_FOUNDED';
  const belt = state.belts.find((b) => b.id === beltId);
  if (!belt) return 'UNKNOWN_ID';
  return sectionOwner(state, belt.sectionId) === actor ? belt : 'NOT_OWNED';
}

/** Leads a belt past some points. What it carries keeps its arrival time and rides the new line. */
export function rerouteBelt(
  state: GameState,
  cmd: { beltId: number; waypoints: Vec3[] },
  actor: CompanyId = PLAYER,
): CommandResult {
  const belt = ownBelt(state, cmd.beltId, actor);
  if (typeof belt === 'string') return fail(belt);
  if (cmd.waypoints.length > MAX_WAYPOINTS) return fail('TOO_MANY_POINTS');
  const { sections } = worldOf(state);
  const waypoints = cmd.waypoints.map(normalize);
  // A broken number has no length, and lies in no section.
  if (waypoints.some((p) => !(len(p) > 0) || sectionAt(sections, p) !== belt.sectionId)) {
    return fail('OUTSIDE_SECTION');
  }
  if (waypoints.length) belt.waypoints = waypoints;
  else delete belt.waypoints;
  const { points, length } = beltPath(state, belt);
  Object.assign(belt, { points, length, transitTicks: transitTicks(length) });
  for (const batch of [...belt.out.batches, ...belt.in.batches]) {
    batch.enterTick = batch.arriveTick - belt.transitTicks;
  }
  return OK;
}

/** Links two buildings: the target gets what it takes straight from the source. */
export function buildDirectBelt(
  state: GameState,
  cmd: { buildingId: number; targetId: number },
  actor: CompanyId = PLAYER,
): CommandResult {
  if (!activeCompany(state, actor)) return fail('NOT_FOUNDED');
  const b = state.buildings.find((x) => x.id === cmd.buildingId);
  const target = state.buildings.find((x) => x.id === cmd.targetId);
  if (!b || !target) return fail('UNKNOWN_ID');
  if ([b, target].some((x) => buildingOwner(state, x) !== actor)) return fail('NOT_OWNED');
  if (!directTargets(state, b).includes(target.id)) return fail('NO_BELT_MATCH');
  const { length } = beltPath(state, { ...cmd, sectionId: b.sectionId });
  const { depot } = sectionState(state, b.sectionId)!;
  const cost = directBeltCost(length);
  const short = shortFor(state, actor, depot, cost);
  if (short) return fail(short);
  const spent = pay(state, actor, depot, cost);
  b.costCents += spent;
  b.bookCents += spent;
  createBelt(state, b, target.id);
  return OK;
}

export function removeDirectBelt(
  state: GameState,
  beltId: number,
  actor: CompanyId = PLAYER,
): CommandResult {
  const belt = ownBelt(state, beltId, actor);
  if (typeof belt === 'string') return fail(belt);
  if (belt.targetId === undefined) return fail('UNKNOWN_ID');
  takeDown(state, (b) => b === belt);
  return OK;
}

const inTransit = (lane: Lane, g: GoodId) =>
  lane.batches.reduce((sum, b) => (b.goodId === g ? sum + b.kg : sum), 0);

/** Goods sorted by amount, largest first, ties by id: deterministic. */
function largestFirst(entries: [GoodId, number][]): [GoodId, number][] {
  return entries.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}

/** Where a lane loads and unloads. */
interface Ends {
  from: Inventory;
  to: Inventory;
  /** Kg of a good the far end has room for. */
  space(g: GoodId): number;
  /** Goods that wait for the lane, most first. */
  loads(): [GoodId, number][];
}

/** From a building to the depot, which has room up to its storage cap. */
function toDepot(b: Building, depot: Inventory, capKg: number): Ends {
  return {
    from: b.output,
    to: depot,
    space: () => Math.max(0, capKg - totalKg(depot)),
    loads: () => largestFirst(Object.entries(b.output) as [GoodId, number][]),
  };
}

/** From the depot or another building to the input of `b`: what it lacks and is not under way. */
function toInput(
  b: Building,
  from: Inventory,
  targets: Partial<Record<GoodId, number>>,
  lanes: Lane[],
): Ends {
  const space = (g: GoodId) => Math.max(0, (targets[g] ?? 0) - (b.input[g] ?? 0));
  return {
    from,
    to: b.input,
    space,
    loads: () =>
      largestFirst(
        (Object.keys(targets) as GoodId[]).map((g) => [
          g,
          Math.min(from[g] ?? 0, space(g) - lanes.reduce((kg, l) => kg + inTransit(l, g), 0)),
        ]),
      ),
  };
}

/** Delivers due batches (all of them when `all`), partially where space allows. */
function deliver(lane: Lane, ends: Ends, tick: number, all: boolean): boolean {
  while (lane.batches.length) {
    const head = lane.batches[0]!;
    if (!all && head.arriveTick > tick) return false;
    const moved = Math.min(head.kg, ends.space(head.goodId));
    if (moved > 0) addKg(ends.to, head.goodId, moved);
    head.kg -= moved;
    if (head.kg > 0) return true;
    lane.batches.shift();
  }
  return false;
}

function stepLane(
  state: GameState,
  belt: Belt,
  lane: Lane,
  ends: Ends,
  cap: number,
  ctx: StepContext,
) {
  const { from, to } = ends;
  const wasJammed = lane.jammed;
  const toDepot = belt.targetId === undefined && lane === belt.out;
  lane.jammed = deliver(lane, ends, state.tick, ctx.mode === 'coarse');
  if (ctx.mode === 'fine') {
    const [load] = !lane.jammed && lane.batches.length < belt.transitTicks + 1 ? ends.loads() : [];
    if (load) {
      const kg = Math.min(cap, load[1]);
      take(from, load[0], kg);
      lane.batches.push({
        enterTick: state.tick,
        arriveTick: state.tick + belt.transitTicks,
        goodId: load[0],
        kg,
      });
    }
  } else if (!lane.jammed) {
    let budget = cap * ctx.dtMinutes;
    for (const [g, available] of ends.loads()) {
      const kg = Math.min(budget, available, ends.space(g));
      if (kg <= 0) continue;
      take(from, g, kg);
      addKg(to, g, kg);
      budget -= kg;
    }
    // A full depot leaves goods behind.
    lane.jammed = toDepot && totalKg(from) > 0 && ends.space('regolith') === 0;
  }
  // Goods that wait for room at a building are no news: it uses up what it has.
  if (toDepot && lane.jammed && !wasJammed) {
    const companyId = sectionOwner(state, belt.sectionId) ?? PLAYER;
    ctx.events.push({ t: 'beltJammed', beltId: belt.id, companyId });
  }
}

/** The lanes that bring goods to each building: from the depot, and straight from others. */
function lanesByTarget(belts: Belt[]): Map<number, Lane[]> {
  const lanes = new Map<number, Lane[]>();
  for (const b of belts) {
    const to = b.targetId ?? b.buildingId;
    const lane = b.targetId === undefined ? b.in : b.out;
    lanes.set(to, [...(lanes.get(to) ?? []), lane]);
  }
  return lanes;
}

export const beltsSystem: System = {
  id: 'belts',
  step(state, ctx) {
    const byId = new Map(state.buildings.map((b) => [b.id, b]));
    const sections = new Map(
      state.sections.map((s) => [s.id, { depot: s.depot, capKg: storageCapKg(state, s.id) }]),
    );
    const lanes = lanesByTarget(state.belts);
    const [direct, plain] = [true, false].map((d) =>
      state.belts.filter((b) => (b.targetId !== undefined) === d),
    ) as [Belt[], Belt[]];
    // Direct belts load first: the depot gets what their targets leave.
    for (const belt of [...direct, ...plain]) {
      const b = byId.get(belt.buildingId);
      if (!b || busy(b)) continue;
      const mods = modifiersAt(state, belt.sectionId);
      const cap = beltCapacityKgPerTick(b.level, mods.belts);
      const { depot, capKg } = sections.get(belt.sectionId)!;
      const fed = belt.targetId === undefined ? b : byId.get(belt.targetId)!;
      const input = (from: Inventory) =>
        toInput(fed, from, inputTargetsKg(state, fed, mods), lanes.get(fed.id)!);
      if (belt.targetId !== undefined) {
        stepLane(state, belt, belt.out, input(b.output), cap, ctx);
        continue;
      }
      stepLane(state, belt, belt.out, toDepot(b, depot, capKg), cap, ctx);
      stepLane(state, belt, belt.in, input(depot), cap, ctx);
    }
  },
};
