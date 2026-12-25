import { HAUL, scrapCents } from '../../data/balance';
import { GOODS, type GoodId } from '../../data/goods';
import { ROVER_SPEED } from '../../shared/scale';
import { pay, shortFor } from '../build/cost';
import { sectionState } from '../build/sections';
import { TICKS_PER_DAY } from '../clock';
import { fail, OK, type CommandResult } from '../commands';
import { activeCompany, buildingOwner, PLAYER, sectionOwner, type CompanyId } from '../companies';
import type { System } from '../engine';
import type { SimEvent } from '../events';
import { cashIn, recognize } from '../finance/books';
import { add, take } from '../inventory';
import { presentCrew, releaseSurplus } from '../people/jobs';
import { isUnlocked, modifiersOf } from '../research/modifiers';
import { newId, type Building, type GameState } from '../state';
import { advanceRoads, haulPath, hubDistance, type HaulPath } from './roads';

export type HaulerKind = 'rover' | 'drone';

/** A road between the hubs of two neighbouring sections; a and b are section ids, a < b. */
export interface HaulRoad {
  id: number;
  a: number;
  b: number;
  /** Construction progress, 0..1. */
  progress: number;
  workHours: number;
}

/** Keep so much at the target, or move everything above so much at the source. */
export interface HaulRule {
  kind: 'keep' | 'above';
  kg: number;
}

export interface HaulRoute {
  id: number;
  companyId: CompanyId;
  goodId: GoodId;
  /** Section ids of the source and the target depot. */
  from: number;
  to: number;
  rule: HaulRule;
  /** Delivered since the route was set. */
  movedKg: number;
}

/** One trip between two depots, loaded or empty. */
export interface HaulRun {
  /** The sections it passes, first and last included. */
  hops: number[];
  departTick: number;
  arriveTick: number;
  goodId: GoodId | null;
  kg: number;
}

export interface Hauler {
  id: number;
  kind: HaulerKind;
  garageId: number;
  routeId: number | null;
  /** The section whose hub it stands at, or left last. */
  at: number;
  run: HaulRun | null;
}

/** Why a route moves nothing. */
export type RouteIssue = 'NO_HAULER' | 'NO_ROAD' | 'NO_PILOT' | 'NOTHING_TO_MOVE';

/** Haulers a garage has room for at its level. */
export const haulerLimit = (level: number): number => HAUL.perGarage + level - 1;

const fullLoadKg = (state: GameState, co: CompanyId, kind: HaulerKind): number =>
  Math.round(HAUL[kind].kg * modifiersOf(state, co).haulers);

/** Minutes of one trip, with the stop at its start. */
function tripMinutes(state: GameState, co: CompanyId, kind: HaulerKind, length: number): number {
  const speed = ROVER_SPEED * HAUL[kind].speed * modifiersOf(state, co).speed;
  return HAUL.dwellMinutes + Math.ceil(length / speed);
}

/** What one hauler brings from a section next door in a day of full loads. */
export function dailyLoadKg(
  state: GameState,
  co: CompanyId,
  kind: HaulerKind,
  from: number,
  to: number,
): number {
  const roundTrip = 2 * tripMinutes(state, co, kind, hubDistance(state, from, to));
  return (TICKS_PER_DAY / roundTrip) * fullLoadKg(state, co, kind);
}

const garageOf = (state: GameState, h: Hauler): Building =>
  state.buildings.find((b) => b.id === h.garageId)!;

/** The actor's hauler, or the failure to report. */
function ownHauler(state: GameState, id: number, actor: CompanyId): Hauler | CommandResult {
  if (!activeCompany(state, actor)) return fail('NOT_FOUNDED');
  const h = state.haulers.find((x) => x.id === id);
  if (!h) return fail('UNKNOWN_ID');
  return buildingOwner(state, garageOf(state, h)) === actor ? h : fail('NOT_OWNED');
}

/** The actor's route, or the failure to report. */
function ownRoute(state: GameState, id: number, actor: CompanyId): HaulRoute | CommandResult {
  if (!activeCompany(state, actor)) return fail('NOT_FOUNDED');
  const r = state.haulRoutes.find((x) => x.id === id);
  if (!r) return fail('UNKNOWN_ID');
  return r.companyId === actor ? r : fail('NOT_OWNED');
}

/** Buys a hauler for a garage: on the books it is a part of the garage. */
export function buyHauler(
  state: GameState,
  { garageId, kind }: { garageId: number; kind: HaulerKind },
  actor: CompanyId = PLAYER,
): CommandResult {
  if (!activeCompany(state, actor)) return fail('NOT_FOUNDED');
  const garage = state.buildings.find((b) => b.id === garageId && b.type === 'roverGarage');
  if (!garage) return fail('UNKNOWN_ID');
  if (buildingOwner(state, garage) !== actor) return fail('NOT_OWNED');
  if (garage.status === 'constructing') return fail('BUSY');
  if (kind === 'drone' && !isUnlocked(state, actor, 'haulerDrone')) return fail('NEEDS_RESEARCH');
  const parked = state.haulers.filter((h) => h.garageId === garageId).length;
  if (parked >= haulerLimit(garage.level)) return fail('GARAGE_FULL');
  const { depot } = sectionState(state, garage.sectionId)!;
  const short = shortFor(state, actor, depot, HAUL[kind]);
  if (short) return fail(short);
  const spent = pay(state, actor, depot, HAUL[kind]);
  garage.costCents += spent;
  garage.bookCents += spent;
  const at = garage.sectionId;
  state.haulers.push({ id: newId(state), kind, garageId, routeId: null, at, run: null });
  state.jobsDirty = true;
  return OK;
}

/** Ends a hauler's trip at its garage, with the load in the depot there. */
function bringHome(state: GameState, h: Hauler): void {
  h.at = garageOf(state, h).sectionId;
  if (h.run?.goodId) add(sectionState(state, h.at)!.depot, h.run.goodId, h.run.kg);
  h.run = null;
}

/** Scraps a garage's haulers, or one of them; returns what they pay back. */
export function scrapHaulers(state: GameState, garageId: number, haulerId?: number): number {
  const gone = state.haulers.filter((h) => h.garageId === garageId && h.id === (haulerId ?? h.id));
  for (const h of gone) bringHome(state, h);
  state.haulers = state.haulers.filter((h) => !gone.includes(h));
  return gone.reduce((cents, h) => cents + scrapCents(HAUL[h.kind].cents), 0);
}

export function scrapHauler(
  state: GameState,
  haulerId: number,
  actor: CompanyId = PLAYER,
): CommandResult {
  const h = ownHauler(state, haulerId, actor);
  if (!('id' in h)) return h;
  const garage = garageOf(state, h);
  const refund = scrapHaulers(state, garage.id, h.id);
  cashIn(state, actor, refund, { to: 'asset' }, 'investing');
  // What the hauler cost is part of the garage's value: the scrap comes off that first.
  const off = Math.min(refund, garage.bookCents);
  garage.bookCents -= off;
  recognize(state, actor, refund - off);
  releaseSurplus(state, garage);
  return OK;
}

/** Sets a new route, or changes one: its haulers stay, its count starts again. */
export function setRoute(
  state: GameState,
  cmd: Pick<HaulRoute, 'goodId' | 'from' | 'to' | 'rule'> & { routeId: number | null },
  actor: CompanyId = PLAYER,
): CommandResult {
  if (!activeCompany(state, actor)) return fail('NOT_FOUNDED');
  const { routeId, goodId, from, to } = cmd;
  const old = routeId === null ? null : ownRoute(state, routeId, actor);
  if (old && !('id' in old)) return old;
  if (sectionOwner(state, from) !== actor || sectionOwner(state, to) !== actor) {
    return fail('NOT_OWNED');
  }
  const { kind, kg } = cmd.rule;
  const line = Number.isSafeInteger(kg) && kg >= (kind === 'keep' ? 1 : 0);
  if (from === to || !GOODS[goodId] || !line) return fail('INVALID_ROUTE');
  const set = { goodId, from, to, rule: { kind, kg }, movedKg: 0 };
  if (old) Object.assign(old, set);
  else state.haulRoutes.push({ id: newId(state), companyId: actor, ...set });
  return OK;
}

/** Ends the routes that match; their haulers finish the trip they are on and stand still. */
export function endRoutes(state: GameState, ends: (r: HaulRoute) => boolean): void {
  const left = state.haulRoutes.filter((r) => !ends(r));
  if (left.length === state.haulRoutes.length) return;
  state.haulRoutes = left;
  for (const h of state.haulers) if (!left.some((r) => r.id === h.routeId)) h.routeId = null;
}

export function deleteRoute(
  state: GameState,
  routeId: number,
  actor: CompanyId = PLAYER,
): CommandResult {
  const route = ownRoute(state, routeId, actor);
  if (!('id' in route)) return route;
  endRoutes(state, (r) => r === route);
  return OK;
}

export function assignHauler(
  state: GameState,
  { haulerId, routeId }: { haulerId: number; routeId: number | null },
  actor: CompanyId = PLAYER,
): CommandResult {
  const h = ownHauler(state, haulerId, actor);
  if (!('id' in h)) return h;
  const route = routeId === null ? null : ownRoute(state, routeId, actor);
  if (route && !('id' in route)) return route;
  h.routeId = routeId;
  return OK;
}

/**
 * A section changes hands: haulers that stand in it, go there or pass through come home with
 * their load, its own garages' haulers stay with it, and the routes from and to it end.
 */
export function recallHaulers(state: GameState, sectionId: number): void {
  endRoutes(state, (r) => r.from === sectionId || r.to === sectionId);
  for (const h of state.haulers) {
    const lost = garageOf(state, h).sectionId === sectionId;
    if (lost) h.routeId = null;
    if (lost || h.at === sectionId || h.run?.hops.includes(sectionId)) bringHome(state, h);
  }
}

/** Pilots at work in a garage who are not out with a hauler. */
function freePilots(state: GameState, garageId: number): number {
  if (state.buildings.find((b) => b.id === garageId)!.strike) return 0;
  const out = state.haulers.filter((h) => h.garageId === garageId && h.run).length;
  return presentCrew(state, garageId).pilot - out;
}

/** What a hauler takes along from the source; 0 while the rule leaves too little for a trip. */
function loadKg(state: GameState, route: HaulRoute, kind: HaulerKind): number {
  const { goodId, from, to, rule } = route;
  const full = fullLoadKg(state, route.companyId, kind);
  const stock = (id: number) => sectionState(state, id)!.depot[goodId] ?? 0;
  let kg: number;
  let trip = full;
  if (rule.kind === 'above') {
    kg = Math.min(full, stock(from) - rule.kg);
  } else {
    let missing = rule.kg - stock(to);
    for (const { run } of state.haulers) {
      if (run?.goodId === goodId && run.hops.at(-1) === to) missing -= run.kg;
    }
    kg = Math.min(full, missing, stock(from));
    trip = Math.min(full, rule.kg);
  }
  return kg >= trip * HAUL.minLoadShare ? kg : 0;
}

/** The next trip of a hauler that stands still, or why it waits. */
function nextTrip(
  state: GameState,
  h: Hauler,
  route: HaulRoute,
): (HaulPath & { kg: number }) | RouteIssue {
  const loads = h.at === route.from;
  const to = loads ? route.to : route.from;
  const path = haulPath(state, route.companyId, h.at, to, h.kind);
  if (!path) return 'NO_ROAD';
  if (freePilots(state, h.garageId) < 1) return 'NO_PILOT';
  const kg = loads ? loadKg(state, route, h.kind) : 0;
  return loads && kg === 0 ? 'NOTHING_TO_MOVE' : { ...path, kg };
}

/** Why a route moves nothing now; null while a hauler is on its way or about to leave. */
export function routeIssue(state: GameState, route: HaulRoute): RouteIssue | null {
  const mine = state.haulers.filter((h) => h.routeId === route.id);
  if (mine.length === 0) return 'NO_HAULER';
  const waits = mine.map((h) => (h.run ? null : nextTrip(state, h, route)));
  if (waits.some((w) => typeof w !== 'string')) return null;
  // The hauler closest to leaving speaks for the route.
  return (['NOTHING_TO_MOVE', 'NO_PILOT', 'NO_ROAD'] as const).find((i) => waits.includes(i))!;
}

function land(state: GameState, h: Hauler, events: SimEvent[]): void {
  const { hops, goodId, kg } = h.run!;
  h.run = null;
  h.at = hops.at(-1)!;
  if (!goodId) return;
  // Even past the storage cap: goods never vanish.
  add(sectionState(state, h.at)!.depot, goodId, kg);
  const route = state.haulRoutes.find((r) => r.id === h.routeId);
  // A hauler that got another route on the way does not count for it yet.
  if (route?.goodId !== goodId || route.to !== h.at) return;
  route.movedKg += kg;
  events.push({ t: 'haulDelivered', routeId: route.id, goodId, kg, companyId: route.companyId });
}

/** Lands a hauler that is due and sends one that stands still; says whether it did either. */
function moveHauler(state: GameState, h: Hauler, now: number, events: SimEvent[]): boolean {
  if (h.run && h.run.arriveTick > now) return false;
  const lands = h.run !== null;
  if (lands) land(state, h, events);
  const route = state.haulRoutes.find((r) => r.id === h.routeId);
  const trip = route && nextTrip(state, h, route);
  if (!route || !trip || typeof trip === 'string') return lands;
  const { hops, length, kg } = trip;
  take(sectionState(state, route.from)!.depot, route.goodId, kg);
  const arriveTick = now + tripMinutes(state, route.companyId, h.kind, length);
  h.run = { hops, departTick: now, arriveTick, goodId: kg > 0 ? route.goodId : null, kg };
  return true;
}

export const haulageSystem: System = {
  id: 'haulage',
  step(state, ctx) {
    advanceRoads(state, ctx);
    // A coarse step goes from minute to minute, past those in which no hauler moves.
    for (let now = state.tick - ctx.dtMinutes + 1; now <= state.tick;) {
      let moved = false;
      for (const h of state.haulers) moved = moveHauler(state, h, now, ctx.events) || moved;
      now = moved ? now + 1 : Math.min(...state.haulers.map((h) => h.run?.arriveTick ?? Infinity));
    }
  },
};
