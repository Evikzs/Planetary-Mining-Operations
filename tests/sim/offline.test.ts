import { describe, expect, it } from 'vitest';
import { makeBenchState, makeRivalBenchState } from '../../bot/scenes';
import { AUCTION } from '../../src/data/auctions';
import { lotSection, openLot } from '../../src/sim/auctions';
import { OFFLINE } from '../../src/data/balance';
import type { Skill } from '../../src/data/buildings';
import { applyCommand, createGame, step } from '../../src/sim/engine';
import { PLAYER } from '../../src/sim/companies';
import { incomeStatement } from '../../src/sim/finance/statements';
import { cashOut, openBooks, recognize } from '../../src/sim/finance/books';
import { addBuilding, ownSection } from '../../src/sim/build/sections';
import { balance as ledgerBalance } from '../../src/sim/ledger';
import { hashState } from '../../src/sim/hash';
import { awayAlerts, runCatchUp } from '../../src/sim/offline';
import { seatCurrentShift } from '../../src/sim/people/commute';
import { autoAssign, slotsPerShift } from '../../src/sim/people/jobs';
import { addWorker, SKILL_CODE } from '../../src/sim/people/store';
import type { GameState } from '../../src/sim/state';
import { worldOf } from '../../src/sim/world/luna';
import { addTestCompany } from '../helpers/companies';

const world = worldOf({ seed: 42 });
const home = world.foundingSectionId;
const HOUR_MS = 60_000; // one game hour of real time at timescale 1

/** A founded company with a fully staffed mine on ilmenite. */
function withMine(): GameState {
  const s = createGame(42, { rivals: false });
  applyCommand(s, { t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
  const plot = world.plots.find((p) => p.sectionId === home && p.deposit?.goodId === 'ilmenite')!;
  applyCommand(s, { t: 'build', plotId: plot.id, type: 'mine' });
  const mine = s.buildings.find((b) => b.type === 'mine')!;
  mine.status = 'active';
  mine.progress = 1;
  const quarters = s.buildings.find((b) => b.type === 'crewQuarters')!.id;
  for (const [skill, n] of Object.entries(slotsPerShift(s, mine)) as [Skill, number][]) {
    for (let k = 0; k < 3 * n; k++) {
      addWorker(s.people, {
        first: 0,
        last: 0,
        skill: SKILL_CODE[skill],
        level: 1,
        home: quarters,
      });
    }
  }
  autoAssign(s);
  seatCurrentShift(s);
  return s;
}

/**
 * Seed 42 with rivals, 3 game hours before the 2091-04-01 close. The player holds a proxy on one
 * lot and the lowest bid on another, which rival 1's proxy tops; both lots end 2 hours into the
 * window. Then a LM 100,000 loan at BBB, and 8 real hours away at 1x: 480 game hours.
 */
function acrossTheClose() {
  const s = createGame(42);
  applyCommand(s, { t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
  while (s.tick < 44_100) step(s, { mode: 'coarse' }); // 2091-03-31 20:00
  const taken = new Set([
    ...s.sections.map((x) => x.id),
    ...s.auctions.filter((a) => a.status === 'open').map((a) => lotSection(a.lot)),
  ]);
  const [mine, theirs] = world.sections[home]!.neighbors.filter((id) => !taken.has(id));
  for (const sectionId of [mine!, theirs!]) applyCommand(s, { t: 'openAuction', sectionId });
  const lotOn = (id: number) =>
    s.auctions.find((a) => a.status === 'open' && lotSection(a.lot) === id)!;
  const won = lotOn(mine!);
  const lost = lotOn(theirs!);
  applyCommand(s, { t: 'setProxy', auctionId: won.id, ceilingCents: 30_000_000 });
  applyCommand(s, { t: 'placeBid', auctionId: lost.id, amountCents: 3_000_000 });
  // The first rival whose reputation lets it bid tops the player's bid by proxy.
  const rival = s.companies.find(
    (c) =>
      c.kind === 'rival' && c.status === 'active' && c.reputation.luna >= AUCTION.minReputation,
  )!.id;
  expect(
    applyCommand(s, { t: 'setProxy', auctionId: lost.id, ceilingCents: 5_000_000 }, rival),
  ).toEqual({ ok: true });
  while (s.tick < 44_160) step(s, { mode: 'fine' });
  expect(applyCommand(s, { t: 'takeLoan', amountCents: 10_000_000, months: 3 })).toEqual({
    ok: true,
  });
  const books = s.companies[PLAYER]!.books;
  const before = {
    news: new Set(s.news),
    net: books.retainedCents + incomeStatement(books.period).netIncome,
  };
  const summary = runCatchUp(s, 8 * 3_600_000, 1);
  return { s, won, lost, rival, before, summary };
}
let across: ReturnType<typeof acrossTheClose> | undefined;
const scenario = () => (across ??= acrossTheClose());

describe('offline catch-up', () => {
  it('negative time does nothing', () => {
    const s = withMine();
    const before = hashState(s);
    const progress: number[] = [];
    const summary = runCatchUp(s, -5000, 1, (p) => progress.push(p));
    expect(hashState(s)).toBe(before);
    expect(summary.gameHours).toBe(0);
    expect(progress).toEqual([]);
  });

  it('30 real minutes adds exactly 1,800 ticks', () => {
    const s = withMine();
    const summary = runCatchUp(s, 30 * 60_000, 1);
    expect(s.tick).toBe(1800);
    expect(summary).toMatchObject({ gameHours: 30, capped: false, realMsAway: 1_800_000 });
  });

  it('10 hours is capped at 8 (28,800 ticks), capped=true', () => {
    const s = withMine();
    const summary = runCatchUp(s, 10 * 3_600_000, 1);
    expect(s.tick).toBe(28_800);
    expect(summary.capped).toBe(true);
    expect(summary.gameHours).toBe(480);
  });

  it('production during catch-up is 50% (±2%) of the same span online in coarse mode', () => {
    const away = withMine();
    const summary = runCatchUp(away, 24 * HOUR_MS, 1);
    const online = withMine();
    for (let h = 0; h < 24; h++) step(online, { mode: 'coarse' });
    const ratio = (away.stats.producedKg.ilmenite ?? 0) / (online.stats.producedKg.ilmenite ?? 0);
    expect(Math.abs(ratio - 0.5)).toBeLessThanOrEqual(0.02);
    expect(summary.producedKg.ilmenite).toBe(away.stats.producedKg.ilmenite);
  });

  it('is deterministic and reports progress up to 1', () => {
    const a = withMine();
    const b = withMine();
    const progress: number[] = [];
    runCatchUp(a, 60 * HOUR_MS + 25_000, 1, (p) => progress.push(p));
    runCatchUp(b, 60 * HOUR_MS + 25_000, 1);
    expect(hashState(a)).toBe(hashState(b));
    expect(progress.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < progress.length; i++)
      expect(progress[i]!).toBeGreaterThan(progress[i - 1]!);
    expect(progress.at(-1)).toBe(1);
  });

  it('the summary counts cash, output and people', () => {
    const s = withMine();
    const summary = runCatchUp(s, 48 * HOUR_MS, 1);
    expect(summary.producedKg.ilmenite).toBeGreaterThan(0);
    expect(summary.cashDeltaCents).toBeLessThan(0); // wages, no sales
    expect(summary.arrivals).toBeGreaterThanOrEqual(0);
    expect(summary.departures).toBeGreaterThanOrEqual(0);
  });

  it('an 8-hour catch-up across an auction end, a month close and loan interest counts each once', () => {
    const { s, won, summary } = scenario();
    expect(summary.gameHours).toBe(480);
    expect(won).toMatchObject({ status: 'won', winner: PLAYER });
    expect(summary.auctionsWon).toBe(1);
    expect(s.companies[PLAYER]!.books.closed.map((m) => m.label)).toEqual(['2091-03']);
    // LM 100,000 at 3.2% a month (BBB), 480 of a month's 720 hours.
    expect(Math.abs(summary.interestPaidCents - (10_000_000 * 0.032 * 480) / 720)).toBeLessThan(1);
  }, 60_000);

  it('the away summary reports net income, auctions won and lost, and the rating change', () => {
    const { s, lost, rival, before, summary } = scenario();
    const books = s.companies[PLAYER]!.books;
    expect(lost).toMatchObject({ status: 'won', winner: rival });
    expect(summary).toMatchObject({ auctionsWon: 1, auctionsLost: 1, ratingFrom: 'BBB' });
    expect(summary.ratingTo).toBe(s.companies[PLAYER]!.credit.rating);
    expect(summary.ratingTo).not.toBe('BBB');
    expect(summary.netIncomeCents).toBe(
      books.retainedCents + incomeStatement(books.period).netIncome - before.net,
    );
    expect(summary.news.length).toBeGreaterThan(0);
    expect(summary.news.length).toBeLessThanOrEqual(5);
    expect(summary.news.every((n) => !before.news.has(n))).toBe(true);
    expect(summary.news).toEqual(s.news.filter((n) => !before.news.has(n)).slice(0, 5));
  }, 60_000);

  it('an 8-hour catch-up on the rival bench (six companies, 10,000 workers) takes < 10 s', () => {
    const s = makeRivalBenchState(1);
    const t0 = performance.now();
    const summary = runCatchUp(s, OFFLINE.capMs, 1);
    expect(summary.gameHours).toBe(480);
    expect(performance.now() - t0).toBeLessThan(10_000);
  }, 60_000);

  it('the away summary names land lost to a seizure and the debt written off', () => {
    const s = createGame(42, { rivals: false });
    applyCommand(s, { t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
    const next = world.sections[home]!.neighbors[0]!;
    ownSection(s, next, PLAYER);
    openBooks(s, PLAYER);
    // LM 2,000,000 overdue for 23 game hours, and no cash: forced sales cannot cure it.
    const c = s.companies[PLAYER]!;
    cashOut(
      s,
      PLAYER,
      ledgerBalance(s.ledger, 'co:0'),
      { to: 'expense', line: 'other' },
      'operating',
    );
    c.credit.overdueCents += 200_000_000;
    recognize(s, PLAYER, -200_000_000);
    c.credit.default = { sinceTick: s.tick - 23 * 60 };
    c.credit.rating = 'D';
    const summary = runCatchUp(s, 8 * HOUR_MS, 1);
    expect(summary.sectionsLost).toBe(1);
    expect(summary.alerts.map((a) => a.t)).toContain('debtWrittenOff');
  });

  it('a proxy bids on and wins a lot during a catch-up', () => {
    const s = createGame(42, { rivals: false });
    applyCommand(s, { t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
    const rival = world.sections.findLast((x) => x.id !== home)!.id;
    addTestCompany(s, 1, rival);
    const [next] = world.sections[home]!.neighbors;
    const lot = openLot(s, { kind: 'section', sectionId: next! }, null, 3_000_000, []);
    applyCommand(s, { t: 'setProxy', auctionId: lot.id, ceilingCents: 9_000_000 });
    // A rival's proxy that the player's must answer once the player is away.
    lot.proxies.push({ companyId: 1, ceilingCents: 5_000_000 });
    const left = s.tick;
    const summary = runCatchUp(s, 5 * HOUR_MS, 1);
    expect(summary.auctionsWon).toBe(1);
    expect(lot).toMatchObject({ status: 'won', winner: PLAYER });
    expect(lot.bids.filter((b) => b.tick > left).length).toBeGreaterThan(2);
    // One step over the rival's last bid, not the player's ceiling.
    expect(lot.priceCents).toBeGreaterThan(5_000_000 / 1.05);
    expect(lot.priceCents).toBeLessThanOrEqual(5_000_000 * 1.05);
  });

  it('people who leave with an unsold seized section are departures', () => {
    const s = createGame(42, { rivals: false });
    applyCommand(s, { t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
    const next = world.sections[home]!.neighbors[0]!;
    ownSection(s, next, PLAYER);
    openBooks(s, PLAYER);
    const plot = world.plots.find((p) => p.sectionId === next && p.kind === 'build')!;
    const quarters = addBuilding(s, plot, 'crewQuarters', 'active');
    for (let i = 0; i < 7; i++) {
      addWorker(s.people, {
        first: 0,
        last: 0,
        skill: SKILL_CODE.miner,
        level: 1,
        home: quarters.id,
      });
    }
    const c = s.companies[PLAYER]!;
    cashOut(
      s,
      PLAYER,
      ledgerBalance(s.ledger, 'co:0'),
      { to: 'expense', line: 'other' },
      'operating',
    );
    c.credit.overdueCents += 200_000_000;
    recognize(s, PLAYER, -200_000_000);
    c.credit.default = { sinceTick: s.tick };
    // Nobody bids above the reserve, so the section goes back to the Authority.
    openLot(
      s,
      { kind: 'assets', sectionId: next, fromCompanyId: PLAYER },
      null,
      100_000_000,
      [],
    ).endTick = s.tick + 60;
    const summary = runCatchUp(s, 2 * HOUR_MS, 1);
    expect(summary.sectionsLost).toBe(1);
    expect(summary.departures).toBe(7);
  });

  it('keeps one alert per type and section', () => {
    const alerts = awayAlerts([
      { t: 'brownout', companyId: 0, sectionId: 1, factor: 0.5 },
      { t: 'brownout', companyId: 0, sectionId: 1, factor: 0.4 },
      { t: 'brownout', companyId: 0, sectionId: 2, factor: 0.9 },
      { t: 'shortage', companyId: 0, sectionId: 1, need: 'food', daysLeft: 2 },
      { t: 'shortage', companyId: 0, sectionId: 1, need: 'air', daysLeft: 1 },
      { t: 'shortage', companyId: 0, sectionId: 1, need: 'food', daysLeft: 0 },
      { t: 'emigration', companyId: 0, count: 2 },
      { t: 'emigration', companyId: 0, count: 3 },
      { t: 'contractFailed', companyId: 0, contractId: 7 },
      { t: 'buildingCompleted', companyId: 0, buildingId: 4 },
    ]);
    expect(alerts.map((e) => e.t)).toEqual([
      'brownout',
      'brownout',
      'shortage',
      'shortage',
      'emigration',
      'contractFailed',
    ]);
  });

  // Building the bench comes before the timed part, so the test as a whole gets longer than 10 s.
  it('catch-up of 480 game hours with 10,000 workers takes < 10 s', () => {
    const s = makeBenchState(42);
    const start = performance.now();
    const summary = runCatchUp(s, OFFLINE.capMs, 1);
    expect(summary.gameHours).toBe(480);
    expect(performance.now() - start).toBeLessThan(10_000);
  }, 30_000);
});
