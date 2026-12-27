import { plotOf } from './build/plots';
import { balance } from './ledger';
import type { GameState } from './state';
import { buildingOwner, companyOf, sectionOwner } from './companies';
import { booksBalanced } from './finance/books';
import { patentOn } from './research/state';

/** Debug checks run after every tick in dev builds. */
export function checkInvariants(state: GameState): string[] {
  const problems: string[] = [];
  let sum = 0;
  for (const [id, cents] of Object.entries(state.ledger.balances)) {
    if (!Number.isSafeInteger(cents))
      problems.push(`${id} balance is not a safe integer: ${cents}`);
    if (id !== 'world' && cents < 0) problems.push(`${id} balance is negative: ${cents}`);
    sum += cents;
  }
  if (sum !== 0) problems.push(`ledger does not balance: sum ${sum}`);
  const stocks = [
    ...state.sections.map((s) => [`depot ${s.id}`, s.depot] as const),
    ...state.buildings.flatMap((b) => [
      [`building ${b.id} input`, b.input] as const,
      [`building ${b.id} output`, b.output] as const,
    ]),
  ];
  for (const [where, inv] of stocks) {
    for (const [g, kg] of Object.entries(inv)) {
      if (!Number.isSafeInteger(kg) || kg < 0) problems.push(`${where} ${g} is invalid: ${kg}`);
    }
  }
  const p = state.people;
  const buildingIds = new Set(state.buildings.map((b) => b.id));
  for (let i = 0; i < p.count; i++) {
    const m = p.morale[i]!;
    if (!(m >= 0 && m <= 100)) problems.push(`worker ${p.id[i]} morale is invalid: ${m}`);
    const h = p.home[i]!;
    if (h !== -1 && !buildingIds.has(h))
      problems.push(`worker ${p.id[i]} lives in missing building ${h}`);
    const j = p.job[i]!;
    if (j !== -1 && !buildingIds.has(j))
      problems.push(`worker ${p.id[i]} works at missing building ${j}`);
    if (p.present[i]! > 2) problems.push(`worker ${p.id[i]} presence is invalid: ${p.present[i]}`);
  }
  for (const o of state.orders) {
    if (o.escrowCents !== balance(state.ledger, `escrow:${o.id}`))
      problems.push(`order ${o.id} escrow ${o.escrowCents} does not match its account`);
    if (!Number.isSafeInteger(o.escrowKg) || o.escrowKg < 0)
      problems.push(`order ${o.id} holds invalid goods: ${o.escrowKg}`);
  }
  for (const o of state.shareOrders) {
    if (o.escrowCents !== balance(state.ledger, `escrow:${o.id}`))
      problems.push(`share order ${o.id} escrow ${o.escrowCents} does not match its account`);
  }
  for (const l of state.listings) {
    let held = l.treasury;
    for (const h of state.holdings) if (h.companyId === l.companyId) held += h.shares;
    if (held > l.outstanding)
      problems.push(`company ${l.companyId}: ${held} shares held of ${l.outstanding} outstanding`);
  }
  for (const l of state.licences) {
    const patent = patentOn(state, l.nodeId);
    if (!patent) problems.push(`company ${l.companyId} licenses ${l.nodeId}, which has no patent`);
    if (patent?.holder === l.companyId)
      problems.push(`company ${l.companyId} licenses its own patent on ${l.nodeId}`);
  }
  for (const p of state.patents) {
    if (p.expired || p.holder === null) continue;
    if (companyOf(state, p.holder)?.status !== 'active')
      problems.push(`the patent on ${p.nodeId} is held by ${p.holder}, which does not trade`);
  }
  for (const h of state.haulers) {
    const garage = state.buildings.find((b) => b.id === h.garageId);
    const owner = garage?.type === 'roverGarage' ? buildingOwner(state, garage) : null;
    if (owner === null) {
      problems.push(`hauler ${h.id} has no garage`);
      continue;
    }
    if (h.run && (!Number.isSafeInteger(h.run.kg) || h.run.kg < 0))
      problems.push(`hauler ${h.id} carries invalid goods: ${h.run.kg}`);
    for (const id of h.run?.hops ?? [h.at]) {
      if (sectionOwner(state, id) !== owner)
        problems.push(`hauler ${h.id} is in section ${id}, which company ${owner} does not own`);
    }
    const route = state.haulRoutes.find((r) => r.id === h.routeId);
    if (h.routeId !== null && route?.companyId !== owner)
      problems.push(`hauler ${h.id} serves route ${h.routeId}, which company ${owner} has not set`);
  }
  for (const d of state.digs) {
    const { givenKg, soilCents } = d;
    if (!Number.isSafeInteger(givenKg) || givenKg < 0 || givenKg > d.kg)
      problems.push(`dig ${d.id} has given ${givenKg} of ${d.kg} kg`);
    if (!Number.isSafeInteger(soilCents) || soilCents < 0 || (givenKg === d.kg && soilCents > 0))
      problems.push(`dig ${d.id} keeps ${soilCents} cents for ${d.kg - givenKg} kg`);
  }
  for (const s of state.sections) {
    const digs = state.digs.filter((d) => d.sectionId === s.id);
    const cents = digs.reduce((sum, d) => sum + d.landCents + d.soilCents, 0);
    if (s.landCents < cents)
      problems.push(`section ${s.id} is worth ${s.landCents} cents, its digs ${cents}`);
  }
  for (const b of state.buildings) {
    if (!plotOf(state, b.plotId))
      problems.push(`building ${b.id} stands on missing plot ${b.plotId}`);
  }
  for (const c of state.companies) problems.push(...booksBalanced(state, c.id));
  return problems;
}
