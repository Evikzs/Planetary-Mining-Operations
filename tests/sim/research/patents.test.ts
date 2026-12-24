import { describe, expect, it } from 'vitest';
import { alertText, newsText } from '../../../src/data/copy';
import { NODE_IDS, NODES, type NodeId, type ResearchId } from '../../../src/data/research';
import { cashAccount, companyOf, PLAYER, type CompanyId } from '../../../src/sim/companies';
import type { CommandResult } from '../../../src/sim/commands';
import { applyCommand } from '../../../src/sim/engine';
import type { SimEvent } from '../../../src/sim/events';
import { booksBalanced, cashOut } from '../../../src/sim/finance/books';
import { checkInvariants } from '../../../src/sim/invariants';
import { balance } from '../../../src/sim/ledger';
import { hasNode, modifiersOf } from '../../../src/sim/research/modifiers';
import {
  expirePatents,
  licenceTerms,
  payRoyalties,
  settlePatentLot,
} from '../../../src/sim/research/patents';
import { addPoints, nodeStatus } from '../../../src/sim/research/research';
import { patentOn } from '../../../src/sim/research/state';
import { researchView } from '../../../src/sim/research/view';
import { bankrupt } from '../../../src/sim/rivals/solvency';
import type { GameState } from '../../../src/sim/state';
import { worldOf } from '../../../src/sim/world/luna';
import { addTestCompany } from '../../helpers/companies';
import { founded, HOME, research, run } from '../../helpers/game';

/** 2091-04-01 00:00: the first month's end. */
const APRIL_1 = 44_340;
const DAY = 24 * 60;
const X4 = { upfrontCents: 2_100_000, royaltyCents: 210_000 };

/** The player and companies 1 and 2, each on a charter of its own. */
function rivalry(): GameState {
  const s = founded();
  const far = worldOf(s).sections.filter(
    (x) => x.id !== HOME && !x.neighbors.includes(HOME) && x.neighbors.length > 0,
  );
  addTestCompany(s, 1, far[0]!.id);
  addTestCompany(s, 2, far[20]!.id);
  return s;
}

const lab = (s: GameState, co: CompanyId = PLAYER) => companyOf(s, co)!.research;
const cash = (s: GameState, co: CompanyId) => balance(s.ledger, cashAccount(co));
const pick = (s: GameState, nodeId: ResearchId, co: CompanyId = PLAYER) =>
  applyCommand(s, { t: 'research', nodeId }, co);
const buy = (s: GameState, nodeId: NodeId, co: CompanyId = PLAYER) =>
  applyCommand(s, { t: 'buyLicence', nodeId }, co);
const ok: CommandResult = { ok: true };
const no = (error: Extract<CommandResult, { ok: false }>['error']): CommandResult => ({
  ok: false,
  error,
});
function points(s: GameState, co: CompanyId, plain: number): SimEvent[] {
  const events: SimEvent[] = [];
  addPoints(s, co, plain, 0, events);
  return events;
}

/** Company 1 finishes X1 and X4, and so holds X4's patent. */
function patented(s = rivalry()): GameState {
  research(s, ['X1'], 1);
  expect(pick(s, 'X4', 1)).toEqual(ok);
  points(s, 1, 700);
  expect(patentOn(s, 'X4')?.holder).toBe(1);
  return s;
}

const whole = (s: GameState) => {
  expect(checkInvariants(s)).toEqual([]);
};

describe('patents', () => {
  it('the first to finish a patentable node holds it for 720 days', () => {
    const s = rivalry();
    pick(s, 'X1', 1);
    points(s, 1, 300);
    expect(s.patents).toEqual([]);
    pick(s, 'X4', 1);
    const events = points(s, 1, 700);
    expect(s.patents).toEqual([
      {
        nodeId: 'X4',
        holder: 1,
        grantedTick: s.tick,
        expiresTick: s.tick + 720 * DAY,
        expired: false,
      },
    ]);
    expect(events).toContainEqual({ t: 'patentGranted', companyId: 1, nodeId: 'X4' });
    expect(nodeStatus(s, 1, 'X4')).toBe('done');
    expect(nodeStatus(s, PLAYER, 'X4')).toBe('patented');
  });

  it("a rival's patent drops the node from the queue and freezes its points", () => {
    const s = rivalry();
    research(s, ['X1']);
    for (const nodeId of ['X4', 'X6', 'X2'] as const) {
      expect(applyCommand(s, { t: 'queueResearch', nodeId })).toEqual(ok);
    }
    points(s, PLAYER, 500);
    research(s, ['X1'], 1);
    pick(s, 'X4', 1);
    const events = points(s, 1, 700);
    // X6 stood on X4; X2 did not.
    expect(lab(s)).toMatchObject({ active: 'X2', queue: [], progress: { X4: 500 } });
    expect(events).toContainEqual({ t: 'nodeLost', companyId: PLAYER, nodeId: 'X4' });
    expect(events.filter((e) => e.t === 'nodeLost')).toHaveLength(1);
    expect(pick(s, 'X4')).toEqual(no('PATENTED'));
    expect(applyCommand(s, { t: 'queueResearch', nodeId: 'X4' })).toEqual(no('PATENTED'));
    points(s, PLAYER, 100);
    expect(lab(s).progress).toEqual({ X4: 500, X2: 100 });
  });

  it('nobody patents a repeatable or an expired node again', () => {
    const s = patented();
    s.tick += 720 * DAY;
    expirePatents(s, []);
    research(s, ['X1']);
    pick(s, 'X4');
    points(s, PLAYER, 700);
    expect(lab(s).done).toContain('X4');
    expect(patentOn(s, 'X4')).toBeUndefined();
    expect(s.patents).toHaveLength(1);
    const finance = NODE_IDS.filter((id) => NODES[id].branch === 'finance');
    research(s, finance);
    pick(s, 'F+');
    points(s, PLAYER, 6000);
    expect(lab(s).repeats).toEqual({ 'F+': 1 });
    expect(s.patents).toHaveLength(1);
  });
});

describe('licences', () => {
  it('a licence costs 3,000 cents a point and a tenth of it each month', () => {
    expect(licenceTerms('X4')).toEqual(X4);
    expect(licenceTerms('X10')).toEqual({ upfrontCents: 18_000_000, royaltyCents: 1_800_000 });
    const s = patented();
    const before = cash(s, PLAYER);
    expect(buy(s, 'X4')).toEqual(ok);
    expect(cash(s, PLAYER)).toBe(before - X4.upfrontCents);
    expect(s.licences).toEqual([{ nodeId: 'X4', companyId: PLAYER, ...X4, boughtTick: s.tick }]);
    expect(s.pendingEvents).toContainEqual({
      t: 'licenceBought',
      companyId: PLAYER,
      nodeId: 'X4',
      holder: 1,
      cents: X4.upfrontCents,
    });
    payRoyalties(s, []);
    expect(cash(s, PLAYER)).toBe(before - X4.upfrontCents - X4.royaltyCents);
    whole(s);
  });

  it('the holder earns the cash and a point for each LM 200', () => {
    const s = patented();
    const before = cash(s, 1);
    const income = companyOf(s, 1)!.books.period.revenue.other;
    buy(s, 'X4');
    expect(cash(s, 1)).toBe(before + X4.upfrontCents);
    expect(companyOf(s, 1)!.books.period.revenue.other).toBe(income + X4.upfrontCents);
    expect(lab(s, 1).points).toBe(105);
    // Points work at once when something is active.
    pick(s, 'X2', 1);
    payRoyalties(s, []);
    expect(lab(s, 1).progress.X2).toBeCloseTo(115.5, 9);
    whole(s);
  });

  it('a licence works at once, without its needs', () => {
    const s = patented();
    expect(modifiersOf(s, PLAYER).output.mine).toBe(1);
    expect(nodeStatus(s, PLAYER, 'X6')).toBe('locked');
    buy(s, 'X4');
    expect(hasNode(s, PLAYER, 'X4')).toBe(true);
    expect(modifiersOf(s, PLAYER).output.mine).toBeCloseTo(1.05, 9);
    expect(nodeStatus(s, PLAYER, 'X4')).toBe('licensed');
    expect(nodeStatus(s, PLAYER, 'X6')).toBe('available');
  });

  it('no licence on an open, own, held or auctioned node', () => {
    const s = patented();
    expect(buy(s, 'P4')).toEqual(no('NO_LICENCE'));
    expect(buy(s, 'X1')).toEqual(no('NO_LICENCE'));
    expect(buy(s, 'X4', 1)).toEqual(no('NO_LICENCE'));
    expect(buy(s, 'constructor' as NodeId)).toEqual(no('UNKNOWN_ID'));
    expect(buy(s, 'X4')).toEqual(ok);
    expect(buy(s, 'X4')).toEqual(no('NO_LICENCE'));
    expect(s.licences).toHaveLength(1);
    bankrupt(s, 1, []);
    expect(buy(s, 'X4', 2)).toEqual(no('NO_LICENCE'));
  });

  it('a licence needs its whole price in cash', () => {
    const s = patented();
    cashOut(s, PLAYER, cash(s, PLAYER) - X4.upfrontCents + 1, { to: 'asset' }, 'investing');
    expect(buy(s, 'X4')).toEqual(no('INSUFFICIENT_CASH'));
    expect(s.licences).toEqual([]);
    expect(lab(s, 1).points).toBe(0);
  });

  it('a missed royalty ends the licence and leaves no debt', () => {
    const s = patented();
    buy(s, 'X4');
    buy(s, 'X4', 2);
    pick(s, 'X6');
    points(s, PLAYER, 40);
    cashOut(s, PLAYER, cash(s, PLAYER), { to: 'expense', line: 'other' }, 'operating');
    companyOf(s, PLAYER)!.credit.rating = 'D';
    const holder = cash(s, 1);
    const events: SimEvent[] = [];
    payRoyalties(s, events);
    expect(events).toEqual([{ t: 'licenceLost', companyId: PLAYER, nodeId: 'X4' }]);
    expect(s.licences.map((l) => l.companyId)).toEqual([2]);
    expect(cash(s, 1)).toBe(holder + X4.royaltyCents);
    expect(companyOf(s, PLAYER)!.credit.overdueCents).toBe(0);
    expect(companyOf(s, PLAYER)!.credit.default).toBeNull();
    expect(modifiersOf(s, PLAYER).output.mine).toBe(1);
    // What stood on the licence stops; its points wait.
    expect(lab(s)).toMatchObject({ active: null, progress: { X6: 40 } });
    whole(s);
  });

  it('royalties fall due before the month closes', () => {
    const s = patented();
    buy(s, 'X4');
    run(s, (APRIL_1 - 60 - s.tick) / 60, 'coarse');
    expect(s.licences).toHaveLength(1);
    const books = companyOf(s, PLAYER)!.books;
    // Nothing but the upfront price until the month ends.
    expect(books.period.expense.fees).toBe(X4.upfrontCents);
    run(s, 1, 'coarse');
    const due = X4.upfrontCents + X4.royaltyCents;
    expect(books.closed[0]!.income.expense.fees).toBe(due);
    expect(companyOf(s, 1)!.books.closed[0]!.income.revenue.other).toBe(due);
    whole(s);
  });

  it('at expiry the node opens, licensees keep it and frozen points count again', () => {
    const s = rivalry();
    research(s, ['X1']);
    pick(s, 'X4');
    points(s, PLAYER, 500);
    patented(s);
    buy(s, 'X4', 2);
    s.tick += 720 * DAY - 1;
    const events: SimEvent[] = [];
    expirePatents(s, events);
    expect(events).toEqual([]);
    s.tick += 1;
    expirePatents(s, events);
    expect(events).toEqual([{ t: 'patentExpired', nodeId: 'X4' }]);
    expect(s.licences).toEqual([]);
    expect(lab(s, 2).done).toEqual(['X4']);
    expect(modifiersOf(s, 2).output.mine).toBeCloseTo(1.05, 9);
    expect(nodeStatus(s, PLAYER, 'X4')).toBe('available');
    pick(s, 'X4');
    points(s, PLAYER, 200);
    expect(lab(s).done).toEqual(['X1', 'X4']);
    // Said once.
    expirePatents(s, events);
    expect(events).toHaveLength(1);
  });
});

describe('patents at auction', () => {
  const patentLot = (s: GameState) => s.auctions.find((a) => a.lot.kind === 'patent')!;

  it("a bankrupt holder's patents go to auction at twice the licence fee", () => {
    const s = patented();
    buy(s, 'X4');
    buy(s, 'X4', 2);
    pick(s, 'X2', 1);
    const events: SimEvent[] = [];
    bankrupt(s, 1, events);
    expect(patentLot(s)).toMatchObject({
      lot: { kind: 'patent', nodeId: 'X4', fromCompanyId: 1 },
      openedBy: null,
      reserveCents: 4_200_000,
      status: 'open',
    });
    expect(events).toContainEqual({
      t: 'auctionOpened',
      auctionId: patentLot(s).id,
      sectionId: null,
      nodeId: 'X4',
      companyId: null,
    });
    expect(lab(s, 1)).toMatchObject({ active: null, queue: [] });
    // Nobody holds it now: the licences run on and no royalty falls due.
    expect(patentOn(s, 'X4')?.holder).toBeNull();
    expect(hasNode(s, PLAYER, 'X4')).toBe(true);
    const before = cash(s, PLAYER);
    payRoyalties(s, []);
    expect(cash(s, PLAYER)).toBe(before);
    whole(s);
  });

  it("a bankrupt company's own licences end", () => {
    const s = patented();
    buy(s, 'X4', 2);
    bankrupt(s, 2, []);
    expect(s.licences).toEqual([]);
    whole(s);
  });

  it('the winner takes the patent, its term and its licences', () => {
    const s = patented();
    const { expiresTick } = patentOn(s, 'X4')!;
    buy(s, 'X4');
    buy(s, 'X4', 2);
    bankrupt(s, 1, []);
    const a = patentLot(s);
    const before = cash(s, 2);
    expect(applyCommand(s, { t: 'placeBid', auctionId: a.id, amountCents: 4_200_000 }, 2)).toEqual(
      ok,
    );
    const events = run(s, a.endTick - s.tick);
    expect(a).toMatchObject({ status: 'won', winner: 2, priceCents: 4_200_000 });
    expect(cash(s, 2)).toBeLessThanOrEqual(before - 4_200_000);
    expect(events).toContainEqual({
      t: 'auctionWon',
      auctionId: a.id,
      companyId: 2,
      sectionId: null,
      nodeId: 'X4',
      amountCents: 4_200_000,
    });
    expect(events.some((e) => e.t === 'sectionBought')).toBe(false);
    expect(patentOn(s, 'X4')).toMatchObject({ holder: 2, expiresTick });
    // It knows the node now; its own licence is over and the player's goes on, paid to it.
    expect(lab(s, 2).done).toEqual(['X4']);
    expect(s.licences.map((l) => l.companyId)).toEqual([PLAYER]);
    const held = cash(s, 2);
    payRoyalties(s, []);
    expect(cash(s, 2)).toBe(held + X4.royaltyCents);
    whole(s);
  });

  it('an unsold patent expires at once', () => {
    const s = patented();
    buy(s, 'X4', 2);
    bankrupt(s, 1, []);
    const a = patentLot(s);
    const events = run(s, a.endTick - s.tick);
    expect(a.status).toBe('unsold');
    expect(events).toContainEqual({
      t: 'auctionUnsold',
      auctionId: a.id,
      sectionId: null,
      nodeId: 'X4',
    });
    expect(patentOn(s, 'X4')).toBeUndefined();
    expect(lab(s, 2).done).toEqual(['X4']);
    expect(s.licences).toEqual([]);
    whole(s);
  });

  it('a patent that runs out under the hammer is sold to nobody', () => {
    const s = patented();
    patentOn(s, 'X4')!.expiresTick = s.tick + 60;
    bankrupt(s, 1, []);
    const a = patentLot(s);
    applyCommand(s, { t: 'placeBid', auctionId: a.id, amountCents: 4_200_000 });
    const before = cash(s, PLAYER);
    run(s, a.endTick - s.tick);
    expect(a.status).toBe('unsold');
    expect(cash(s, PLAYER)).toBeGreaterThan(before - 1_000_000);
    expect(lab(s).done).toEqual([]);
    settlePatentLot(s, 'X4', PLAYER);
    expect(lab(s).done).toEqual([]);
  });
});

describe('what the player hears and sees', () => {
  it('says each patent event in a plain sentence', () => {
    const name = (id: number) => (id === PLAYER ? 'You' : `Rival ${id}`);
    const say = (e: SimEvent) => newsText({ ...e, tick: 0 }, name);
    expect(say({ t: 'patentGranted', companyId: 1, nodeId: 'X4' })).toBe(
      'Rival 1 patented Ore sorting.',
    );
    expect(
      say({ t: 'licenceBought', companyId: PLAYER, nodeId: 'X4', holder: 1, cents: 2_100_000 }),
    ).toBe('You bought a licence for Ore sorting from Rival 1 for LM 21,000.00.');
    expect(say({ t: 'licenceLost', companyId: 2, nodeId: 'X4' })).toBe(
      'Rival 2 missed a royalty and lost the licence for Ore sorting.',
    );
    expect(say({ t: 'patentExpired', nodeId: 'X4' })).toBe(
      'The patent on Ore sorting ran out. Anyone may research it now.',
    );
    const lot = { auctionId: 9, sectionId: null, nodeId: 'X4' } as const;
    expect(say({ t: 'auctionOpened', ...lot, companyId: null })).toBe(
      'The patent on Ore sorting is up for auction.',
    );
    expect(say({ t: 'auctionWon', ...lot, companyId: 2, amountCents: 4_200_000 })).toBe(
      'Rival 2 won the patent on Ore sorting for LM 42,000.00.',
    );
    expect(say({ t: 'auctionUnsold', ...lot })).toBe(
      'The patent on Ore sorting found no buyer. Anyone may research it now.',
    );
    const names = { building: () => null, belt: () => null };
    expect(alertText({ t: 'licenceLost', companyId: PLAYER, nodeId: 'X4' }, names)).toBe(
      'You missed a royalty and lost the licence for Ore sorting.',
    );
    expect(alertText({ t: 'nodeLost', companyId: PLAYER, nodeId: 'X4' }, names)).toBe(
      'Another company patented Ore sorting first. Your points on it wait until the patent runs out.',
    );
  });

  it('news and alerts carry them', () => {
    const s = patented();
    buy(s, 'X4');
    s.pendingEvents.push({ t: 'patentGranted', companyId: 1, nodeId: 'P4' });
    s.pendingEvents.push({ t: 'licenceLost', companyId: PLAYER, nodeId: 'X4' });
    s.pendingEvents.push({ t: 'licenceLost', companyId: 2, nodeId: 'X4' });
    s.pendingEvents.push({ t: 'nodeLost', companyId: PLAYER, nodeId: 'P4' });
    s.pendingEvents.push({ t: 'patentExpired', nodeId: 'P4' });
    run(s, 1);
    expect(s.news.map((n) => n.t)).toEqual([
      'patentExpired',
      'licenceLost',
      'licenceLost',
      'patentGranted',
      'licenceBought',
    ]);
    expect(s.alerts.map((a) => a.t)).toEqual(['nodeLost', 'licenceLost']);
  });

  it('the view shows who holds a patent, what a licence costs and what they bring', () => {
    const s = patented();
    const node = (co: CompanyId, id: NodeId) => researchView(s, co).nodes.find((n) => n.id === id)!;
    const { expiresTick } = patentOn(s, 'X4')!;
    expect(node(PLAYER, 'X4')).toMatchObject({
      status: 'patented',
      patent: { holder: 1, expiresTick },
      licence: X4,
    });
    expect(node(1, 'X4')).toMatchObject({ status: 'done', patent: { holder: 1, expiresTick } });
    expect(node(1, 'X4').licence).toBeUndefined();
    expect(node(PLAYER, 'P4')).toMatchObject({ open: true });
    expect(node(PLAYER, 'X1').open).toBeUndefined();
    expect(node(PLAYER, 'X4').open).toBeUndefined();
    buy(s, 'X4');
    buy(s, 'X4', 2);
    expect(node(PLAYER, 'X4')).toMatchObject({ status: 'licensed', licence: X4 });
    expect(researchView(s, 1)).toMatchObject({
      patentsHeld: 1,
      licencesPaidCents: 0,
      licenceIncomeCents: 2 * X4.royaltyCents,
    });
    expect(researchView(s, PLAYER)).toMatchObject({
      patentsHeld: 0,
      licencesPaidCents: X4.royaltyCents,
      licenceIncomeCents: 0,
    });
    bankrupt(s, 1, []);
    // At auction: no holder, no licence for sale, no royalty.
    expect(node(PLAYER, 'X4').patent).toEqual({ holder: null, expiresTick });
    expect(researchView(s, PLAYER).licencesPaidCents).toBe(0);
    s.licences = [];
    expect(node(PLAYER, 'X4').licence).toBeUndefined();
    expect(booksBalanced(s, PLAYER)).toEqual([]);
  });
});
