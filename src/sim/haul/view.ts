import type { GoodId } from '../../data/goods';
import type { CompanyId } from '../companies';
import type { GameState } from '../state';
import { worldOf } from '../world/luna';
import {
  fullLoadKg,
  routeIssue,
  type HaulerKind,
  type HaulRoute,
  type RouteIssue,
} from './haulers';
import { haulRoadCost, roadBetween } from './roads';

/** A company's haul roads, haulers and routes, and the roads it could build. */
export interface HaulageView {
  roads: { id: number; a: number; b: number; hoursLeft: number }[];
  haulers: {
    id: number;
    kind: HaulerKind;
    garageId: number;
    routeId: number | null;
    at: number;
    run: { to: number; goodId: GoodId | null; kg: number; minutesLeft: number } | null;
  }[];
  routes: (Omit<HaulRoute, 'companyId'> & { issue: RouteIssue | null })[];
  /** Pairs of its sections that touch and have no road yet. */
  offers: { a: number; b: number; cents: number; concreteKg: number; hours: number }[];
  /** What a hauler takes on one trip, with the company's research. */
  loadKg: Record<HaulerKind, number>;
}

export function haulageView(state: GameState, co: CompanyId): HaulageView {
  const mine = new Set(state.sections.filter((s) => s.owner === co).map((s) => s.id));
  const garages = new Set(state.buildings.filter((b) => mine.has(b.sectionId)).map((b) => b.id));
  const { sections } = worldOf(state);
  return {
    roads: state.haulRoads
      .filter((r) => mine.has(r.a) && mine.has(r.b))
      .map(({ id, a, b, progress, workHours }) => ({
        id,
        a,
        b,
        hoursLeft: (1 - progress) * workHours,
      })),
    haulers: state.haulers
      .filter((h) => garages.has(h.garageId))
      .map(({ id, kind, garageId, routeId, at, run }) => ({
        id,
        kind,
        garageId,
        routeId,
        at,
        run: run && {
          to: run.hops.at(-1)!,
          goodId: run.goodId,
          kg: run.kg,
          minutesLeft: run.arriveTick - state.tick,
        },
      })),
    routes: state.haulRoutes
      .filter((r) => r.companyId === co)
      .map((r) => ({
        id: r.id,
        goodId: r.goodId,
        from: r.from,
        to: r.to,
        rule: { ...r.rule },
        movedKg: r.movedKg,
        issue: routeIssue(state, r),
      })),
    offers: [...mine].flatMap((a) =>
      sections[a]!.neighbors.filter((b) => b > a && mine.has(b) && !roadBetween(state, a, b)).map(
        (b) => ({ a, b, ...haulRoadCost(state, co, a, b) }),
      ),
    ),
    loadKg: { rover: fullLoadKg(state, co, 'rover'), drone: fullLoadKg(state, co, 'drone') },
  };
}
