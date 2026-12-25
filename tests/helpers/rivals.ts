import { fail, type Command } from '../../src/sim/commands';
import { cashAccount, companyOf, type CompanyId } from '../../src/sim/companies';
import { applyCommand, createGame } from '../../src/sim/engine';
import { cashIn, cashOut } from '../../src/sim/finance/books';
import { balance } from '../../src/sim/ledger';
import { decide } from '../../src/sim/rivals/ai';
import type { GameState } from '../../src/sim/state';

/** The player's company on seed 42, with its five rivals. */
export function contested(): GameState {
  const s = createGame(42);
  applyCommand(s, { t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
  return s;
}

/** The commands of one decision that a rival carries out; those not allowed are refused. */
export function decision(s: GameState, co: CompanyId, allow?: Command['t'][]): Command[] {
  const sent: Command[] = [];
  decide(s, companyOf(s, co)!, (state, cmd, actor) => {
    if (allow && !allow.includes(cmd.t)) return fail('NOT_OWNED');
    const result = applyCommand(state, cmd, actor);
    if (result.ok) sent.push(cmd);
    return result;
  });
  return sent;
}

export const charterOf = (s: GameState, co: CompanyId) => companyOf(s, co)!.charterSectionId;
export const cash = (s: GameState, co: CompanyId) => balance(s.ledger, cashAccount(co));

/** Leaves a company with this much cash. */
export function setCash(s: GameState, co: CompanyId, cents: number): void {
  const now = cash(s, co);
  if (now > cents) {
    cashOut(s, co, now - cents, { to: 'expense', line: 'other' }, 'operating');
  } else {
    cashIn(s, co, cents - now, { to: 'revenue', line: 'other' }, 'operating');
  }
}
