import { describe, expect, it } from 'vitest';
import { AUCTION } from '../../../src/data/auctions';
import { STOP_DWELL_MINUTES, upgradeCost } from '../../../src/data/balance';
import { BUILDINGS, type BuildingTypeId } from '../../../src/data/buildings';
import type { NodeId } from '../../../src/data/research';
import { ROVER_SPEED } from '../../../src/shared/scale';
import { bidScore, minBidCents } from '../../../src/sim/auctions';
import { inputTargetsKg, nominalOutputTph, outputCapsKg } from '../../../src/sim/build/buffers';
import { sectionPower } from '../../../src/sim/build/power';
import { plotRoute } from '../../../src/sim/build/routes';
import { sectionState, storageCapKg } from '../../../src/sim/build/sections';
import { cashAccount, companyOf, PLAYER } from '../../../src/sim/companies';
import { applyCommand } from '../../../src/sim/engine';
import { creditLimitCents, loanRateFor } from '../../../src/sim/finance/credit';
import { checkInvariants } from '../../../src/sim/invariants';
import { balance } from '../../../src/sim/ledger';
import {
  hasNode,
  isUnlocked,
  modifiersAt,
  modifiersOf,
  NEUTRAL,
} from '../../../src/sim/research/modifiers';
import type { Building, GameState } from '../../../src/sim/state';
import { buildUiSnapshot } from '../../../src/sim/views';
import { worldOf } from '../../../src/sim/world/luna';
import { addTestCompany } from '../../helpers/companies';
import { founded, HOME, place, research, run, staff } from '../../helpers/game';

const cash = (s: GameState) => balance(s.ledger, cashAccount(PLAYER));
const depot = (s: GameState) => sectionState(s, HOME)!.depot;

/** The same scene twice: without and with the nodes. */
function pair<T>(ids: NodeId[], scene: (s: GameState) => T): [T, T] {
  const plain = founded();
  const ahead = founded();
  research(ahead, ids);
  return [scene(plain), scene(ahead)];
}

/** An hour of one building's work on a full input buffer, cut off from its belt. */
function hour(type: BuildingTypeId, input: Building['input']) {
  return (s: GameState) => {
    for (let i = 0; i < 4; i++) place(s, 'solarArray');
    const b = place(s, type);
    s.belts = [];
    b.beltId = null;
    b.input = { ...input };
    s.buildings.filter((x) => x.type === 'solarArray').forEach((x) => staff(s, x));
    staff(s, b);
    run(s, 60);
    return b;
  };
}

describe('modifiers', () => {
  it('a node changes only what it names', () => {
    const [plain, ahead] = pair(['X1'], (s) => ({
      mine: nominalOutputTph(s, place(s, 'mine')),
      scoop: nominalOutputTph(s, place(s, 'regolithScoop')),
      caps: outputCapsKg(
        s,
        s.buildings.find((b) => b.type === 'mine')!,
      ),
    }));
    const [good] = Object.keys(plain.mine) as (keyof typeof plain.mine)[];
    expect(ahead.mine[good!]).toBeCloseTo(plain.mine[good!]! * 1.05, 9);
    expect(ahead.caps[good!]).toBe(Math.round(plain.caps[good!]! * 1.05));
    expect(ahead.scoop).toEqual(plain.scoop);
  });

  it('better processing makes more from the same ore', () => {
    const [plain, ahead] = pair(['P3'], hour('smelter', { ilmenite: 20_000 }));
    expect(ahead.output.steel! / plain.output.steel!).toBeCloseTo(1.1, 2);
    expect(ahead.input.ilmenite).toBe(plain.input.ilmenite);
  });

  it('leaner recipes make the same from less ore', () => {
    const [plain, ahead] = pair(['P5'], hour('smelter', { ilmenite: 20_000 }));
    expect(ahead.output.steel).toBe(plain.output.steel);
    expect((20_000 - ahead.input.ilmenite!) / (20_000 - plain.input.ilmenite!)).toBeCloseTo(
      0.95,
      2,
    );
    const s = founded();
    const b = place(s, 'smelter');
    const target = inputTargetsKg(s, b).ilmenite!;
    research(s, ['P5']);
    expect(inputTargetsKg(s, b).ilmenite).toBe(Math.round(target * 0.95));
  });

  it('power, belts and storage follow their nodes', () => {
    const [kw, less] = pair(['P1'], (s) => {
      place(s, 'smelter');
      place(s, 'mine');
      return sectionPower(s, HOME).demandKw;
    });
    expect(kw - less).toBeCloseTo(-BUILDINGS.smelter.powerKw * 0.1, 6);
    const [batch, bigger] = pair(['L1'], (s) => {
      const mine = place(s, 'mine');
      mine.output = { ilmenite: 5_000 };
      run(s, 1);
      return s.belts.find((x) => x.buildingId === mine.id)!.out.batches[0]!.kg;
    });
    expect([batch, bigger]).toEqual([500, 575]);
    const [cap, more] = pair(['L4'], (s) => storageCapKg(s, HOME));
    expect(more).toBe(cap * 1.2);
  });

  it('rapid site prep cuts the price, the materials and the hours of builds and upgrades', () => {
    const s = founded();
    research(s, ['E4']);
    const world = worldOf(s);
    const free = world.plots.find(
      (p) =>
        p.sectionId === HOME && p.kind === 'build' && !s.buildings.some((b) => b.plotId === p.id),
    )!;
    const before = {
      cash: cash(s),
      prefab: depot(s).prefabStructures!,
      glass: depot(s).glass ?? 0,
    };
    const def = BUILDINGS.warehouse;
    expect(applyCommand(s, { t: 'build', plotId: free.id, type: 'warehouse' })).toEqual({
      ok: true,
    });
    const b = s.buildings.find((x) => x.plotId === free.id)!;
    expect(before.cash - cash(s)).toBe(Math.round(def.cost.cents * 0.8));
    expect(before.prefab - depot(s).prefabStructures!).toBe(
      Math.round(def.cost.materials.prefabStructures! * 800),
    );
    expect(b.workHours).toBeCloseTo(def.buildHours * 0.8, 9);
    b.status = 'active';
    b.workHours = 0;
    const mid = cash(s);
    expect(applyCommand(s, { t: 'upgrade', buildingId: b.id })).toEqual({ ok: true });
    expect(mid - cash(s)).toBe(Math.round(upgradeCost(def, 1).cents * 0.8));
    expect(b.workHours).toBeCloseTo(def.buildHours * 0.5 * 0.8, 9);
    expect(checkInvariants(s)).toEqual([]);
    expect(buildUiSnapshot(s).buildFactor).toBeCloseTo(0.8, 9);
  });

  it('shift rotas lift morale by 3 points', () => {
    const [plain, ahead] = pair(['S1'], (s) => {
      s.people.morale.fill(90);
      run(s, 3, 'coarse');
      return s.people.morale[0]!;
    });
    expect(ahead - plain).toBeCloseTo(3, 4);
  });

  it('recycling cuts a day of air, water and food by a tenth', () => {
    const [plain, ahead] = pair(['S4'], (s) => {
      const start = { ...depot(s) };
      run(s, 24, 'coarse');
      return (['oxygen', 'potableWater', 'hydroponicProduce'] as const).map(
        (g) => start[g]! - (depot(s)[g] ?? 0),
      );
    });
    plain.forEach((kg, i) => {
      expect(kg).toBeGreaterThan(20);
      expect(Math.abs(ahead[i]! - kg * 0.9)).toBeLessThanOrEqual(1);
    });
  });

  it('route planning speeds the buses, and with them the commute', () => {
    const s = founded();
    research(s, ['L2']);
    run(s, 60);
    const p = s.people;
    const plotOf = (id: number) => s.buildings.find((b) => b.id === id)!.plotId;
    const i = Array.from({ length: p.count }, (_, k) => k).find((k) => p.job[k]! >= 0)!;
    const road = plotRoute(s, HOME, plotOf(p.home[i]!), plotOf(p.job[i]!))!;
    expect(p.commuteMin[i]).toBeCloseTo(road.length / (ROVER_SPEED * 1.1) + STOP_DWELL_MINUTES, 4);
    expect(s.trips.length).toBeGreaterThan(0);
    expect(s.trips.every((t) => Math.abs(t.speed - ROVER_SPEED * 1.1) < 1e-9)).toBe(true);
  });

  it('finance nodes widen the credit line and cut the rate of loans and of the line', () => {
    const [line, wider] = pair(['F2'], (s) => creditLimitCents(s, PLAYER));
    expect(Math.abs(wider - line * 1.2)).toBeLessThanOrEqual(1);
    const [rates, lower] = pair(['F3', 'F5'], (s) => {
      expect(applyCommand(s, { t: 'takeLoan', amountCents: 2_000_000, months: 3 })).toEqual({
        ok: true,
      });
      const loan = s.loans[0]!.ratePerMonth;
      s.loans = [];
      companyOf(s, PLAYER)!.credit.creditDrawnCents = 10_000_000;
      run(s, 24, 'coarse');
      return {
        now: loanRateFor(s, PLAYER)!,
        loan,
        interest: companyOf(s, PLAYER)!.books.period.expense.interest,
      };
    });
    expect(rates.now).toBeCloseTo(0.032, 9);
    expect(lower.now).toBeCloseTo(0.0245, 9);
    expect(lower.loan).toBeCloseTo(0.0245, 9);
    expect(lower.interest / rates.interest).toBeCloseTo(0.0245 / 0.032, 3);
    const s = founded();
    research(s, ['F3']);
    expect(buildUiSnapshot(s).finance!.loanRate).toBeCloseTo(0.0295, 9);
    companyOf(s, PLAYER)!.credit.rating = 'D';
    expect(loanRateFor(s, PLAYER)).toBeNull();
  });

  it('contract law pays 5% more, and the board shows it', () => {
    const s = founded();
    research(s, ['F4']);
    s.contracts = [
      {
        id: s.nextId++,
        type: 'oreDelivery',
        issuer: 'Lunar Authority',
        status: 'offered',
        offeredTick: s.tick,
        deadlineTick: s.tick + 48 * 60,
        hours: 30,
        rewardCents: 100_010,
        repGain: 3,
        repLoss: 5,
        stages: [{ kind: 'deliver', needKg: { glass: 1_000 }, doneKg: {} }],
        stageIndex: 0,
        plotId: null,
        asset: null,
        holder: null,
        tenderTo: null,
      },
    ];
    const id = s.contracts[0]!.id;
    expect(buildUiSnapshot(s).contracts[0]!.rewardCents).toBe(105_011);
    applyCommand(s, { t: 'acceptContract', contractId: id });
    applyCommand(s, { t: 'deliverContract', contractId: id, sectionId: HOME });
    const before = s.stats.incomeCents;
    const events = run(s, 1);
    expect(events.find((e) => e.t === 'income')).toMatchObject({ cents: 105_011 });
    expect(s.stats.incomeCents - before).toBe(105_011);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('exploration nodes add bid weight and halve the listing fee', () => {
    const s = founded();
    research(s, ['E1', 'E2', 'E5']);
    const free = worldOf(s).sections.find((x) => x.id !== HOME)!.id;
    const before = cash(s);
    expect(buildUiSnapshot(s).listingFeeCents).toBe(AUCTION.listingFeeCents / 2);
    applyCommand(s, { t: 'openAuction', sectionId: free });
    expect(before - cash(s)).toBe(AUCTION.listingFeeCents / 2);
    const other = worldOf(s).sections.find(
      (x) => x.id !== HOME && x.id !== free && !x.neighbors.includes(HOME),
    )!.id;
    addTestCompany(s, 1, other);
    const a = s.auctions.at(-1)!;
    const rep = companyOf(s, PLAYER)!.reputation.luna;
    companyOf(s, 1)!.reputation.luna = rep;
    applyCommand(s, { t: 'placeBid', auctionId: a.id, amountCents: 4_000_000 });
    expect(a.bids[0]!.score).toBeCloseTo(4_000_000 * (1 + rep / 200 + 0.08), 3);
    // The rival with the same reputation needs more; the leader's own weight sets the price.
    const need = Math.max(a.bids[0]!.score + AUCTION.minIncrementCents, a.bids[0]!.score * 1.05);
    expect(minBidCents(s, a, 1)).toBe(Math.ceil(need / (1 + rep / 200)));
    applyCommand(s, { t: 'placeBid', auctionId: a.id, amountCents: minBidCents(s, a, 1) }, 1);
    const back = minBidCents(s, a, PLAYER);
    expect(bidScore(back, rep, 0.08)).toBeGreaterThan(a.bids[1]!.score);
    expect(applyCommand(s, { t: 'placeBid', auctionId: a.id, amountCents: back })).toEqual({
      ok: true,
    });
  });

  it('a licence counts like a finished node, and losing it takes the effect away', () => {
    const s = founded();
    expect(hasNode(s, PLAYER, 'X4')).toBe(false);
    s.licences = [
      { nodeId: 'X4', companyId: PLAYER, upfrontCents: 1, royaltyCents: 1, boughtTick: 0 },
    ];
    expect(hasNode(s, PLAYER, 'X4')).toBe(true);
    expect(modifiersOf(s, PLAYER).output.mine).toBeCloseTo(1.05, 9);
    s.licences = [];
    expect(modifiersOf(s, PLAYER).output.mine).toBe(1);
  });

  it('levels of repeatable research add up without end', () => {
    const s = founded();
    const r = companyOf(s, PLAYER)!.research;
    r.repeats = { 'X+': 1 };
    expect(modifiersOf(s, PLAYER).output.iceDrill).toBeCloseTo(1.02, 9);
    r.repeats = { 'X+': 2, 'L+': 1 };
    const m = modifiersOf(s, PLAYER);
    expect(m.output.iceDrill).toBeCloseTo(1.02 ** 2, 9);
    expect(m.output.smelter).toBe(1);
    expect([m.belts, m.haulers]).toEqual([1.02, 1.02]);
  });

  it('a company reads its own nodes; nobody reads none', () => {
    const s = founded();
    const other = worldOf(s).sections.find((x) => x.id !== HOME)!.id;
    addTestCompany(s, 1, other);
    research(s, ['X4', 'F1'], 1);
    expect(modifiersAt(s, other).output.mine).toBeCloseTo(1.05, 9);
    expect(modifiersAt(s, HOME)).toBe(NEUTRAL);
    expect(modifiersAt(s, worldOf(s).sections.at(-1)!.id)).toBe(NEUTRAL);
    expect([isUnlocked(s, 1, 'patentLab'), isUnlocked(s, PLAYER, 'patentLab')]).toEqual([
      true,
      false,
    ]);
    expect(isUnlocked(s, PLAYER, 'researchLab')).toBe(true);
  });
});
