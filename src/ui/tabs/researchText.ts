import { BUILDINGS, type BuildingTypeId } from '../../data/buildings';
import {
  BRANCHES,
  isRepeat,
  NODE_IDS,
  NODES,
  RESEARCH_IDS,
  type Branch,
  type Effect,
  type NodeId,
  type ResearchId,
  type Unlock,
} from '../../data/research';
import { formatGameDate } from '../../sim/clock';
import { PLAYER, type CompanyId } from '../../sim/companies';
import { needsOf } from '../../sim/research/research';
import type { NodeView, ResearchView } from '../../sim/research/view';

type Factor = Exclude<Effect['kind'], 'extraction' | 'processing' | 'powerUse' | 'unlock'>;

/** What each effect changes; the change itself follows. */
const CHANGES: Record<Factor, string> = {
  inputs: 'Recipe inputs',
  belts: 'Belt capacity',
  haulers: 'Hauler loads',
  speed: 'Bus and hauler speed',
  build: 'Building cost and time',
  storage: 'Depot storage',
  needs: 'Air, water and food use',
  coverage: 'People each care building serves',
  training: 'Training cost and time',
  credit: 'Credit line',
  contracts: 'Contract rewards',
  lotFee: 'Auction fee',
  research: 'Research points',
  morale: 'Morale',
  loanRate: 'Loan rate',
  bidWeight: 'Your bids count',
};

const OPENS: Record<Unlock, string> = {
  patentLab: 'the patent lab',
  arcology: 'the arcology',
  haulerDrone: 'hauler drones',
};

const signed = (n: number) => `${n < 0 ? '−' : '+'}${Math.abs(n)}`;
const percent = (factor: number) => `${signed(Math.round((factor - 1) * 100))}%`;

/** 'a', 'a and b', 'a, b and c'. */
export const listed = (names: string[]): string =>
  [names.slice(0, -1).join(', '), ...names.slice(-1)].filter(Boolean).join(' and ');

/** A name inside a sentence; only He-3 keeps its capital. */
const inText = (name: string) =>
  name.startsWith('He-3') ? name : name[0]!.toLowerCase() + name.slice(1);

const buildings = (types: BuildingTypeId[]) => {
  const text = listed(types.map((t) => inText(BUILDINGS[t].name)));
  return text[0]!.toUpperCase() + text.slice(1);
};

function effect(e: Effect): string {
  switch (e.kind) {
    case 'extraction':
      return `${e.types ? `${buildings(e.types)} output` : 'All extraction'} ${percent(e.factor)}`;
    case 'processing':
      return `${e.types ? `${buildings(e.types)} output` : 'All processing'} ${percent(e.factor)}`;
    case 'powerUse':
      return `${e.types ? `${buildings(e.types)} power` : 'Power'} use ${percent(e.factor)}`;
    case 'unlock':
      return `Opens ${OPENS[e.what]}`;
    case 'morale':
      return `${CHANGES.morale} ${signed(e.add)}`;
    case 'loanRate':
      return `${CHANGES.loanRate} ${signed(Number((e.add * 100).toFixed(2)))} points a month`;
    case 'bidWeight':
      return `${CHANGES.bidWeight} ${Math.round(e.add * 100)}% higher`;
    default:
      return `${CHANGES[e.kind]} ${percent(e.factor)}`;
  }
}

/** What a node changes, in words: 'Mine output +5%', 'Opens the patent lab'. */
export const effectText = (effects: Effect[]): string =>
  effects.map((e, i) => (i ? inText(effect(e)) : effect(e))).join(', ');

/** Where a node stands, in words; `nameOf` gives a company's name. */
export function stateText(node: NodeView, nameOf: (id: CompanyId) => string): string {
  const level = node.level === undefined ? null : node.level + 1;
  const holder = node.patent?.holder ?? null;
  const until = node.patent ? formatGameDate(node.patent.expiresTick).slice(0, 10) : '';
  switch (node.status) {
    case 'done':
      return holder === PLAYER ? `Done, your patent until ${until}` : 'Done';
    case 'licensed':
      return holder === null ? 'Licensed' : `Licensed from ${nameOf(holder)}`;
    case 'active':
      return level === null ? 'In work' : `Level ${level} in work`;
    case 'queued':
      return level === null ? 'Queued' : `Level ${level} queued`;
    case 'available':
      return level === null ? 'Ready' : `Ready for level ${level}`;
    case 'locked':
      return 'Locked';
    case 'patented':
      return holder === null
        ? 'Its patent is at auction'
        : `Patented by ${nameOf(holder)} until ${until}`;
  }
}

/** Whether the player has a node's effects: done, or under licence. */
export const owned = (r: ResearchView, id: ResearchId): boolean =>
  r.nodes.some((n) => n.id === id && (n.status === 'done' || n.status === 'licensed'));

/** The nodes a company has, or has on its list: what a queued node may stand on. */
export const standing = (r: ResearchView): Set<ResearchId> =>
  new Set(
    r.nodes
      .filter((n) => ['done', 'licensed', 'active', 'queued'].includes(n.status))
      .map((n) => n.id),
  );

/** The nodes the queue takes now: their needs are done, or stand ahead of them. */
export function queueable(r: ResearchView): Set<ResearchId> {
  const ahead = standing(r);
  return new Set(
    r.nodes
      .filter(
        ({ id, status }) =>
          status === 'available' ||
          (status === 'locked' && needsOf(id).every((need) => ahead.has(need))),
      )
      .map((n) => n.id),
  );
}

const TIERS = [...new Set(NODE_IDS.map((id) => NODES[id].tier))].sort((a, b) => a - b);

/** The first row of each tier, and last that of the repeatables. */
export const TIER_ROWS: number[] = [1];
/** Each node's row on the chart: a tier starts on the same row in every column. */
export const CHART_ROW = Object.fromEntries(RESEARCH_IDS.map((id) => [id, 0])) as Record<
  ResearchId,
  number
>;
for (const tier of TIERS) {
  const start = TIER_ROWS.at(-1)!;
  const columns = BRANCHES.map((b) =>
    NODE_IDS.filter((id) => NODES[id].branch === b && NODES[id].tier === tier),
  );
  for (const ids of columns) ids.forEach((id, i) => (CHART_ROW[id] = start + i));
  TIER_ROWS.push(start + Math.max(...columns.map((ids) => ids.length)));
}
for (const id of RESEARCH_IDS) if (isRepeat(id)) CHART_ROW[id] = TIER_ROWS.at(-1)!;

/** A line on the chart from a node down to one that needs it. */
export interface Link {
  need: NodeId;
  node: NodeId;
  lane: number;
}

/** The lines of a branch. Those from one node share a lane; no others in it run beside them. */
export function linksOf(branch: Branch): Link[] {
  const ids = NODE_IDS.filter((id) => NODES[id].branch === branch);
  const free: number[] = [];
  return ids.flatMap((need) => {
    const nodes = ids.filter((id) => NODES[id].needs.includes(need));
    if (!nodes.length) return [];
    const at = free.findIndex((row) => row <= CHART_ROW[need]);
    const lane = at < 0 ? free.length : at;
    free[lane] = Math.max(...nodes.map((id) => CHART_ROW[id]));
    return nodes.map((node) => ({ need, node, lane }));
  });
}
