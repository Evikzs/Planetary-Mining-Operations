import { describe, expect, it } from 'vitest';
import { BUILDINGS } from '../../../src/data/buildings';
import { ARCHETYPES } from '../../../src/data/companies';
import { BRANCHES, NODE_IDS, NODES, type NodeId } from '../../../src/data/research';
import { openLot } from '../../../src/sim/auctions';
import { plotOccupied } from '../../../src/sim/build/construction';
import { addBuilding, ownSection, sectionState } from '../../../src/sim/build/sections';
import { fail, type Command } from '../../../src/sim/commands';
import {
  cashAccount,
  companyOf,
  PLAYER,
  type Archetype,
  type CompanyId,
} from '../../../src/sim/companies';
import { applyCommand, createGame, step } from '../../../src/sim/engine';
import { cashIn, cashOut, openBooks } from '../../../src/sim/finance/books';
import { checkInvariants } from '../../../src/sim/invariants';
import { balance } from '../../../src/sim/ledger';
import { payrollCentsPerHour } from '../../../src/sim/people/payroll';
import { addWorker } from '../../../src/sim/people/store';
import { licenceTerms } from '../../../src/sim/research/patents';
import { addPoints } from '../../../src/sim/research/research';
import { decide } from '../../../src/sim/rivals/ai';
import { view } from '../../../src/sim/rivals/options';
import { labs, licenceGainCents, patentValueCents } from '../../../src/sim/rivals/research';
import type { GameState } from '../../../src/sim/state';
import { worldOf } from '../../../src/sim/world/luna';
import { place, research } from '../../helpers/game';

/** The five rivals founded with the player, in id order. */
const RIVAL: Record<Archetype, CompanyId> = {
  expander: 1,
  cautiousMiner: 2,
  financier: 3,
  pirateLinked: 4,
  stateBacked: 5,
};

function founded(): GameState {
  const s = createGame(42);
  applyCommand(s, { t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
  return s;
}

/** The commands of one decision that a rival carries out; those not allowed are refused. */
function decision(s: GameState, co: CompanyId, allow?: Command['t'][]): Command[] {
  const sent: Command[] = [];
  decide(s, companyOf(s, co)!, (state, cmd, actor) => {
    if (allow && !allow.includes(cmd.t)) return fail('NOT_OWNED');
    const result = applyCommand(state, cmd, actor);
    if (result.ok) sent.push(cmd);
    return result;
  });
  return sent;
}

/** What a rival with some points picks next, `done` researched. */
function pickOf(s: GameState, co: CompanyId, done: NodeId[] = []) {
  research(s, done, co);
  addPoints(s, co, 1, 0, []);
  return decision(s, co).flatMap((c) => (c.t === 'research' ? [c.nodeId] : []));
}

const charterOf = (s: GameState, co: CompanyId) => companyOf(s, co)!.charterSectionId;
const cash = (s: GameState, co: CompanyId) => balance(s.ledger, cashAccount(co));
const T1 = NODE_IDS.filter((id) => NODES[id].tier === 1);

/** Leaves a company with this much cash. */
function setCash(s: GameState, co: CompanyId, cents: number): void {
  const now = cash(s, co);
  if (now > cents) {
    cashOut(s, co, now - cents, { to: 'expense', line: 'other' }, 'operating');
  } else {
    cashIn(s, co, cents - now, { to: 'revenue', line: 'other' }, 'operating');
  }
}

/** Another section of the rival's own, away from every other company's. */
function secondSection(s: GameState, co: CompanyId): number {
  const owned = new Set(s.sections.map((x) => x.id));
  const id = worldOf(s).sections.find(
    (x) =>
      !owned.has(x.id) &&
      worldOf(s).plots.some((p) => p.sectionId === x.id && p.deposit?.goodId === 'regolith'),
  )!.id;
  ownSection(s, id, co);
  return id;
}

describe('rivals pick their research', () => {
  it('has a weight for each branch and archetype, as designed', () => {
    const table = Object.fromEntries(
      Object.entries(ARCHETYPES).map(([id, w]) => [id, BRANCHES.map((b) => w.research[b])]),
    );
    expect(table).toEqual({
      expander: [3, 1, 2, 1, 1, 3],
      cautiousMiner: [3, 2, 1, 2, 1, 1],
      financier: [1, 1, 1, 1, 3, 2],
      pirateLinked: [2, 1, 3, 1, 1, 2],
      stateBacked: [2, 2, 2, 3, 1, 1],
    });
  });

  it('each archetype picks by branch weight, half as much again for a free patent, over cost', () => {
    const first: Record<Archetype, NodeId> = {
      expander: 'X1',
      cautiousMiner: 'X1',
      financier: 'F1',
      pirateLinked: 'L1',
      stateBacked: 'S1',
    };
    // Every first-tier node known: X4 and S4 bring patents, F3 weighs three.
    const second: Record<Archetype, NodeId> = {
      expander: 'X4',
      cautiousMiner: 'X4',
      financier: 'F3',
      pirateLinked: 'X4',
      stateBacked: 'S4',
    };
    for (const [archetype, co] of Object.entries(RIVAL) as [Archetype, CompanyId][]) {
      expect(pickOf(founded(), co), archetype).toEqual([first[archetype]]);
      expect(pickOf(founded(), co, T1), archetype).toEqual([second[archetype]]);
    }
  });

  it('ties go to the lower node, and a node somebody holds is left alone', () => {
    // The expander weighs X3, X5 and E2 the same once X4 is taken.
    const s = founded();
    research(s, ['X1'], 5);
    addPoints(s, 5, 700, 0, []);
    expect(applyCommand(s, { t: 'research', nodeId: 'X4' }, 5)).toEqual({ ok: true });
    expect(s.patents[0]).toMatchObject({ nodeId: 'X4', holder: 5 });
    expect(pickOf(s, 1, T1)).toEqual(['X3']);
  });

  it('a rival without labs or points picks nothing', () => {
    const s = founded();
    expect(decision(s, 1).some((c) => c.t === 'research')).toBe(false);
  });
});

describe('rivals build labs', () => {
  const LABS = ['researchLab', 'patentLab'];
  const labsIn = (cmds: Command[]) =>
    cmds.flatMap((c) => (c.t === 'build' && LABS.includes(c.type) ? [c.type] : []));

  /** Rival 1 with goods for any build and a mine at home. */
  function rich(cents = 100_000_000): { s: GameState; home: number } {
    const s = founded();
    const home = charterOf(s, 1);
    for (const g of ['prefabStructures', 'machinery', 'electronics', 'solarPanels'] as const) {
      sectionState(s, home)!.depot[g] = 500_000;
    }
    place(s, 'mine', { sectionId: home });
    openBooks(s, 1);
    setCash(s, 1, cents);
    return { s, home };
  }
  /** A section of the rival's with a scoop at work. */
  const working = (s: GameState) => place(s, 'regolithScoop', { sectionId: secondSection(s, 1) });

  it('a rival with two working sections builds a lab, and a patent lab after F1', () => {
    const { s, home } = rich();
    expect(labsIn(decision(s, 1))).toEqual([]);
    const other = secondSection(s, 1);
    expect(labsIn(decision(s, 1))).toEqual([]);
    place(s, 'regolithScoop', { sectionId: other });
    expect(labsIn(decision(s, 1))).toEqual(['researchLab']);
    // It stands where its people live: nobody rides between sections to work.
    expect(s.buildings.find((b) => b.type === 'researchLab')!.sectionId).toBe(home);
    expect(labsIn(decision(s, 1))).toEqual([]);
    research(s, ['F1'], 1);
    expect(labsIn(decision(s, 1))).toEqual(['patentLab']);
    expect(labsIn(decision(s, 1))).toEqual([]);
  });

  it('two more working sections are worth a second lab, where most people live', () => {
    const { s, home } = rich();
    working(s);
    const outpost = working(s).sectionId;
    const barracks = place(s, 'crewQuarters', { sectionId: outpost });
    addWorker(s.people, { first: 0, last: 0, skill: 0, level: 1, home: barracks.id });
    const due = () => labs(view(s, companyOf(s, 1)!)).map((o) => o.cmd);
    place(s, 'researchLab', { sectionId: home });
    expect(due()).toEqual([]);
    working(s);
    const [cmd] = due();
    expect(cmd).toMatchObject({ t: 'build', type: 'researchLab' });
    const plotId = cmd?.t === 'build' ? cmd.plotId : -1;
    expect(worldOf(s).plots[plotId]!.sectionId).toBe(home);
  });

  it('it keeps the last build plot at home for its first lab', () => {
    const { s, home } = rich();
    const free = () =>
      worldOf(s).plots.filter(
        (p) => p.sectionId === home && p.kind === 'build' && !plotOccupied(s, p.id),
      );
    // More beds than it can fill: only the plots are short.
    while (free().length > 2) place(s, 'crewQuarters', { sectionId: home });
    for (let i = 0; i < 6; i++) decision(s, 1);
    expect(free()).toHaveLength(1);
    const [kept] = free();
    working(s);
    decision(s, 1);
    expect(s.buildings.find((b) => b.plotId === kept!.id)?.type).toBe('researchLab');
  });

  it('it borrows for a lab, and for the goods a lab takes', () => {
    for (const short of [false, true]) {
      const { s, home } = rich(3_000_000);
      if (short) sectionState(s, home)!.depot.electronics = 0;
      openBooks(s, 1);
      working(s);
      // Nothing else waits on cash: every other plot is taken.
      for (const p of worldOf(s).plots) {
        if (sectionState(s, p.sectionId)?.owner !== 1 || plotOccupied(s, p.id)) continue;
        if (p.kind === 'deposit') addBuilding(s, p, 'mine', 'constructing');
      }
      const loans = decision(s, 1, ['takeLoan']).flatMap((c) =>
        c.t === 'takeLoan' ? [c.amountCents] : [],
      );
      expect(loans, short ? 'goods' : 'lab').toHaveLength(1);
    }
  });
});

describe('rivals buy licences', () => {
  /** Rival 5 holds X4; rival 1 has one mine at work. */
  function sorted(): GameState {
    const s = founded();
    research(s, ['X1'], 5);
    addPoints(s, 5, 700, 0, []);
    applyCommand(s, { t: 'research', nodeId: 'X4' }, 5);
    place(s, 'mine', { sectionId: charterOf(s, 1) });
    return s;
  }

  it('weighs what a node brings a month with the buildings it has', () => {
    const s = sorted();
    const co = companyOf(s, 1)!;
    const mine = s.buildings.find((b) => b.type === 'mine' && b.sectionId === charterOf(s, 1))!;
    const { goodId, richness } = worldOf(s).plots[mine.plotId]!.deposit!;
    // 5% of 720 hours of its ore at the last price.
    const month = BUILDINGS.mine.extractTph * richness * s.market[goodId].lastCents * 720;
    const x4 = licenceGainCents(view(s, co), 'X4');
    expect(x4).toBeCloseTo(0.05 * month, 0);
    // More of what the mine makes at its level, with the drill bits it has.
    mine.level = 3;
    research(s, ['X1'], 1);
    expect(licenceGainCents(view(s, co), 'X4')).toBeCloseTo(0.05 * month * 1.7 * 1.05, 0);
    // Nothing it owns drills ice or refines, and belts have no market value.
    expect(licenceGainCents(view(s, co), 'X9')).toBe(0);
    expect(licenceGainCents(view(s, co), 'P4')).toBe(0);
    expect(licenceGainCents(view(s, co), 'L6')).toBe(0);
    // A tenth less air, water and food for its people.
    expect(licenceGainCents(view(s, co), 'S4')).toBeGreaterThan(0);
    // Half a point a month on what it owes.
    expect(licenceGainCents(view(s, co), 'F5')).toBe(0);
    co.credit.creditDrawnCents = 1_000_000;
    expect(licenceGainCents(view(s, co), 'F5')).toBeCloseTo(5_000, 6);
  });

  it('a rival buys a licence that earns 1.5 times its royalty and leaves three days of wages', () => {
    const s = sorted();
    const { upfrontCents } = licenceTerms('X4');
    const wages = 3 * 24 * payrollCentsPerHour(s, 1);
    setCash(s, 1, Math.floor(upfrontCents + wages) - 1);
    expect(decision(s, 1, ['buyLicence'])).toEqual([]);
    setCash(s, 1, Math.ceil(upfrontCents + wages) + 1);
    expect(decision(s, 1, ['buyLicence'])).toEqual([{ t: 'buyLicence', nodeId: 'X4' }]);
    expect(decision(s, 1, ['buyLicence'])).toEqual([]);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('it leaves a licence that does not pay', () => {
    const s = sorted();
    const { royaltyCents } = licenceTerms('X4');
    const mine = s.buildings.find((b) => b.type === 'mine' && b.sectionId === charterOf(s, 1))!;
    const { goodId, richness } = worldOf(s).plots[mine.plotId]!.deposit!;
    const gainPerCent = 0.05 * BUILDINGS.mine.extractTph * richness * 720;
    s.market[goodId].lastCents = Math.floor((1.5 * royaltyCents) / gainPerCent);
    expect(decision(s, 1, ['buyLicence'])).toEqual([]);
    s.market[goodId].lastCents = Math.ceil((1.5 * royaltyCents) / gainPerCent) + 1;
    expect(decision(s, 1, ['buyLicence'])).toHaveLength(1);
  });

  it("bids on a patent what it saves and earns in a year, and nothing for one it can't use", () => {
    const s = sorted();
    const { upfrontCents, royaltyCents } = licenceTerms('X4');
    s.patents[0]!.holder = null;
    setCash(s, 1, 1_000_000_000);
    const lot = { kind: 'patent', nodeId: 'X4', fromCompanyId: 5 } as const;
    const a = openLot(s, lot, null, 1_000_000, []);
    const proxies = () => a.proxies.map((p) => [p.companyId, p.ceilingCents]);
    decision(s, 1);
    // The licence it need not buy, and twelve royalties; the expander bids 30% over that.
    expect(proxies()).toEqual([[1, Math.floor(1.3 * (upfrontCents + 12 * royaltyCents))]]);
    // The financier has no mine: only the player's licence is worth something to it.
    decision(s, 3);
    expect(proxies()).toHaveLength(1);
    s.licences = [{ nodeId: 'X4', companyId: PLAYER, upfrontCents, royaltyCents, boughtTick: 0 }];
    setCash(s, 3, 1_000_000_000);
    decision(s, 3);
    expect(proxies()[1]).toEqual([3, 12 * royaltyCents]);
    // Three months before it runs out, three royalties.
    s.patents[0]!.expiresTick = s.tick + 90 * 24 * 60;
    expect(patentValueCents(view(s, companyOf(s, 3)!), 'X4')).toBe(3 * royaltyCents);
  });
});

describe('the race', () => {
  it('sixty days on seed 42 bring rivals patents', { timeout: 60_000 }, () => {
    const s = founded();
    for (let h = 0; h < 60 * 24; h++) step(s, { mode: 'coarse' });
    const held = s.patents.filter((p) => !p.expired && p.holder !== null && p.holder !== PLAYER);
    expect(held.length).toBeGreaterThanOrEqual(2);
    expect(checkInvariants(s)).toEqual([]);
  });
});
