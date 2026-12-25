import { LAB_RP_PER_HOUR, levelOutput } from '../../data/balance';
import {
  isRepeat,
  NODE_IDS,
  NODES,
  REPEATS,
  repeatRp,
  RESEARCH,
  TIER_RP,
  type NodeId,
  type ResearchId,
} from '../../data/research';
import { sectionState } from '../build/sections';
import { fail, OK, type CommandResult } from '../commands';
import { minuteOfDay, tickToDate } from '../clock';
import { activeCompany, buildingOwner, companyOf, PLAYER, type CompanyId } from '../companies';
import type { System } from '../engine';
import type { SimEvent } from '../events';
import { staffing, workforceProductivity } from '../people/jobs';
import { busy, type Building, type GameState } from '../state';
import { hasNode, modifiersAt } from './modifiers';
import { expirePatents, grantPatent, payRoyalties } from './patents';
import { patentOn, type ResearchState } from './state';

export type NodeStatus =
  'done' | 'licensed' | 'active' | 'queued' | 'available' | 'locked' | 'patented';

const known = (id: ResearchId): boolean => Object.hasOwn(isRepeat(id) ? REPEATS : NODES, id);

/** The nodes one stands on; a repeatable stands on its whole branch. */
export const needsOf = (id: ResearchId): NodeId[] =>
  isRepeat(id) ? NODE_IDS.filter((n) => NODES[n].branch === REPEATS[id].branch) : NODES[id].needs;

/** Points a node, or the next level of a repeatable, takes in all. */
export function researchCost(state: GameState, co: CompanyId, id: ResearchId): number {
  return isRepeat(id)
    ? repeatRp((companyOf(state, co)!.research.repeats[id] ?? 0) + 1)
    : TIER_RP[NODES[id].tier];
}

/** Whether somebody else's patent keeps a company from working on a node. */
const barred = (state: GameState, co: CompanyId, id: ResearchId): boolean => {
  const patent = isRepeat(id) ? undefined : patentOn(state, id);
  return patent !== undefined && patent.holder !== co;
};

/** Why a company cannot work on a node, or null; `ahead` counts as finished. */
function refusal(
  state: GameState,
  co: CompanyId,
  id: ResearchId,
  ahead: ResearchId[] = [],
): 'ALREADY_DONE' | 'PATENTED' | 'NEEDS_RESEARCH' | null {
  if (!isRepeat(id) && hasNode(state, co, id)) return 'ALREADY_DONE';
  if (barred(state, co, id)) return 'PATENTED';
  const open = needsOf(id).every((n) => hasNode(state, co, n) || ahead.includes(n));
  return open ? null : 'NEEDS_RESEARCH';
}

export function nodeStatus(state: GameState, co: CompanyId, id: ResearchId): NodeStatus {
  const r = companyOf(state, co)!.research;
  if (!isRepeat(id) && hasNode(state, co, id)) return r.done.includes(id) ? 'done' : 'licensed';
  if (r.active === id) return 'active';
  if (r.queue.includes(id)) return 'queued';
  const why = refusal(state, co, id);
  return why === 'PATENTED' ? 'patented' : why ? 'locked' : 'available';
}

/**
 * Drops what a company can no longer work on, with all that stood on it, and starts the first
 * node of the queue when nothing is active. Points already spent stay with their node.
 */
export function settleQueue(state: GameState, co: CompanyId): void {
  const r = companyOf(state, co)!.research;
  const list: ResearchId[] = [];
  for (const id of r.active === null ? r.queue : [r.active, ...r.queue]) {
    if (refusal(state, co, id, list) === null) list.push(id);
  }
  r.active = list[0] ?? null;
  r.queue = list.slice(1);
}

/** Points toward a node: patent-lab points count double on a patentable one. */
const weightOf = (id: ResearchId) => (!isRepeat(id) && NODES[id].patentable ? 2 : 1);

/** Spends kept points on a node; true when it has all it needs. */
function spend(r: ResearchState, id: ResearchId, cost: number): boolean {
  const weight = weightOf(id);
  let left = cost - (r.progress[id] ?? 0);
  const take = (from: 'points' | 'patentPoints', worth: number) => {
    const used = Math.min(r[from], left / worth);
    r[from] -= used;
    left -= used * worth;
  };
  // Patent points go first where they count double, last where they do not.
  if (weight > 1) take('patentPoints', weight);
  take('points', 1);
  if (weight === 1) take('patentPoints', 1);
  r.progress[id] = cost - left;
  return left < 1e-6;
}

/** Records a finished node, or level, and moves every company's queue on. */
export function finishNode(
  state: GameState,
  co: CompanyId,
  id: ResearchId,
  events: SimEvent[],
): void {
  const r = companyOf(state, co)!.research;
  delete r.progress[id];
  if (r.active === id) r.active = null;
  if (isRepeat(id)) r.repeats = { ...r.repeats, [id]: (r.repeats[id] ?? 0) + 1 };
  else r.done.push(id);
  events.push({ t: 'nodeDone', companyId: co, nodeId: id });
  if (!isRepeat(id)) grantPatent(state, co, id, events);
  for (const c of state.companies) if (c.status === 'active') settleQueue(state, c.id);
}

/** Puts kept points to work until they run out or nothing is active. */
function work(state: GameState, co: CompanyId, events: SimEvent[]): void {
  const r = companyOf(state, co)!.research;
  while (r.active !== null && spend(r, r.active, researchCost(state, co, r.active))) {
    finishNode(state, co, r.active, events);
  }
}

/** New points for a company: to the active node, then down the queue; the rest is kept. */
export function addPoints(
  state: GameState,
  co: CompanyId,
  plain: number,
  patent: number,
  events: SimEvent[],
): void {
  const r = companyOf(state, co)!.research;
  const none = r.points + r.patentPoints === 0;
  r.points += plain;
  r.patentPoints += patent;
  work(state, co, events);
  // Said when points first pile up, not every hour after.
  if (none && r.active === null && r.points + r.patentPoints > 0) {
    events.push({ t: 'labsIdle', companyId: co });
  }
}

/** Points a lab makes in an hour with the crew and the power it has now. */
export function labPoints(state: GameState, b: Building): number {
  const base = LAB_RP_PER_HOUR[b.type];
  if (base === undefined || busy(b)) return 0;
  return (
    base *
    levelOutput(b.level) *
    staffing(state, b) *
    workforceProductivity(state, b) *
    (sectionState(state, b.sectionId)?.power.factor ?? 1) *
    modifiersAt(state, b.sectionId).research
  );
}

/** Points a company's labs make in the hour ahead, as they are staffed now. */
export function rpPerHour(state: GameState, co: CompanyId): { plain: number; patent: number } {
  const rate = { plain: 0, patent: 0 };
  for (const b of state.buildings) {
    if (LAB_RP_PER_HOUR[b.type] === undefined || buildingOwner(state, b) !== co) continue;
    rate[b.type === 'patentLab' ? 'patent' : 'plain'] += labPoints(state, b);
  }
  return rate;
}

/** Starts a node now; what the labs worked on goes to the front of the queue. */
export function startResearch(state: GameState, id: ResearchId, actor: CompanyId): CommandResult {
  const c = activeCompany(state, actor);
  if (!c) return fail('NOT_FOUNDED');
  if (!known(id)) return fail('UNKNOWN_ID');
  const why = refusal(state, actor, id);
  if (why) return fail(why);
  const r = c.research;
  if (r.active === id) return OK;
  const queue = r.queue.filter((x) => x !== id);
  if (r.active !== null) queue.unshift(r.active);
  if (queue.length > RESEARCH.queueMax) return fail('QUEUE_FULL');
  r.active = id;
  r.queue = queue;
  work(state, actor, state.pendingEvents);
  return OK;
}

/** Adds a node to the end of the queue; its needs may stand ahead of it. */
export function queueResearch(state: GameState, id: ResearchId, actor: CompanyId): CommandResult {
  const c = activeCompany(state, actor);
  if (!c) return fail('NOT_FOUNDED');
  if (!known(id)) return fail('UNKNOWN_ID');
  const r = c.research;
  if (r.active === null) return startResearch(state, id, actor);
  if (r.active === id || r.queue.includes(id)) return OK;
  const why = refusal(state, actor, id, [r.active, ...r.queue]);
  if (why) return fail(why);
  if (r.queue.length >= RESEARCH.queueMax) return fail('QUEUE_FULL');
  r.queue.push(id);
  return OK;
}

/** Takes a node off the list, the active one included; its points stay with it. */
export function unqueueResearch(state: GameState, id: ResearchId, actor: CompanyId): CommandResult {
  const c = activeCompany(state, actor);
  if (!c) return fail('NOT_FOUNDED');
  const r = c.research;
  if (r.active !== id && !r.queue.includes(id)) return fail('UNKNOWN_ID');
  if (r.active === id) r.active = null;
  r.queue = r.queue.filter((x) => x !== id);
  settleQueue(state, actor);
  return OK;
}

/** Each game hour: patents that run out, royalties on the first of the month, labs' points. */
export const researchSystem: System = {
  id: 'research',
  step(state, ctx) {
    if (state.tick % 60 !== 0) return;
    expirePatents(state, ctx.events);
    // Before the month closes, so that the fees stand in the month they are for.
    if (tickToDate(state.tick).day === 1 && minuteOfDay(state.tick) === 0) {
      payRoyalties(state, ctx.events);
    }
    for (const c of state.companies) {
      if (c.status !== 'active') continue;
      const rate = rpPerHour(state, c.id);
      if (rate.plain + rate.patent === 0) continue;
      // Only the player's labs run at half speed while the player is away.
      const k = c.id === PLAYER ? ctx.offlineEfficiency : 1;
      addPoints(state, c.id, rate.plain * k, rate.patent * k, ctx.events);
    }
  },
};
