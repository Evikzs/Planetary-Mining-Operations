import { isRepeat, NODE_IDS, NODES, REPEATS, type ResearchId } from '../../data/research';
import { companyOf, type CompanyId } from '../companies';
import type { GameState } from '../state';
import { nodeStatus, researchCost, rpPerHour, type NodeStatus } from './research';

export interface NodeView {
  id: ResearchId;
  status: NodeStatus;
  cost: number;
  spent: number;
  /** Finished levels of a repeatable; absent on a node. */
  level?: number;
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
  return {
    rpPerHour: rate,
    points: r.points,
    patentPoints: r.patentPoints,
    active: r.active,
    queue: [...r.queue],
    hoursLeft,
    nodes: IDS.map((id) => ({
      id,
      status: nodeStatus(state, co, id),
      cost: researchCost(state, co, id),
      spent: r.progress[id] ?? 0,
      ...(isRepeat(id) ? { level: r.repeats[id] ?? 0 } : {}),
    })),
  };
}
