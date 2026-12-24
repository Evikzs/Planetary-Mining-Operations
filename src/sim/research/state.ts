import type { NodeId, RepeatId, ResearchId } from '../../data/research';
import type { CompanyId } from '../companies';
import type { GameState } from '../state';

/** What a company has researched and what it is working on. */
export interface ResearchState {
  /** Finished nodes, in the order they were finished. */
  done: NodeId[];
  /** Points spent on each unfinished node, or on the next level of a repeatable. */
  progress: Partial<Record<ResearchId, number>>;
  active: ResearchId | null;
  queue: ResearchId[];
  /** Points no node has taken yet. */
  points: number;
  /** The same from patent labs, which count double toward a patentable node. */
  patentPoints: number;
  /** Finished levels of each repeatable. Replaced, never changed in place: see modifiers.ts. */
  repeats: Partial<Record<RepeatId, number>>;
}

export const freshResearch = (): ResearchState => ({
  done: [],
  progress: {},
  active: null,
  queue: [],
  points: 0,
  patentPoints: 0,
  repeats: {},
});

/** A node somebody finished first. The record stays after expiry: a node is patented once. */
export interface Patent {
  nodeId: NodeId;
  /** Null while a bankrupt holder's patent is at auction: licences run on, royalties rest. */
  holder: CompanyId | null;
  grantedTick: number;
  expiresTick: number;
  expired: boolean;
}

export interface Licence {
  nodeId: NodeId;
  companyId: CompanyId;
  upfrontCents: number;
  /** Paid to the holder at the start of each game month. */
  royaltyCents: number;
  boughtTick: number;
}

/** The patent that runs on a node now, if any; its holder is null while it is at auction. */
export const patentOn = (state: GameState, nodeId: NodeId): Patent | undefined =>
  state.patents.find((p) => p.nodeId === nodeId && !p.expired);
