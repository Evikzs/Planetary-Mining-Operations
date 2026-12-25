import { HAUL } from '../../data/balance';
import { angleBetween, arc, type Vec3 } from '../../shared/vec3';
import { pay, shortFor } from '../build/cost';
import { hubDir, sectionState } from '../build/sections';
import { fail, OK, type CommandResult } from '../commands';
import { activeCompany, PLAYER, sectionOwner, type CompanyId } from '../companies';
import type { StepContext } from '../engine';
import { modifiersOf } from '../research/modifiers';
import { newId, type GameState } from '../state';
import { worldOf } from '../world/luna';
import type { HaulerKind, HaulRoad } from './haulers';

/** The line between the hubs of two sections, a point every half unit. */
export function haulPoints(
  state: GameState,
  a: number,
  b: number,
): { points: Vec3[]; length: number } {
  return arc(hubDir(state, a), hubDir(state, b), worldOf(state).radius, 0.5);
}

export const hubDistance = (state: GameState, a: number, b: number): number =>
  angleBetween(hubDir(state, a), hubDir(state, b)) * worldOf(state).radius;

export function roadBetween(state: GameState, x: number, y: number): HaulRoad | undefined {
  const [a, b] = [Math.min(x, y), Math.max(x, y)];
  return state.haulRoads.find((r) => r.a === a && r.b === b);
}

/** What a road between two sections costs a company, and how long it takes. */
export function haulRoadCost(
  state: GameState,
  co: CompanyId,
  a: number,
  b: number,
): { cents: number; concreteKg: number; hours: number } {
  const length = hubDistance(state, a, b);
  const { build } = modifiersOf(state, co);
  return {
    cents: Math.round(length * HAUL.roadCentsPerUnit * build),
    concreteKg: Math.round(length * HAUL.roadConcreteKgPerUnit * build),
    hours: (length / HAUL.roadUnitsPerHour) * build,
  };
}

/** Starts a road between two neighbours; `from` gives the concrete and keeps the road's value. */
export function buildHaulRoad(
  state: GameState,
  { from, to }: { from: number; to: number },
  actor: CompanyId = PLAYER,
): CommandResult {
  const company = activeCompany(state, actor);
  if (!company) return fail('NOT_FOUNDED');
  const { sections } = worldOf(state);
  if (!sections[from] || !sections[to]) return fail('UNKNOWN_ID');
  const section = sectionState(state, from);
  if (section?.owner !== actor || sectionOwner(state, to) !== actor) return fail('NOT_OWNED');
  if (!sections[from].neighbors.includes(to)) return fail('NOT_ADJACENT');
  if (roadBetween(state, from, to)) return fail('ROAD_EXISTS');
  const { cents, concreteKg, hours } = haulRoadCost(state, actor, from, to);
  const cost = { cents, materials: { sinteredConcrete: concreteKg / 1000 } };
  const short = shortFor(state, actor, section.depot, cost);
  if (short) return fail(short);
  const spent = pay(state, actor, section.depot, cost);
  section.landCents += spent;
  company.books.landCents += spent;
  state.haulRoads.push({
    id: newId(state),
    a: Math.min(from, to),
    b: Math.max(from, to),
    progress: 0,
    workHours: hours,
  });
  return OK;
}

export function advanceRoads(state: GameState, ctx: StepContext): void {
  for (const r of state.haulRoads) {
    if (r.progress === 1) continue;
    r.progress += ctx.dtMinutes / (r.workHours * 60);
    if (r.progress < 1 - 1e-9) continue;
    r.progress = 1;
    // A road between two owners waits until one company has both ends.
    const companyId = sectionOwner(state, r.a);
    if (companyId !== null && companyId === sectionOwner(state, r.b)) {
      ctx.events.push({ t: 'haulRoadDone', roadId: r.id, companyId });
    }
  }
}

export interface HaulPath {
  /** The sections it passes, first and last included. */
  hops: number[];
  length: number;
}

/** A company's way between two of its hubs: straight for a drone, over its finished roads for a rover. */
export function haulPath(
  state: GameState,
  co: CompanyId,
  from: number,
  to: number,
  kind: HaulerKind,
): HaulPath | null {
  const mine = (id: number) => sectionOwner(state, id) === co;
  if (!mine(from) || !mine(to)) return null;
  if (kind === 'drone') return { hops: [from, to], length: hubDistance(state, from, to) };
  const roads = state.haulRoads
    .filter((r) => r.progress === 1 && mine(r.a) && mine(r.b))
    .map((r) => ({ ends: [r.a, r.b] as const, length: hubDistance(state, r.a, r.b) }));
  const best = new Map<number, HaulPath>([[from, { hops: [from], length: 0 }]]);
  // A company has a handful of roads: walk them until no way gets shorter.
  for (let shorter = true; shorter;) {
    shorter = false;
    for (const { ends, length } of roads) {
      for (const [x, y] of [ends, [ends[1], ends[0]]] as const) {
        const way = best.get(x);
        if (!way || way.length + length >= (best.get(y)?.length ?? Infinity)) continue;
        best.set(y, { hops: [...way.hops, y], length: way.length + length });
        shorter = true;
      }
    }
  }
  return best.get(to) ?? null;
}
