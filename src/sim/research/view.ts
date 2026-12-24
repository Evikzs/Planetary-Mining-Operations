import { isRepeat, NODE_IDS, NODES, REPEATS, type ResearchId } from '../../data/research';
import { companyOf, type CompanyId } from '../companies';
import type { GameState } from '../state';
import { licenceTerms } from './patents';
import { nodeStatus, researchCost, rpPerHour, type NodeStatus } from './research';

export interface NodeView {
  id: ResearchId;
  status: NodeStatus;
  cost: number;
  spent: number;
  /** Finished levels of a repeatable; absent on a node. */
  level?: number;
  /** True while the first to finish it still wins its patent. */
  open?: boolean;
  /** The patent that runs on it; the holder is null while it is at auction. */
  patent?: { holder: CompanyId | null; expiresTick: number };
  /** What the company pays for its licence, or would pay for one. */
  licence?: { upfrontCents: number; royaltyCents: number };
}

/** What the Research tab shows of a company. */
export interface ResearchView {
  rpPerHour: { plain: number; patent: number };
  /** Points no node has taken yet, from research labs and from patent labs. */
  points: number;
  patentPoints: number;
  active: ResearchId | null;
  queue: ResearchId[];
  /** Hours the active node still takes at this rate; null with nothing active or no points. */
  hoursLeft: number | null;
  patentsHeld: number;
  /** Royalties a month, paid and earned; none on a patent at auction. */
  licencesPaidCents: number;
  licenceIncomeCents: number;
  /** The 50 nodes in table order, then the repeatables. */
  nodes: NodeView[];
}

const IDS: ResearchId[] = [...NODE_IDS, ...(Object.keys(REPEATS) as (keyof typeof REPEATS)[])];

export function researchView(state: GameState, co: CompanyId): ResearchView {
  const r = companyOf(state, co)!.research;
  const rate = rpPerHour(state, co);
  let hoursLeft: number | null = null;
  if (r.active !== null) {
    const double = !isRepeat(r.active) && NODES[r.active].patentable;
    const perHour = rate.plain + rate.patent * (double ? 2 : 1);
    const left = researchCost(state, co, r.active) - (r.progress[r.active] ?? 0);
    if (perHour > 0) hoursLeft = left / perHour;
  }
  let patentsHeld = 0;
  let licencesPaidCents = 0;
  let licenceIncomeCents = 0;
  for (const p of state.patents) {
    if (p.expired || p.holder === null) continue;
    if (p.holder === co) patentsHeld++;
    for (const l of state.licences) {
      if (l.nodeId !== p.nodeId) continue;
      if (l.companyId === co) licencesPaidCents += l.royaltyCents;
      if (p.holder === co) licenceIncomeCents += l.royaltyCents;
    }
  }
  return {
    rpPerHour: rate,
    points: r.points,
    patentPoints: r.patentPoints,
    active: r.active,
    queue: [...r.queue],
    hoursLeft,
    patentsHeld,
    licencesPaidCents,
    licenceIncomeCents,
    nodes: IDS.map((id) => nodeView(state, co, id)),
  };
}

function nodeView(state: GameState, co: CompanyId, id: ResearchId): NodeView {
  const r = companyOf(state, co)!.research;
  const view: NodeView = {
    id,
    status: nodeStatus(state, co, id),
    cost: researchCost(state, co, id),
    spent: r.progress[id] ?? 0,
  };
  if (isRepeat(id)) return { ...view, level: r.repeats[id] ?? 0 };
  const patent = state.patents.find((p) => p.nodeId === id);
  if (!patent && NODES[id].patentable) view.open = true;
  if (patent && !patent.expired) {
    view.patent = { holder: patent.holder, expiresTick: patent.expiresTick };
    const forSale = view.status === 'patented' && patent.holder !== null;
    if (forSale || view.status === 'licensed') view.licence = licenceTerms(id);
  }
  return view;
}
