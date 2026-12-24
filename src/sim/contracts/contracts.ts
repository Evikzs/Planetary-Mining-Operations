import { COLONY } from '../../data/balance';
import type { GoodId } from '../../data/goods';
import { plotOccupied } from '../build/construction';
import { addBuilding, gridFor, sectionState } from '../build/sections';
import { fail, OK, type CommandResult } from '../commands';
import type { StepContext, System } from '../engine';
import type { SimEvent } from '../events';
import { take } from '../inventory';
import {
  activeCompany,
  bestReputation,
  changeReputation,
  PLAYER,
  sectionOwner,
  type CompanyId,
} from '../companies';
import { presentCrew, releaseWorkers } from '../people/jobs';
import { modifiersOf } from '../research/modifiers';
import { newId, type GameState } from '../state';
import { worldOf } from '../world/luna';
import { connectToNetwork } from '../world/roads';
import { generateOffer } from './generate';
import { boardSize, maxActive } from './rewards';
import { cashIn, releaseGoods } from '../finance/books';

export type ContractType = 'oreDelivery' | 'infrastructure';
export type Issuer = 'Lunar Authority' | 'Shackleton Colony' | 'Peary Settlement';
export type Asset = 'landingPad' | 'commMast' | 'roadDepot' | 'publicSolar';

export type Stage =
  | {
      kind: 'deliver';
      needKg: Partial<Record<GoodId, number>>;
      doneKg: Partial<Record<GoodId, number>>;
    }
  | { kind: 'build'; engineerHours: number; done: number }
  | { kind: 'staff'; technicians: number; hours: number; done: number };

export interface Contract {
  id: number;
  type: ContractType;
  issuer: Issuer;
  status: 'offered' | 'active' | 'completed' | 'failed' | 'abandoned';
  offeredTick: number;
  /** While offered: when the offer lapses. Once accepted: when the work is due. */
  deadlineTick: number;
  /** Game hours the work may take once accepted. */
  hours: number;
  rewardCents: number;
  repGain: number;
  repLoss: number;
  stages: Stage[];
  stageIndex: number;
  plotId: number | null;
  asset: Asset | null;
  /** The company that accepted it; null while offered. */
  holder: CompanyId | null;
  /** Infrastructure tenders go to the owner of the plot's section; ore offers are public. */
  tenderTo: CompanyId | null;
}

const BUILD_CREW = 2;
const ABANDON_REP = 4;
/** Finished contracts kept for the record. */
const FINISHED_KEPT = 20;

const siteOf = (state: GameState, c: Contract) =>
  c.plotId === null
    ? undefined
    : state.buildings.find((b) => b.plotId === c.plotId && b.type === 'contractSite');

/** Gives the site the job slots its current stage needs; the last stage's crew is let go. */
function staffSite(state: GameState, c: Contract): void {
  const site = siteOf(state, c);
  if (!site) return;
  releaseWorkers(state, site.id);
  const stage = c.stages[c.stageIndex];
  site.jobs =
    stage?.kind === 'build'
      ? { engineer: BUILD_CREW }
      : stage?.kind === 'staff'
        ? { technician: stage.technicians }
        : {};
}

function advance(state: GameState, c: Contract): void {
  c.stageIndex++;
  staffSite(state, c);
}

function closeSite(state: GameState, c: Contract): void {
  const site = siteOf(state, c);
  if (!site) return;
  releaseWorkers(state, site.id);
  state.buildings = state.buildings.filter((b) => b !== site);
}

export function acceptContract(
  state: GameState,
  contractId: number,
  actor: CompanyId = PLAYER,
): CommandResult {
  const company = activeCompany(state, actor);
  if (!company) return fail('NOT_FOUNDED');
  const c = state.contracts.find((x) => x.id === contractId && x.status === 'offered');
  if (!c) return fail('UNKNOWN_ID');
  const active = state.contracts.filter((x) => x.status === 'active' && x.holder === actor).length;
  if (active >= maxActive(company.reputation.luna)) return fail('CONTRACT_LIMIT');
  if (c.plotId !== null) {
    const plot = worldOf(state).plots[c.plotId]!;
    const section = sectionState(state, plot.sectionId);
    if (section?.owner !== actor) return fail('NOT_OWNED');
    if (plotOccupied(state, plot.id)) return fail('PLOT_OCCUPIED');
    const road = connectToNetwork(gridFor(state, plot.sectionId), section.roadNet!, plot.dir, () =>
      newId(state),
    );
    if (!road) return fail('NO_ROAD_ACCESS');
    addBuilding(state, plot, 'contractSite', 'active');
  }
  c.status = 'active';
  c.holder = actor;
  c.deadlineTick = state.tick + c.hours * 60;
  staffSite(state, c);
  return OK;
}

/** Hands over what the depot holds toward the current delivery stage. The goods are used up. */
export function deliverContract(
  state: GameState,
  contractId: number,
  sectionId: number,
  actor: CompanyId = PLAYER,
): CommandResult {
  if (!activeCompany(state, actor)) return fail('NOT_FOUNDED');
  const c = state.contracts.find((x) => x.id === contractId);
  if (!c) return fail('UNKNOWN_ID');
  if (c.status === 'active' && c.holder !== actor) return fail('NOT_OWNED');
  const stage = c.stages[c.stageIndex];
  if (c.status !== 'active' || stage?.kind !== 'deliver') return fail('NOT_ACTIVE');
  const section = sectionState(state, sectionId);
  if (section?.owner !== actor) return fail('NOT_OWNED');
  const depot = section.depot;
  let moved = 0;
  for (const [g, need] of Object.entries(stage.needKg) as [GoodId, number][]) {
    const kg = Math.min(need - (stage.doneKg[g] ?? 0), depot[g] ?? 0);
    if (kg <= 0) continue;
    take(depot, g, kg);
    releaseGoods(state, actor, g, kg, 'cogs');
    stage.doneKg[g] = (stage.doneKg[g] ?? 0) + kg;
    moved += kg;
  }
  if (!moved) return fail('INSUFFICIENT_STOCK');
  const entries = Object.entries(stage.needKg) as [GoodId, number][];
  if (entries.every(([g, need]) => (stage.doneKg[g] ?? 0) >= need)) advance(state, c);
  return OK;
}

export function abandonContract(
  state: GameState,
  contractId: number,
  actor: CompanyId = PLAYER,
): CommandResult {
  if (!activeCompany(state, actor)) return fail('NOT_FOUNDED');
  const c = state.contracts.find((x) => x.id === contractId);
  if (!c) return fail('UNKNOWN_ID');
  if (c.status !== 'active') return fail('NOT_ACTIVE');
  if (c.holder !== actor) return fail('NOT_OWNED');
  c.status = 'abandoned';
  changeReputation(state, actor, -ABANDON_REP);
  closeSite(state, c);
  return OK;
}

/** Build stages gain the engineers at work; staff stages gain time while the crew is complete. */
function progress(state: GameState, c: Contract, hours: number): void {
  const stage = c.stages[c.stageIndex];
  const site = siteOf(state, c);
  if (!stage || stage.kind === 'deliver' || !site) return;
  const crew = presentCrew(state, site.id);
  if (stage.kind === 'build') {
    stage.done += crew.engineer * hours;
    if (stage.done >= stage.engineerHours) advance(state, c);
  } else if (crew.technician >= stage.technicians) {
    stage.done += hours;
    if (stage.done >= stage.hours) advance(state, c);
  }
}

/** What a contract pays a company, its contract law included. */
export const contractCents = (state: GameState, c: Contract, co: CompanyId): number =>
  Math.round(c.rewardCents * modifiersOf(state, co).contracts);

function complete(state: GameState, ctx: StepContext, c: Contract): void {
  c.status = 'completed';
  const holder = c.holder ?? PLAYER;
  // The record keeps what was paid.
  c.rewardCents = contractCents(state, c, holder);
  cashIn(state, holder, c.rewardCents, { to: 'revenue', line: 'contracts' }, 'operating');
  if (holder === PLAYER) state.stats.incomeCents += c.rewardCents;
  changeReputation(state, holder, c.repGain);
  if (c.plotId !== null && c.asset) state.clientAssets.push({ plotId: c.plotId, asset: c.asset });
  closeSite(state, c);
  state.colonyPop += ctx.rng.int(...COLONY.growthPerContract);
  ctx.events.push({
    t: 'income',
    plotId: c.plotId,
    cents: c.rewardCents,
    source: 'contract',
    companyId: holder,
  });
  ctx.events.push({ t: 'contractCompleted', contractId: c.id, companyId: holder });
}

export function failContract(state: GameState, events: SimEvent[], c: Contract): void {
  c.status = 'failed';
  changeReputation(state, c.holder ?? PLAYER, -c.repLoss);
  closeSite(state, c);
  events.push({ t: 'contractFailed', contractId: c.id, companyId: c.holder ?? PLAYER });
}

/** Offers on public plots go to whoever owns the section now; with no owner they lapse. */
function updateTenders(state: GameState): void {
  for (const c of state.contracts) {
    if (c.status !== 'offered' || c.plotId === null) continue;
    c.tenderTo = sectionOwner(state, worldOf(state).plots[c.plotId]!.sectionId);
  }
  state.contracts = state.contracts.filter(
    (c) => c.status !== 'offered' || c.plotId === null || c.tenderTo !== null,
  );
}

export const contractsSystem: System = {
  id: 'contracts',
  step(state, ctx) {
    const now = state.tick;
    for (const c of state.contracts) {
      if (c.status !== 'active') continue;
      progress(state, c, ctx.dtMinutes / 60);
      if (c.stageIndex >= c.stages.length) complete(state, ctx, c);
      else if (now > c.deadlineTick) failContract(state, ctx.events, c);
    }
    state.contracts = state.contracts.filter((c) => c.status !== 'offered' || now < c.deadlineTick);
    if (now % 60 === 0) {
      updateTenders(state);
      // Tenders to rivals sit apart: they would crowd the player out of the board.
      const onBoard = state.contracts.filter(
        (c) => c.status === 'offered' && (c.tenderTo ?? PLAYER) === PLAYER,
      ).length;
      if (onBoard < boardSize(bestReputation(state)) && ctx.rng.next() < 0.25) {
        const c = generateOffer(state, ctx.rng);
        state.contracts.push(c);
        ctx.events.push({ t: 'contractOffered', contractId: c.id, tenderTo: c.tenderTo });
      }
    }
    const finished = state.contracts.filter((c) => c.status !== 'offered' && c.status !== 'active');
    if (finished.length > FINISHED_KEPT) {
      const old = new Set(finished.slice(0, finished.length - FINISHED_KEPT));
      state.contracts = state.contracts.filter((c) => !old.has(c));
    }
  },
};
