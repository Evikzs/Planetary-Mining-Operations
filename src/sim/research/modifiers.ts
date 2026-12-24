import { BUILDING_IDS, BUILDINGS, type BuildingTypeId } from '../../data/buildings';
import {
  NODES,
  REPEATS,
  UNLOCKED_BY,
  type Effect,
  type NodeId,
  type RepeatId,
  type Unlock,
} from '../../data/research';
import { sectionState } from '../build/sections';
import { companyOf, type CompanyId } from '../companies';
import type { GameState } from '../state';
import type { Licence, ResearchState } from './state';

/** Everything a company's research changes, combined: factors, but for the three marked terms. */
export interface Modifiers {
  /** What each type of extractor or recipe building makes. */
  output: Record<BuildingTypeId, number>;
  powerUse: Record<BuildingTypeId, number>;
  inputs: number;
  belts: number;
  haulers: number;
  speed: number;
  build: number;
  storage: number;
  needs: number;
  coverage: number;
  training: number;
  credit: number;
  contracts: number;
  lotFee: number;
  research: number;
  /** Added points of morale. */
  morale: number;
  /** Added to the monthly rate. */
  loanRate: number;
  /** Added to a bid's weight, beside the reputation bonus. */
  bidWeight: number;
}

const perType = () =>
  Object.fromEntries(BUILDING_IDS.map((id) => [id, 1])) as Record<BuildingTypeId, number>;

const neutral = (): Modifiers => ({
  output: perType(),
  powerUse: perType(),
  inputs: 1,
  belts: 1,
  haulers: 1,
  speed: 1,
  build: 1,
  storage: 1,
  needs: 1,
  coverage: 1,
  training: 1,
  credit: 1,
  contracts: 1,
  lotFee: 1,
  research: 1,
  morale: 0,
  loanRate: 0,
  bidWeight: 0,
});

/** Nothing researched. */
export const NEUTRAL: Modifiers = neutral();

const EXTRACTS = BUILDING_IDS.filter((id) => BUILDINGS[id].extractTph > 0);
const PROCESSES = BUILDING_IDS.filter((id) => BUILDINGS[id].recipes.length > 0);

function apply(m: Modifiers, e: Effect, times = 1): void {
  switch (e.kind) {
    case 'extraction':
      for (const t of e.types ?? EXTRACTS) m.output[t] *= e.factor ** times;
      return;
    case 'processing':
      for (const t of e.types ?? PROCESSES) m.output[t] *= e.factor ** times;
      return;
    case 'powerUse':
      for (const t of e.types ?? BUILDING_IDS) m.powerUse[t] *= e.factor ** times;
      return;
    case 'morale':
    case 'loanRate':
    case 'bidWeight':
      m[e.kind] += e.add * times;
      return;
    case 'unlock':
      return;
    default:
      m[e.kind] *= e.factor ** times;
  }
}

interface Entry {
  done: number;
  repeats: ResearchState['repeats'];
  licences: Licence[];
  mods: Modifiers;
}

// A company's modifiers, kept until its nodes, repeats or licences change. `done` only grows;
// `repeats` and the state's `licences` are replaced, never changed in place.
const cache = new WeakMap<ResearchState, Entry>();

export function modifiersOf(state: GameState, co: CompanyId): Modifiers {
  const r = companyOf(state, co)?.research;
  if (!r) return NEUTRAL;
  const hit = cache.get(r);
  if (
    hit &&
    hit.done === r.done.length &&
    hit.repeats === r.repeats &&
    hit.licences === state.licences
  ) {
    return hit.mods;
  }
  const nodes = new Set<NodeId>(r.done);
  for (const l of state.licences) if (l.companyId === co) nodes.add(l.nodeId);
  const repeats = Object.entries(r.repeats) as [RepeatId, number][];
  let mods = NEUTRAL;
  if (nodes.size + repeats.length > 0) {
    mods = neutral();
    for (const id of nodes) for (const e of NODES[id].effects) apply(mods, e);
    for (const [id, level] of repeats) for (const e of REPEATS[id].effects) apply(mods, e, level);
  }
  cache.set(r, { done: r.done.length, repeats: r.repeats, licences: state.licences, mods });
  return mods;
}

/** The modifiers of the company that owns a section; neutral where nobody does. */
export function modifiersAt(state: GameState, sectionId: number): Modifiers {
  const section = sectionState(state, sectionId);
  return section ? modifiersOf(state, section.owner) : NEUTRAL;
}

/** Whether a company has a node's effects: it finished the node, or holds a licence. */
export function hasNode(state: GameState, co: CompanyId, id: NodeId): boolean {
  return (
    (companyOf(state, co)?.research.done.includes(id) ?? false) ||
    state.licences.some((l) => l.companyId === co && l.nodeId === id)
  );
}

/** Whether a company may build a type, or buy hauler drones. */
export function isUnlocked(state: GameState, co: CompanyId, what: BuildingTypeId | Unlock) {
  const node = UNLOCKED_BY[what];
  return node === undefined || hasNode(state, co, node);
}
