import { BELT_CAPACITY_TPH, levelOutput } from '../../data/balance';
import type { GoodId } from '../../data/goods';
import { BELT_SPEED } from '../../shared/scale';
import { add, scale, angleBetween, type Vec3 } from '../../shared/vec3';
import type { StepContext, System } from '../engine';
import { add as addKg, take, totalKg, type Inventory } from '../inventory';
import { newId, type Building, type GameState } from '../state';
import { worldOf } from '../world/luna';
import { inputTargetsKg } from './buffers';
import { hubDir, sectionState, storageCapKg } from './sections';
import { PLAYER } from '../companies';
import { modifiersAt, type Modifiers } from '../research/modifiers';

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

function slerp(a: Vec3, b: Vec3, t: number): Vec3 {
  const theta = angleBetween(a, b);
  if (theta < 1e-12) return a;
  const s = Math.sin(theta);
  return add(scale(a, Math.sin((1 - t) * theta) / s), scale(b, Math.sin(t * theta) / s));
}

/** A belt's line from its plot to the hub, a point every 0.2 units: the world fixes it, so saves leave it out. */
export function beltPoints(
  state: GameState,
  b: Pick<Building, 'plotId' | 'sectionId'>,
): { points: Vec3[]; length: number } {
  const world = worldOf(state);
  const from = world.plots[b.plotId]!.dir;
  const to = hubDir(state, b.sectionId);
  const length = angleBetween(from, to) * world.radius;
  const n = Math.max(1, Math.ceil(length / 0.2));
  const points = Array.from({ length: n + 1 }, (_, i) =>
    i === 0 ? from : i === n ? to : slerp(from, to, i / n),
  );
  return { points, length };
}

export function createBelt(state: GameState, building: Building): Belt {
  const { points, length } = beltPoints(state, building);
  const belt: Belt = {
    id: newId(state),
    buildingId: building.id,
    sectionId: building.sectionId,
    points,
    length,
    transitTicks: Math.max(1, Math.ceil(length / BELT_SPEED)),
    out: { batches: [], jammed: false },
    in: { batches: [], jammed: false },
  };
  state.belts.push(belt);
  building.beltId = belt.id;
  return belt;
}

/** Puts a lane's batches in the depot, even past its storage cap: goods never vanish. */
function unload(state: GameState, belt: Belt, lane: Lane): void {
  const depot = sectionState(state, belt.sectionId)!.depot;
  for (const batch of lane.batches) addKg(depot, batch.goodId, batch.kg);
  lane.batches = [];
}

/** Removes a building's belt; the goods on it go back to the depot. */
export function removeBelt(state: GameState, building: Building): void {
  const belt = state.belts.find((b) => b.id === building.beltId);
  if (!belt) return;
  unload(state, belt, belt.out);
  unload(state, belt, belt.in);
  state.belts = state.belts.filter((b) => b.id !== belt.id);
  building.beltId = null;
}

/** A new recipe needs other inputs: what the in-lane carries goes back to the depot. */
export function returnInputs(state: GameState, building: Building): void {
  const belt = state.belts.find((b) => b.id === building.beltId);
  if (belt) unload(state, belt, belt.in);
}

const inTransit = (lane: Lane, g: GoodId) =>
  lane.batches.reduce((sum, b) => (b.goodId === g ? sum + b.kg : sum), 0);

/** Goods sorted by amount, largest first, ties by id: deterministic. */
function largestFirst(entries: [GoodId, number][]): [GoodId, number][] {
  return entries.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}

interface Ends {
  space(g: GoodId): number;
  put(g: GoodId, kg: number): void;
}

function ends(
  state: GameState,
  belt: Belt,
  b: Building,
  lane: 'out' | 'in',
  mods: Modifiers,
): Ends {
  const depot = sectionState(state, belt.sectionId)!.depot;
  if (lane === 'out') {
    return {
      space: () => Math.max(0, storageCapKg(state, belt.sectionId) - totalKg(depot)),
      put: (g, kg) => addKg(depot, g, kg),
    };
  }
  const targets = inputTargetsKg(state, b, mods);
  return {
    space: (g) => Math.max(0, (targets[g] ?? 0) - (b.input[g] ?? 0)),
    put: (g, kg) => addKg(b.input, g, kg),
  };
}

/** Delivers due batches (all of them when `all`), partially where space allows. */
function deliver(lane: Lane, dest: Ends, tick: number, all: boolean): boolean {
  while (lane.batches.length) {
    const head = lane.batches[0]!;
    if (!all && head.arriveTick > tick) return false;
    const moved = Math.min(head.kg, dest.space(head.goodId));
    if (moved > 0) dest.put(head.goodId, moved);
    head.kg -= moved;
    if (head.kg > 0) return true;
    lane.batches.shift();
  }
  return false;
}

/** What a lane should load next: [good, kg available to send]. */
function nextLoad(
  state: GameState,
  belt: Belt,
  b: Building,
  lane: 'out' | 'in',
  mods: Modifiers,
): [GoodId, number][] {
  if (lane === 'out') return largestFirst(Object.entries(b.output) as [GoodId, number][]);
  const depot = sectionState(state, belt.sectionId)!.depot;
  const targets = inputTargetsKg(state, b, mods);
  return largestFirst(
    (Object.entries(targets) as [GoodId, number][]).map(([g, target]) => [
      g,
      Math.min(depot[g] ?? 0, Math.max(0, target - (b.input[g] ?? 0) - inTransit(belt.in, g))),
    ]),
  );
}

function source(state: GameState, belt: Belt, b: Building, lane: 'out' | 'in'): Inventory {
  return lane === 'out' ? b.output : sectionState(state, belt.sectionId)!.depot;
}

function stepLane(
  state: GameState,
  belt: Belt,
  b: Building,
  lane: 'out' | 'in',
  ctx: StepContext,
  mods: Modifiers,
) {
  const l = belt[lane];
  const dest = ends(state, belt, b, lane, mods);
  const wasJammed = l.jammed;
  const cap = beltCapacityKgPerTick(b.level, mods.belts);
  if (ctx.mode === 'fine') {
    l.jammed = deliver(l, dest, state.tick, false);
    if (!l.jammed && l.batches.length < belt.transitTicks + 1) {
      const [load] = nextLoad(state, belt, b, lane, mods);
      if (load) {
        const kg = Math.min(cap, load[1]);
        take(source(state, belt, b, lane), load[0], kg);
        l.batches.push({
          enterTick: state.tick,
          arriveTick: state.tick + belt.transitTicks,
          goodId: load[0],
          kg,
        });
      }
    }
  } else {
    l.jammed = deliver(l, dest, state.tick, true);
    let budget = cap * ctx.dtMinutes;
    if (!l.jammed) {
      for (const [g, available] of nextLoad(state, belt, b, lane, mods)) {
        const kg = Math.min(budget, available, dest.space(g));
        if (kg <= 0) continue;
        take(source(state, belt, b, lane), g, kg);
        dest.put(g, kg);
        budget -= kg;
      }
      l.jammed = lane === 'out' && totalKg(b.output) > 0 && dest.space('regolith') === 0;
    }
  }
  if (l.jammed && !wasJammed) {
    const companyId = sectionState(state, belt.sectionId)?.owner ?? PLAYER;
    ctx.events.push({ t: 'beltJammed', beltId: belt.id, companyId });
  }
}

export const beltsSystem: System = {
  id: 'belts',
  step(state, ctx) {
    const byId = new Map(state.buildings.map((b) => [b.id, b]));
    for (const belt of state.belts) {
      const b = byId.get(belt.buildingId);
      if (!b || b.status === 'constructing' || b.status === 'upgrading') continue;
      const mods = modifiersAt(state, belt.sectionId);
      stepLane(state, belt, b, 'out', ctx, mods);
      stepLane(state, belt, b, 'in', ctx, mods);
    }
  },
};
