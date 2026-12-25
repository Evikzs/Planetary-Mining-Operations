import { scaledCost } from '../../data/balance';
import {
  BUILDINGS,
  type BuildingDef,
  type BuildingTypeId,
  type RecipeId,
} from '../../data/buildings';
import { ARCHETYPES, type ArchetypeWeights } from '../../data/companies';
import type { GoodId } from '../../data/goods';
import type { Command } from '../commands';
import { cashAccount, type CompanyState } from '../companies';
import { balance } from '../ledger';
import { housingCapacity } from '../people/housing';
import { jobsLacking, labourBySection, slotsPerShift } from '../people/jobs';
import { hourlyWageCents } from '../people/payroll';
import { SKILL_OF } from '../people/store';
import { modifiersOf } from '../research/modifiers';
import type { Building, GameState, SectionState } from '../state';
import { worldOf } from '../world/luna';
import type { Plot } from '../world/types';
import { goodValueCents, headroomCents } from './valuation';

/** A command a rival could send, with what it is worth to it, in cents of value a game day. */
export interface Option {
  cmd: Command;
  utility: number;
  why: string;
  /** Cash it spends at once; the decision keeps 3 days of wages in hand. */
  costCents?: number;
  /** Workers the new building needs over three shifts. */
  crew?: number;
}

/** Everything a rival weighs in one decision, worked out once. */
export interface RivalView {
  state: GameState;
  company: CompanyState;
  w: ArchetypeWeights;
  sections: SectionState[];
  buildings: Building[];
  /** Plots open to any build. */
  freePlots: Plot[];
  /** The plot a rival without a lab keeps free for one, where most of its people live. */
  labPlot: Plot | undefined;
  cash: number;
  wagesPerDay: number;
  /** Jobs in each section that nobody living there has the skill for, beyond its free beds. */
  short: Map<number, number>;
  /** Cash and unused credit less a day of wages: the most it may bid or borrow. */
  headroom: number;
  residents: Map<number, number>;
  idle: number;
  freeBeds: number;
  open: number;
}

export type OptionSource = (v: RivalView) => Option[];

/** Days of wages a rival keeps in cash through every spend: the credit line can shrink at a close. */
export const RESERVE_DAYS = 3;
export const LIFE_SUPPORT = 1e9;
export const URGENT = 1e8;
/** A free policy change that happens once: it goes ahead of trade and builds. */
export const POLICY = 1e7;
export const HOUSING = 1e6;
export const tonnes = (kg: number) => Math.ceil(kg / 1000) * 1000;

export function view(state: GameState, company: CompanyState): RivalView {
  const sections = state.sections.filter((s) => s.owner === company.id);
  const ids = new Set(sections.map((s) => s.id));
  const buildings = state.buildings.filter((b) => ids.has(b.sectionId));
  const occupied = new Set(state.buildings.map((b) => b.plotId));
  let freePlots = worldOf(state).plots.filter(
    (p) =>
      ids.has(p.sectionId) && (p.kind === 'build' || p.kind === 'deposit') && !occupied.has(p.id),
  );
  // One pass over the people: head count, wages and residents of the company's own sections.
  const homeSection = new Map(buildings.map((b) => [b.id, b.sectionId]));
  const residents = new Map<number, number>();
  let workers = 0;
  let employed = 0;
  let wagesPerHour = 0;
  const p = state.people;
  for (let i = 0; i < p.count; i++) {
    const sid = homeSection.get(p.home[i]!);
    if (sid === undefined) continue;
    workers++;
    if (p.job[i]! >= 0) employed++;
    residents.set(sid, (residents.get(sid) ?? 0) + 1);
    wagesPerHour += hourlyWageCents(SKILL_OF[p.skill[i]!]!, company.wageLevel);
  }
  let labPlot: Plot | undefined;
  if (!buildings.some((b) => b.type === 'researchLab')) {
    const home = [...residents].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
    labPlot = freePlots.findLast((p) => p.sectionId === home && p.kind === 'build');
    freePlots = freePlots.filter((p) => p !== labPlot);
  }
  const labour = labourBySection(state, buildings);
  const short = new Map(
    sections.map(({ id }) => [id, jobsLacking(labour.get(id)!) + (residents.get(id) ?? 0)]),
  );
  let beds = 0;
  let slots = 0;
  for (const b of buildings) {
    beds += housingCapacity(b);
    short.set(b.sectionId, short.get(b.sectionId)! - housingCapacity(b));
    if (b.status === 'constructing') continue;
    for (const n of Object.values(slotsPerShift(state, b))) slots += 3 * n;
  }
  return {
    state,
    company,
    w: ARCHETYPES[company.archetype!],
    sections,
    buildings,
    freePlots,
    labPlot,
    short,
    cash: balance(state.ledger, cashAccount(company.id)),
    wagesPerDay: wagesPerHour * 24,
    headroom: headroomCents(state, company.id, wagesPerHour),
    residents,
    idle: workers - employed,
    freeBeds: beds - workers,
    open: slots - employed,
  };
}

/** Kg already on order to buy (or sell) in a section. */
export function pending(v: RivalView, sectionId: number, g: GoodId, side: 'buy' | 'sell'): number {
  let kg = 0;
  for (const o of v.state.orders) {
    if (
      o.companyId === v.company.id &&
      o.sectionId === sectionId &&
      o.goodId === g &&
      o.side === side
    ) {
      kg += o.qtyKg - o.filledKg;
    }
  }
  return kg;
}

export const buy = (
  sectionId: number,
  goodId: GoodId,
  qtyKg: number,
  limitCents?: number,
): Command => ({
  t: 'placeOrder',
  goodId,
  side: 'buy',
  kind: limitCents === undefined ? 'market' : 'limit',
  qtyKg,
  limitCents,
  sectionId,
});

export function plotFor(
  v: RivalView,
  sectionId: number | null,
  kind: Plot['kind'],
): Plot | undefined {
  return v.freePlots.find(
    (p) => p.kind === kind && (sectionId === null || p.sectionId === sectionId),
  );
}

export const building = (v: RivalView, type: BuildingTypeId) =>
  v.buildings.some((b) => b.type === type && b.status === 'constructing');

/** It digs or refines, or will once it is built. */
export const produces = (b: Building): boolean =>
  BUILDINGS[b.type].extractTph > 0 || b.recipeId !== null;

export const crewOf = (type: BuildingTypeId) =>
  Object.values(BUILDINGS[type].jobs).reduce((n, x) => n + 3 * x, 0);

/** Workers a company builds for: idle hands and free beds, times how far ahead it builds. */
export const spareCrew = (v: RivalView) =>
  Math.floor((v.idle + Math.max(0, v.freeBeds)) * v.w.expand);

/** What a type costs this company, its research included. */
export const costOf = (v: RivalView, type: BuildingTypeId) =>
  scaledCost(BUILDINGS[type].cost, modifiersOf(v.state, v.company.id).build);

/** An option when the section's depot holds its materials; else a limit buy of the first one short. */
export function orBuy(
  v: RivalView,
  sectionId: number,
  { materials }: BuildingDef['cost'],
  option: Option,
  why: string,
): Option | null {
  const depot = v.sections.find((s) => s.id === sectionId)!.depot;
  const short = (Object.entries(materials) as [GoodId, number][])
    .map(([g, t]) => [g, Math.round(t * 1000) - (depot[g] ?? 0)] as const)
    .find(([, kg]) => kg > 0);
  if (!short) return option;
  const [g, kg] = short;
  if (pending(v, sectionId, g, 'buy') > 0) return null;
  const qty = tonnes(kg);
  return {
    cmd: buy(sectionId, g, qty, Math.round(v.state.market[g].lastCents * 1.2)),
    utility: option.utility * 0.9,
    why: `materials ${why}`,
    costCents: goodValueCents(v.state, g, qty),
  };
}

/** A build, or a buy of what it lacks. */
export function buildOrBuy(
  v: RivalView,
  plot: Plot,
  type: BuildingTypeId,
  recipeId: RecipeId | null,
  utility: number,
  why: string,
): Option | null {
  const cost = costOf(v, type);
  const option: Option = {
    cmd: { t: 'build', plotId: plot.id, type, recipeId: recipeId ?? undefined },
    utility,
    why: `${why} ${plot.id}`,
    costCents: cost.cents,
    crew: crewOf(type),
  };
  return orBuy(v, plot.sectionId, cost, option, why);
}
