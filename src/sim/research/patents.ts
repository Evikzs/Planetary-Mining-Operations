import { NODES, RESEARCH, TIER_RP, type NodeId } from '../../data/research';
import { openLot } from '../auctions';
import { fail, OK, type CommandResult } from '../commands';
import { activeCompany, companyOf, type CompanyId } from '../companies';
import type { SimEvent } from '../events';
import { cashIn, cashOut } from '../finance/books';
import { payDue } from '../finance/credit';
import type { GameState } from '../state';
import { hasNode } from './modifiers';
import { addPoints, settleQueue } from './research';
import { patentOn, type Licence, type Patent } from './state';

/** What a licence for a node costs: once, and then each game month. */
export function licenceTerms(nodeId: NodeId): { upfrontCents: number; royaltyCents: number } {
  const upfrontCents = TIER_RP[NODES[nodeId].tier] * RESEARCH.licenceCentsPerRp;
  return { upfrontCents, royaltyCents: Math.round(upfrontCents * RESEARCH.royaltyShare) };
}

/**
 * The first company to finish a patentable node holds its patent; a node is patented once. Every
 * other company that worked on it hears of it: its queue moves on and its points wait.
 */
export function grantPatent(
  state: GameState,
  co: CompanyId,
  nodeId: NodeId,
  events: SimEvent[],
): void {
  if (!NODES[nodeId].patentable || state.patents.some((p) => p.nodeId === nodeId)) return;
  state.patents.push({
    nodeId,
    holder: co,
    grantedTick: state.tick,
    expiresTick: state.tick + RESEARCH.patentDays * 24 * 60,
    expired: false,
  });
  events.push({ t: 'patentGranted', companyId: co, nodeId });
  for (const c of state.companies) {
    const r = c.research;
    if (c.id === co || c.status !== 'active') continue;
    if (r.active === nodeId || r.queue.includes(nodeId) || r.progress[nodeId]) {
      events.push({ t: 'nodeLost', companyId: c.id, nodeId });
    }
  }
}

/** Licence income: cash, and a point for each LM 200 of it. */
function earn(state: GameState, holder: CompanyId, cents: number, events: SimEvent[]): void {
  cashIn(state, holder, cents, { to: 'revenue', line: 'other' }, 'operating');
  addPoints(state, holder, cents / RESEARCH.centsPerLicenceRp, 0, events);
}

/** Buys a licence on another company's patent, which cannot refuse; the node works at once. */
export function buyLicence(state: GameState, nodeId: NodeId, actor: CompanyId): CommandResult {
  if (!activeCompany(state, actor)) return fail('NOT_FOUNDED');
  if (!Object.hasOwn(NODES, nodeId)) return fail('UNKNOWN_ID');
  const holder = patentOn(state, nodeId)?.holder ?? null;
  if (holder === null || holder === actor || hasNode(state, actor, nodeId)) {
    return fail('NO_LICENCE');
  }
  const terms = licenceTerms(nodeId);
  const fee = { to: 'expense', line: 'fees' } as const;
  if (!cashOut(state, actor, terms.upfrontCents, fee, 'operating')) {
    return fail('INSUFFICIENT_CASH');
  }
  // Replaced, never changed in place: see modifiers.ts.
  state.licences = [
    ...state.licences,
    { nodeId, companyId: actor, ...terms, boughtTick: state.tick },
  ];
  const events = state.pendingEvents;
  events.push({
    t: 'licenceBought',
    companyId: actor,
    nodeId,
    holder,
    cents: terms.upfrontCents,
  });
  earn(state, holder, terms.upfrontCents, events);
  return OK;
}

/**
 * The month's royalties, from cash or the credit line. Who cannot pay loses the licence and owes
 * nothing. A patent at auction has no holder, and brings no royalty.
 */
export function payRoyalties(state: GameState, events: SimEvent[]): void {
  const lost: Licence[] = [];
  for (const l of state.licences) {
    const holder = patentOn(state, l.nodeId)?.holder ?? null;
    if (holder === null) continue;
    const fee = { to: 'expense', line: 'fees' } as const;
    if (payDue(state, l.companyId, l.royaltyCents, fee, 'operating')) {
      earn(state, holder, l.royaltyCents, events);
    } else {
      lost.push(l);
    }
  }
  if (lost.length === 0) return;
  state.licences = state.licences.filter((l) => !lost.includes(l));
  for (const l of lost) {
    events.push({ t: 'licenceLost', companyId: l.companyId, nodeId: l.nodeId });
    settleQueue(state, l.companyId);
  }
}

/** A company knows a node for good, without points or a licence. */
function learn(state: GameState, co: CompanyId, nodeId: NodeId): void {
  const r = companyOf(state, co)!.research;
  if (!r.done.includes(nodeId)) r.done.push(nodeId);
  delete r.progress[nodeId];
}

/** The node opens to all; those who paid for a licence keep it for nothing. */
function expire(state: GameState, patent: Patent): void {
  patent.expired = true;
  for (const l of state.licences)
    if (l.nodeId === patent.nodeId) learn(state, l.companyId, l.nodeId);
  state.licences = state.licences.filter((l) => l.nodeId !== patent.nodeId);
}

export function expirePatents(state: GameState, events: SimEvent[]): void {
  for (const p of state.patents) {
    if (p.expired || state.tick < p.expiresTick) continue;
    expire(state, p);
    events.push({ t: 'patentExpired', nodeId: p.nodeId });
  }
}

/** A bankrupt company's research stops: its licences end and its patents go to auction. */
export function endResearch(state: GameState, co: CompanyId, events: SimEvent[]): void {
  const r = companyOf(state, co)!.research;
  r.active = null;
  r.queue = [];
  state.licences = state.licences.filter((l) => l.companyId !== co);
  for (const p of state.patents) {
    if (p.expired || p.holder !== co) continue;
    p.holder = null;
    const reserve = licenceTerms(p.nodeId).upfrontCents * RESEARCH.lotReserveFactor;
    openLot(state, { kind: 'patent', nodeId: p.nodeId, fromCompanyId: co }, null, reserve, events);
  }
}

/** The lot's winner holds the patent for the rest of its term, licences included; unsold, it ends. */
export function settlePatentLot(state: GameState, nodeId: NodeId, winner: CompanyId | null): void {
  const patent = patentOn(state, nodeId);
  if (!patent) return;
  if (winner === null) return expire(state, patent);
  patent.holder = winner;
  state.licences = state.licences.filter((l) => l.companyId !== winner || l.nodeId !== nodeId);
  learn(state, winner, nodeId);
}
