import { levelOutput } from '../../data/balance';
import { BUILDINGS, type BuildingTypeId } from '../../data/buildings';
import { DAYS_PER_LOAN_MONTH } from '../../data/finance';
import {
  isRepeat,
  NODES,
  REPEATS,
  RESEARCH_IDS,
  type NodeId,
  type ResearchId,
} from '../../data/research';
import { loansOf } from '../finance/credit';
import { NEEDS } from '../people/needs';
import { hasNode, isUnlocked, modifiersOf } from '../research/modifiers';
import { licenceTerms } from '../research/patents';
import { nodeStatus, researchCost } from '../research/research';
import { patentOn } from '../research/state';
import type { Building } from '../state';
import { buildOrBuy, plotFor, POLICY, type OptionSource, type RivalView } from './options';
import { goodValueCents, hourlyFlowCents } from './valuation';

/** A lab goes ahead of any other build once a rival is due one. */
const LAB = 5e6;
/** A licence must bring this many times its royalty. */
const LICENCE_GAIN = 1.5;
/** Months a rival looks ahead when it bids for a patent. */
const PATENT_MONTHS = 12;

const LABS: BuildingTypeId[] = ['researchLab', 'patentLab'];

const makes = (b: Building) =>
  b.status !== 'constructing' && (BUILDINGS[b.type].extractTph > 0 || b.recipeId !== null);

/** A research lab for every two sections that extract or refine and, after F1, a patent lab. */
export const labs: OptionSource = (v) => {
  const working = new Set(v.buildings.filter(makes).map((b) => b.sectionId)).size;
  const count = (type: BuildingTypeId) => v.buildings.filter((b) => b.type === type).length;
  const type = LABS.find(
    (x) => count(x) < Math.floor(working / 2) && isUnlocked(v.state, v.company.id, x),
  );
  // Scientists work in the section they live in: a lab goes where most people are.
  const homes = [...v.residents].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const plot =
    v.labPlot ?? homes.map(([id]) => plotFor(v, id, 'build')).find((p) => p !== undefined);
  const o = type && plot && buildOrBuy(v, plot, type, null, LAB, type);
  return o ? [o] : [];
};

/** The next node: its branch's weight, half as much again for a patent still free, over its cost. */
export const researchPick: OptionSource = (v) => {
  const { state, company } = v;
  const r = company.research;
  if (r.active !== null) return [];
  if (r.points + r.patentPoints === 0 && !v.buildings.some((b) => LABS.includes(b.type))) return [];
  let best: ResearchId | null = null;
  let bestScore = 0;
  for (const id of RESEARCH_IDS) {
    if (nodeStatus(state, company.id, id) !== 'available') continue;
    const { branch } = isRepeat(id) ? REPEATS[id] : NODES[id];
    const free =
      !isRepeat(id) && NODES[id].patentable && !state.patents.some((p) => p.nodeId === id);
    const score = (v.w.research[branch] * (free ? 1.5 : 1)) / researchCost(state, company.id, id);
    if (score <= bestScore) continue;
    best = id;
    bestScore = score;
  }
  if (best === null) return [];
  return [{ cmd: { t: 'research', nodeId: best }, utility: POLICY, why: `research ${best}` }];
};

/**
 * What a node would bring a rival each month with the buildings, people and debt it has now. Only
 * effects with a market value count: output, inputs, needs and the loan rate.
 */
export function licenceGainCents(v: RivalView, nodeId: NodeId): number {
  const { state, company } = v;
  const mods = modifiersOf(state, company.id);
  const flows = v.buildings.filter(makes).map((b) => {
    const { made, used } = hourlyFlowCents(state, b.plotId, b.type, b.recipeId);
    const k = levelOutput(b.level);
    return { b, made: made * k * mods.output[b.type], used: used * k * mods.inputs };
  });
  let perDay = 0;
  for (const e of NODES[nodeId].effects) {
    if (e.kind === 'extraction' || e.kind === 'processing') {
      for (const { b, made } of flows) {
        const extracts = BUILDINGS[b.type].extractTph > 0;
        if (extracts !== (e.kind === 'extraction')) continue;
        if (!e.types || e.types.includes(b.type)) perDay += 24 * made * (e.factor - 1);
      }
    } else if (e.kind === 'inputs') {
      for (const { used } of flows) perDay += 24 * used * (1 - e.factor);
    } else if (e.kind === 'needs') {
      let people = 0;
      for (const n of v.residents.values()) people += n;
      for (const { good, kgPerDay } of NEEDS) {
        perDay += goodValueCents(state, good, people * kgPerDay * mods.needs) * (1 - e.factor);
      }
    } else if (e.kind === 'loanRate') {
      const owed = loansOf(state, company.id) + company.credit.creditDrawnCents;
      perDay -= (owed * e.add) / DAYS_PER_LOAN_MONTH;
    }
  }
  return perDay * DAYS_PER_LOAN_MONTH;
}

const pays = (v: RivalView, nodeId: NodeId) =>
  licenceGainCents(v, nodeId) > LICENCE_GAIN * licenceTerms(nodeId).royaltyCents;

/** Licences that bring half as much again as their royalty, paid from cash. */
export const licences: OptionSource = (v) =>
  v.state.patents.flatMap(({ nodeId, holder, expired }) => {
    const co = v.company.id;
    if (expired || holder === null || holder === co || hasNode(v.state, co, nodeId)) return [];
    if (!pays(v, nodeId)) return [];
    const { upfrontCents, royaltyCents } = licenceTerms(nodeId);
    return [
      {
        cmd: { t: 'buyLicence', nodeId },
        utility: (licenceGainCents(v, nodeId) - royaltyCents) / DAYS_PER_LOAN_MONTH,
        why: `license ${nodeId}`,
        costCents: upfrontCents,
      },
    ];
  });

/** A patent's worth: the licence it saves the company, and up to a year of royalties. */
export function patentValueCents(v: RivalView, nodeId: NodeId): number {
  const { state, company } = v;
  const patent = patentOn(state, nodeId);
  if (!patent) return 0;
  const { upfrontCents, royaltyCents } = licenceTerms(nodeId);
  const left = (patent.expiresTick - state.tick) / (DAYS_PER_LOAN_MONTH * 24 * 60);
  const holders = state.licences.filter((l) => l.nodeId === nodeId).map((l) => l.companyId);
  const licensed = holders.includes(company.id);
  const wants = !licensed && !hasNode(state, company.id, nodeId) && pays(v, nodeId);
  const payers = holders.length + (wants ? 1 : 0);
  return Math.min(PATENT_MONTHS, left) * payers * royaltyCents + (wants ? upfrontCents : 0);
}
