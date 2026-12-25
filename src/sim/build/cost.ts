import type { BuildingDef } from '../../data/buildings';
import type { GoodId } from '../../data/goods';
import { cashAccount, type CompanyId } from '../companies';
import { cashOut, releaseGoods } from '../finance/books';
import { take, type Inventory } from '../inventory';
import { balance } from '../ledger';
import type { GameState } from '../state';

/** Money, and tonnes of materials from a depot. */
type Cost = BuildingDef['cost'];

const kg = (t: number) => Math.round(t * 1000);
const goods = (cost: Cost) => Object.entries(cost.materials) as [GoodId, number][];

/** What a company lacks for a cost; null when it can pay. */
export function shortFor(
  state: GameState,
  co: CompanyId,
  depot: Inventory,
  cost: Cost,
): 'INSUFFICIENT_CASH' | 'INSUFFICIENT_MATERIALS' | null {
  if (balance(state.ledger, cashAccount(co)) < cost.cents) return 'INSUFFICIENT_CASH';
  return goods(cost).every(([g, t]) => (depot[g] ?? 0) >= kg(t)) ? null : 'INSUFFICIENT_MATERIALS';
}

/** Pays a cost the company can pay; returns the book value it puts into what is built. */
export function pay(state: GameState, co: CompanyId, depot: Inventory, cost: Cost): number {
  cashOut(state, co, cost.cents, { to: 'asset' }, 'investing');
  let cents = cost.cents;
  for (const [g, t] of goods(cost)) {
    take(depot, g, kg(t));
    cents += releaseGoods(state, co, g, kg(t), 'capitalise');
  }
  return cents;
}
