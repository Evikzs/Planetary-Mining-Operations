import { BUILDINGS, type BuildingTypeId, type RecipeId } from '../../data/buildings';
import { MAX_LEVEL, scaledCost, upgradeCost, upgradeHours } from '../../data/balance';
import type { GoodId } from '../../data/goods';
import { fail, OK, type CommandResult } from '../commands';
import type { System } from '../engine';
import { add, take, type Inventory } from '../inventory';
import { balance } from '../ledger';
import { activeCompany, buildingOwner, cashAccount, PLAYER, type CompanyId } from '../companies';
import { newId, type Building, type GameState, type Priority } from '../state';
import { evictResidents } from '../people/housing';
import { releaseWorkers } from '../people/jobs';
import { worldOf } from '../world/luna';
import { connectToNetwork } from '../world/roads';
import { createBelt, removeBelt, returnInputs } from './belts';
import { addBuilding, gridFor, sectionState } from './sections';
import { cashIn, cashOut, recognize, releaseGoods } from '../finance/books';
import { isUnlocked, modifiersOf } from '../research/modifiers';

const kg = (t: number) => Math.round(t * 1000);

function hasMaterials(depot: Inventory, materials: Partial<Record<GoodId, number>>): boolean {
  return Object.entries(materials).every(([g, t]) => (depot[g as GoodId] ?? 0) >= kg(t));
}

/** Uses the materials up and returns their cost, which goes into the building's. */
function consume(
  state: GameState,
  co: CompanyId,
  depot: Inventory,
  materials: Partial<Record<GoodId, number>>,
): number {
  let basis = 0;
  for (const [g, t] of Object.entries(materials)) {
    take(depot, g as GoodId, kg(t));
    basis += releaseGoods(state, co, g as GoodId, kg(t), 'capitalise');
  }
  return basis;
}

const busy = (b: Building) => b.status === 'constructing' || b.status === 'upgrading';

export function findBuilding(state: GameState, id: number): Building | undefined {
  return state.buildings.find((b) => b.id === id);
}

/** The actor's building, or the failure to report. */
function ownBuilding(state: GameState, id: number, actor: CompanyId): Building | CommandResult {
  if (!activeCompany(state, actor)) return fail('NOT_FOUNDED');
  const b = findBuilding(state, id);
  if (!b) return fail('UNKNOWN_ID');
  return buildingOwner(state, b) === actor ? b : fail('NOT_OWNED');
}

export function plotOccupied(state: GameState, plotId: number): boolean {
  return state.buildings.some((b) => b.plotId === plotId);
}

export function build(
  state: GameState,
  cmd: { plotId: number; type: BuildingTypeId; recipeId?: RecipeId },
  actor: CompanyId = PLAYER,
): CommandResult {
  if (!activeCompany(state, actor)) return fail('NOT_FOUNDED');
  const plot = worldOf(state).plots[cmd.plotId];
  const def = BUILDINGS[cmd.type];
  if (!plot || !def) return fail('UNKNOWN_ID');
  const section = sectionState(state, plot.sectionId);
  if (section?.owner !== actor) return fail('NOT_OWNED');
  if (!isUnlocked(state, actor, cmd.type)) return fail('NEEDS_RESEARCH');
  if (plotOccupied(state, plot.id)) return fail('PLOT_OCCUPIED');
  if (def.plot === 'hub' || def.plot === 'public' || def.plot !== plot.kind) {
    return fail('WRONG_PLOT_KIND');
  }
  if (def.plot === 'deposit' && !def.depositGoods.includes(plot.deposit!.goodId)) {
    return fail('NO_DEPOSIT_MATCH');
  }
  const recipeId = cmd.recipeId ?? def.recipes[0] ?? null;
  if (recipeId !== null && !def.recipes.includes(recipeId)) return fail('INVALID_RECIPE');
  const { build: k } = modifiersOf(state, actor);
  const cost = scaledCost(def.cost, k);
  if (balance(state.ledger, cashAccount(actor)) < cost.cents) return fail('INSUFFICIENT_CASH');
  if (!hasMaterials(section.depot, cost.materials)) return fail('INSUFFICIENT_MATERIALS');
  const road = connectToNetwork(gridFor(state, plot.sectionId), section.roadNet!, plot.dir, () =>
    newId(state),
  );
  if (!road) return fail('NO_ROAD_ACCESS');
  cashOut(state, actor, cost.cents, { to: 'asset' }, 'investing');
  const materials = consume(state, actor, section.depot, cost.materials);
  const building = addBuilding(state, plot, cmd.type, 'constructing', recipeId);
  building.workHours = def.buildHours * k;
  building.costCents = cost.cents + materials;
  building.bookCents = building.costCents;
  if (def.belt) createBelt(state, building);
  state.pendingEvents.push({ t: 'constructionStarted', buildingId: building.id, companyId: actor });
  return OK;
}

export function upgrade(
  state: GameState,
  buildingId: number,
  actor: CompanyId = PLAYER,
): CommandResult {
  const b = ownBuilding(state, buildingId, actor);
  if (!('id' in b)) return b;
  const def = BUILDINGS[b.type];
  if (busy(b)) return fail('BUSY');
  if (b.level >= MAX_LEVEL || def.buildHours === 0) return fail('MAX_LEVEL');
  const { build: k } = modifiersOf(state, actor);
  const cost = scaledCost(upgradeCost(def, b.level), k);
  const section = sectionState(state, b.sectionId)!;
  const cash = cashAccount(actor);
  if (balance(state.ledger, cash) < cost.cents) return fail('INSUFFICIENT_CASH');
  if (!hasMaterials(section.depot, cost.materials)) return fail('INSUFFICIENT_MATERIALS');
  cashOut(state, actor, cost.cents, { to: 'asset' }, 'investing');
  const spent = cost.cents + consume(state, actor, section.depot, cost.materials);
  b.costCents += spent;
  b.bookCents += spent;
  b.status = 'upgrading';
  b.progress = 0;
  b.workHours = upgradeHours(def, b.level) * k;
  state.pendingEvents.push({ t: 'constructionStarted', buildingId: b.id, companyId: actor });
  return OK;
}

/** Moves buffers back to the depot, even past its storage cap: goods never vanish. */
function flushBuffers(state: GameState, b: Building): void {
  const section = sectionState(state, b.sectionId)!;
  for (const buffer of [b.input, b.output]) {
    for (const [g, amount] of Object.entries(buffer)) {
      add(section.depot, g as GoodId, amount);
      delete buffer[g as GoodId];
    }
  }
}

export function demolish(
  state: GameState,
  buildingId: number,
  actor: CompanyId = PLAYER,
): CommandResult {
  const b = ownBuilding(state, buildingId, actor);
  if (!('id' in b)) return b;
  if (b.type === 'depot' || b.type === 'contractSite') return fail('CANNOT_DEMOLISH');
  flushBuffers(state, b);
  removeBelt(state, b);
  releaseWorkers(state, b.id);
  const left = evictResidents(state, b);
  if (left > 0) state.pendingEvents.push({ t: 'emigration', count: left, companyId: actor });
  const refund = Math.round(BUILDINGS[b.type].cost.cents * 0.25);
  cashIn(state, actor, refund, { to: 'asset' }, 'investing');
  recognize(state, actor, refund - b.bookCents);
  state.buildings = state.buildings.filter((x) => x.id !== b.id);
  return OK;
}

export function setRecipe(
  state: GameState,
  buildingId: number,
  recipeId: RecipeId,
  actor: CompanyId = PLAYER,
): CommandResult {
  const b = ownBuilding(state, buildingId, actor);
  if (!('id' in b)) return b;
  if (!BUILDINGS[b.type].recipes.includes(recipeId)) return fail('INVALID_RECIPE');
  if (b.recipeId !== recipeId) {
    flushBuffers(state, b);
    returnInputs(state, b);
    b.recipeId = recipeId;
  }
  return OK;
}

export function setPriority(
  state: GameState,
  buildingId: number,
  priority: Priority,
  actor: CompanyId = PLAYER,
): CommandResult {
  const b = ownBuilding(state, buildingId, actor);
  if (!('id' in b)) return b;
  b.priority = priority;
  state.jobsDirty = true;
  return OK;
}

export const constructionSystem: System = {
  id: 'construction',
  step(state, ctx) {
    for (const b of state.buildings) {
      if (!busy(b)) continue;
      b.progress = Math.min(1, b.progress + ctx.dtMinutes / (b.workHours * 60));
      if (b.progress >= 1 - 1e-9) {
        if (b.status === 'upgrading') b.level++;
        b.status = 'active';
        b.progress = 1;
        b.workHours = 0;
        const companyId = buildingOwner(state, b) ?? PLAYER;
        ctx.events.push({ t: 'buildingCompleted', buildingId: b.id, companyId });
        state.jobsDirty = true;
      }
    }
  },
};
