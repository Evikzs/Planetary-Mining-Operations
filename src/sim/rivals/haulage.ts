import { BUFFER_HOURS, HAUL, haulerLimit } from '../../data/balance';
import type { BuildingDef } from '../../data/buildings';
import type { GoodId } from '../../data/goods';
import { nominalOutputTph, inputTargetsKg } from '../build/buffers';
import type { Command } from '../commands';
import { dailyLoadKg } from '../haul/haulers';
import { haulRoadCost, roadBetween } from '../haul/roads';
import { isUnlocked } from '../research/modifiers';
import { worldOf } from '../world/luna';
import {
  buildOrBuy,
  orBuy,
  plotFor,
  RESERVE_DAYS,
  type Option,
  type OptionSource,
  type RivalView,
} from './options';
import { goodValueCents } from './valuation';

/** Goods from next door save little: haulage waits for homes and care, and goes ahead of courses. */
const HAULAGE_UTILITY = 2.5e5;
const MAX_HAULERS = 2;

type Kg = Partial<Record<GoodId, number>>;

/** A good that one section has over each day, and that a section next door runs short of. */
interface Link {
  goodId: GoodId;
  from: number;
  to: number;
  kgPerDay: number;
  /** Two days of what the refineries next door take. */
  lineKg: number;
}

/** Links worth a rover's load a day, the most valuable first. */
function links(v: RivalView): Link[] {
  const { state, company } = v;
  const { plots, sections } = worldOf(state);
  const flows = new Map<number, { made: Kg; used: Kg }>(
    v.sections.map((x) => [x.id, { made: {}, used: {} }]),
  );
  const count = (kg: Kg, g: string, n: number) => {
    kg[g as GoodId] = (kg[g as GoodId] ?? 0) + n;
  };
  for (const b of v.buildings) {
    if (b.status === 'constructing') continue;
    const { made, used } = flows.get(b.sectionId)!;
    const richness = plots[b.plotId]!.deposit?.richness ?? 1;
    for (const [g, t] of Object.entries(nominalOutputTph(state, b))) {
      count(made, g, t * richness * 24_000);
    }
    for (const [g, kg] of Object.entries(inputTargetsKg(state, b))) {
      count(used, g, (kg / BUFFER_HOURS) * 24);
    }
  }
  const out: Link[] = [];
  for (const [to, { made, used }] of flows) {
    for (const [good, need] of Object.entries(used)) {
      const goodId = good as GoodId;
      for (const from of sections[to]!.neighbors) {
        const source = flows.get(from);
        if (!source) continue;
        const over = (source.made[goodId] ?? 0) - (source.used[goodId] ?? 0);
        const kgPerDay = Math.min(over, need - (made[goodId] ?? 0));
        // One source is enough for a target.
        const served = state.haulRoutes.some(
          (r) =>
            r.companyId === company.id && r.goodId === goodId && r.to === to && r.from !== from,
        );
        if (kgPerDay < HAUL.rover.kg || served) continue;
        out.push({ goodId, from, to, kgPerDay, lineKg: Math.round(2 * need) });
      }
    }
  }
  const value = (l: Link) => goodValueCents(state, l.goodId, l.kgPerDay);
  return out.sort((a, b) => value(b) - value(a) || a.from - b.from || a.to - b.to);
}

/** The next step for a link; null while the last one is still under way, 'done' when none is left. */
function nextStep(v: RivalView, link: Link): Option | null | 'done' {
  const { state, company } = v;
  const { goodId, from, to } = link;
  const co = company.id;
  const why = `haul ${goodId} ${from} ${to}`;
  const free = (cmd: Command): Option => ({ cmd, utility: HAULAGE_UTILITY, why });
  /** Goods are bought only when the cash covers the step itself as well. */
  const paid = (cmd: Command, sectionId: number, cost: BuildingDef['cost']): Option | null => {
    const goods = Object.entries(cost.materials) as [GoodId, number][];
    const cents = goods.reduce((n, [g, t]) => n + goodValueCents(state, g, t * 1000), cost.cents);
    if (v.cash - cents < RESERVE_DAYS * v.wagesPerDay) return null;
    return orBuy(v, sectionId, cost, { ...free(cmd), costCents: cost.cents }, why);
  };

  const road = roadBetween(state, from, to);
  const kind = road || !isUnlocked(state, co, 'haulerDrone') ? 'rover' : 'drone';
  const route = state.haulRoutes.find(
    (r) => r.companyId === co && r.goodId === goodId && r.from === from && r.to === to,
  );
  const garages = v.buildings.filter(
    (b) => b.type === 'roverGarage' && (b.sectionId === from || b.sectionId === to),
  );
  const kept = (garageId: number) => state.haulers.filter((h) => h.garageId === garageId);
  /** A pilot needs a bed: a free one, or a plot for more quarters. */
  const beds = (sectionId: number, plots: number) =>
    v.short.get(sectionId)! < 0 ||
    v.freePlots.filter((p) => p.sectionId === sectionId && p.kind === 'build').length >= plots;
  const idle = garages
    .flatMap((b) => kept(b.id))
    .find((h) => h.routeId === null && h.kind === kind);
  const working = route ? state.haulers.filter((h) => h.routeId === route.id).length : 0;
  const enough = Math.ceil(link.kgPerDay / dailyLoadKg(state, co, kind, from, to));
  const wanted = working < Math.min(MAX_HAULERS, enough);

  if (wanted && !idle) {
    if (garages.some((b) => b.status === 'constructing')) return null;
    const garage = garages.find(
      (b) => kept(b.id).length < haulerLimit(b.level) && beds(b.sectionId, 1),
    );
    if (!garage) {
      const site = [from, to].find((id) => beds(id, 2));
      const plot = site !== undefined && plotFor(v, site, 'build');
      if (!plot) return 'done';
      return buildOrBuy(v, plot, 'roverGarage', null, HAULAGE_UTILITY, 'haul garage');
    }
    if (kind === 'rover' && !road) {
      const { cents, concreteKg } = haulRoadCost(state, co, from, to);
      const cost = { cents, materials: { sinteredConcrete: concreteKg / 1000 } };
      return paid({ t: 'buildHaulRoad', from, to }, from, cost);
    }
    return paid({ t: 'buyHauler', garageId: garage.id, kind }, garage.sectionId, HAUL[kind]);
  }
  if (!route || route.rule.kg !== link.lineKg) {
    const rule = { kind: 'keep', kg: link.lineKg } as const;
    return free({ t: 'setRoute', routeId: route?.id ?? null, goodId, from, to, rule });
  }
  if (!wanted) return 'done';
  return free({ t: 'assignHauler', haulerId: idle!.id, routeId: route.id });
}

/** Goods from one section to the refineries next door, one step a decision and one link at a time. */
export const haulage: OptionSource = (v) => {
  for (const link of links(v)) {
    const step = nextStep(v, link);
    if (step !== 'done') return step ? [step] : [];
  }
  return [];
};
