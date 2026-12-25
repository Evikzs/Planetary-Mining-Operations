import { describe, expect, it } from 'vitest';
import { plotOccupied } from '../../../src/sim/build/construction';
import { addBuilding, ownSection, sectionState } from '../../../src/sim/build/sections';
import type { Command } from '../../../src/sim/commands';
import { cashAccount, PLAYER, type CompanyId } from '../../../src/sim/companies';
import type { Contract } from '../../../src/sim/contracts/contracts';
import { applyCommand, createGame, step, SYSTEMS, type System } from '../../../src/sim/engine';
import type { SimEvent } from '../../../src/sim/events';
import { cashOut, openBooks } from '../../../src/sim/finance/books';
import { BUILDINGS, type BuildingTypeId } from '../../../src/data/buildings';
import { balance } from '../../../src/sim/ledger';
import { payrollCentsPerHour } from '../../../src/sim/people/payroll';
import { hashState } from '../../../src/sim/hash';
import { checkInvariants } from '../../../src/sim/invariants';
import { createRivalsSystem, decide, decisionMinute } from '../../../src/sim/rivals/ai';
import type { GameState } from '../../../src/sim/state';
import { worldOf } from '../../../src/sim/world/luna';
import type { Plot } from '../../../src/sim/world/types';
import { freeNeighbour, place } from '../../helpers/game';
import { decision, setCash } from '../../helpers/rivals';

function founded(): GameState {
  const s = createGame(42);
  applyCommand(s, { t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
  return s;
}
function hours(s: GameState, n: number): SimEvent[] {
  const events: SimEvent[] = [];
  for (let h = 0; h < n; h++) events.push(...step(s, { mode: 'coarse' }));
  return events;
}
const RIGS = ['mine', 'regolithScoop', 'iceDrill', 'he3Harvester'];
const sectionOf = (s: GameState, co: CompanyId) =>
  s.companies.find((c) => c.id === co)!.charterSectionId;
const buildingsOf = (s: GameState, co: CompanyId) =>
  s.buildings.filter((b) => s.sections.find((x) => x.id === b.sectionId)?.owner === co);

/** A public offer of 30 t regolith for LM 30,000, put on the board at `offeredTick`. */
function regolithOffer(s: GameState, offeredTick: number): Contract {
  return {
    id: s.nextId++,
    type: 'oreDelivery',
    issuer: 'Lunar Authority',
    status: 'offered',
    offeredTick,
    deadlineTick: offeredTick + 48 * 60,
    hours: 30,
    rewardCents: 3_000_000,
    repGain: 3,
    repLoss: 5,
    stages: [{ kind: 'deliver', needKg: { regolith: 30_000 }, doneKg: {} }],
    stageIndex: 0,
    plotId: null,
    asset: null,
    holder: null,
    tenderTo: null,
  };
}

/** Runs with the rivals system replaced, and puts it back. */
function withRivals<T>(system: System, run: () => T): T {
  const i = SYSTEMS.findIndex((x) => x.id === 'rivals');
  const original = SYSTEMS[i]!;
  SYSTEMS[i] = system;
  try {
    return run();
  } finally {
    SYSTEMS[i] = original;
  }
}

describe('rival AI: operations', () => {
  it('rivals change the world only through applyCommand', () => {
    const log: { tick: number; actor: CompanyId; cmd: Command }[] = [];
    const a = withRivals(
      createRivalsSystem((state, cmd, actor) => {
        log.push({ tick: state.tick, actor, cmd: structuredClone(cmd) });
        return applyCommand(state, cmd, actor);
      }),
      () => {
        const s = founded();
        hours(s, 48);
        return hashState(s);
      },
    );
    expect(log.length).toBeGreaterThan(0);
    const replay: System = {
      id: 'rivals',
      step(state) {
        for (const e of log) if (e.tick === state.tick) applyCommand(state, e.cmd, e.actor);
      },
    };
    const b = withRivals(replay, () => {
      const s = founded();
      hours(s, 48);
      return hashState(s);
    });
    expect(b).toBe(a);
  });

  it('a rival keeps 3 days of wages in cash when it builds', () => {
    const s = founded();
    // Enough for its best build and one day of wages, not three.
    const wages = 24 * payrollCentsPerHour(s, 1);
    const cash = balance(s.ledger, cashAccount(1));
    const keep = BUILDINGS.mine.cost.cents + 2 * wages;
    expect(cashOut(s, 1, cash - keep, { to: 'expense', line: 'other' }, 'operating')).toBe(true);
    const sent: Command[] = [];
    withRivals(
      createRivalsSystem((state, cmd, actor) => {
        if (actor === 1) sent.push(cmd);
        return applyCommand(state, cmd, actor);
      }),
      () => step(s, { mode: 'coarse' }),
    );
    expect(sent.some((c) => c.t === 'build')).toBe(false);
  });

  it('decides once an hour at its own minute', () => {
    expect(decisionMinute(1)).toBe(11);
    expect(decisionMinute(5)).toBe(55);
    expect(new Set([1, 2, 3, 4, 5].map(decisionMinute)).size).toBe(5);
  });

  it('a rival builds an extractor on a deposit within 12 game hours and sells its output', () => {
    const s = founded();
    hours(s, 12);
    const rigs = buildingsOf(s, 1).filter((b) => RIGS.includes(b.type));
    expect(rigs.length).toBeGreaterThan(0);
    const sold = hours(s, 60).some(
      (e) => e.t === 'trade' && e.side === 'sell' && e.companyId !== PLAYER,
    );
    expect(sold).toBe(true);
  });

  it('a rival gives its solar arrays first call on technicians', () => {
    const s = founded();
    hours(s, 12);
    const arrays = buildingsOf(s, 1).filter((b) => b.type === 'solarArray');
    expect(arrays.length).toBeGreaterThan(0);
    expect(arrays.map((b) => b.priority)).toEqual(arrays.map(() => 'high'));
  });

  describe('power for what it builds', () => {
    /** Rival 1 with goods and money for anything, no plot left at home, and bare land next door. */
    function outpost(): { s: GameState; land: number; plots: Plot[] } {
      const s = founded();
      const home = sectionOf(s, 1);
      const land = freeNeighbour(s, home);
      ownSection(s, land, 1);
      const { plots } = worldOf(s);
      for (const p of plots) {
        if (
          p.sectionId === home &&
          p.kind !== 'hub' &&
          p.kind !== 'public' &&
          !plotOccupied(s, p.id)
        )
          addBuilding(s, p, 'warehouse', 'constructing');
      }
      const goods = { prefabStructures: 1_000_000, glass: 1_000_000, solarPanels: 1_000_000 };
      Object.assign(sectionState(s, land)!.depot, goods, { machinery: 1_000_000 });
      openBooks(s, 1);
      setCash(s, 1, 1_000_000_000);
      // Hands for all it could build.
      place(s, 'crewQuarters', { sectionId: land, level: 10 });
      return { s, land, plots: plots.filter((p) => p.sectionId === land) };
    }
    /** Kilowatts the arrays of a section give and its buildings draw, once all of them stand. */
    const kw = (s: GameState, sectionId: number) =>
      s.buildings
        .filter((b) => b.sectionId === sectionId)
        .reduce((n, b) => n + BUILDINGS[b.type].powerKw, 0);

    it('a rival puts up arrays before the buildings they feed', () => {
      const { s, land } = outpost();
      const built: string[] = [];
      for (let i = 0; i < 12; i++) {
        for (const cmd of decision(s, 1, ['build'])) {
          if (cmd.t !== 'build') continue;
          built.push(cmd.type);
          const { recipes, extractTph } = BUILDINGS[cmd.type];
          if (recipes.length || extractTph)
            expect(kw(s, land), built.join()).toBeGreaterThanOrEqual(0);
        }
      }
      expect(built).toContain('solarArray');
      expect(built.filter((t) => RIGS.includes(t))).not.toEqual([]);
      expect(built.filter((t) => BUILDINGS[t as BuildingTypeId].recipes.length)).not.toEqual([]);
    });

    it('it leaves a deposit it has no power for, when no plot is left for an array', () => {
      const { s, plots } = outpost();
      const rigs = () =>
        decision(s, 1, ['build']).filter((c) => c.t === 'build' && RIGS.includes(c.type));
      const free = plots.filter((p) => p.kind === 'build' && !plotOccupied(s, p.id));
      const last = free.pop()!;
      for (const p of free) addBuilding(s, p, 'warehouse', 'constructing');
      addBuilding(s, last, 'solarArray', 'constructing').level = 5;
      expect(rigs()).not.toEqual([]);
      s.buildings.find((b) => b.plotId === last.id)!.type = 'warehouse';
      s.buildings = s.buildings.filter((b) => !RIGS.includes(b.type));
      expect(rigs()).toEqual([]);
    });
  });

  it('a rival builds quarters where jobs lack people, not where hands are idle', () => {
    const s = founded();
    const home = sectionOf(s, 1);
    const world = worldOf(s);
    const owned = new Set(s.sections.map((x) => x.id));
    const next = world.sections.find((x) => !owned.has(x.id))!.id;
    ownSection(s, next, 1);
    // Beds and hands to spare at home; a laboratory next door where nobody lives.
    place(s, 'crewQuarters', { sectionId: home });
    place(s, 'researchLab', { sectionId: next });
    for (const id of [home, next]) {
      Object.assign(sectionState(s, id)!.depot, { prefabStructures: 200_000, machinery: 50_000 });
    }
    openBooks(s, 1);
    const sent: Command[] = [];
    const rival = s.companies.find((c) => c.id === 1)!;
    // The first decisions go to the priority of its arrays.
    for (let i = 0; i < 3; i++) {
      decide(s, rival, (state, cmd, actor) => {
        sent.push(cmd);
        return applyCommand(state, cmd, actor);
      });
    }
    const homes = sent.flatMap((c) =>
      c.t === 'build' && c.type === 'crewQuarters' ? [world.plots[c.plotId]!.sectionId] : [],
    );
    expect(homes).toEqual([next]);
  });

  it('a rival sells steel it has no use for, though an arcology is built from it', () => {
    const s = founded();
    s.sections.find((x) => x.id === sectionOf(s, 1))!.depot.steel = 500_000;
    openBooks(s, 1);
    const sold = hours(s, 12).filter(
      (e) => e.t === 'trade' && e.side === 'sell' && e.goodId === 'steel' && e.companyId === 1,
    );
    expect(sold.length).toBeGreaterThan(0);
  });

  it('a rival short of oxygen buys it before it runs out', () => {
    const s = founded();
    const depot = s.sections.find((x) => x.id === sectionOf(s, 1))!.depot;
    depot.oxygen = 40; // under two days for 33 residents
    openBooks(s, 1);
    let lowest = Infinity;
    const events: SimEvent[] = [];
    for (let h = 0; h < 6; h++) {
      events.push(...step(s, { mode: 'coarse' }));
      lowest = Math.min(lowest, depot.oxygen ?? 0);
    }
    expect(
      events.some(
        (e) => e.t === 'trade' && e.side === 'buy' && e.goodId === 'oxygen' && e.companyId === 1,
      ),
    ).toBe(true);
    expect(lowest).toBeGreaterThan(0);
  });

  it('a rival accepts and delivers an ore contract it can fill', () => {
    const s = founded();
    const depot = s.sections.find((x) => x.id === sectionOf(s, 2))!.depot;
    depot.regolith = 60_000;
    openBooks(s, 2);
    // On the board for 12 game hours: the player has had first look.
    const offer = regolithOffer(s, s.tick - 12 * 60);
    s.contracts.push(offer);
    hours(s, 6);
    expect(offer.holder).not.toBeNull();
    expect(offer.holder).not.toBe(PLAYER);
    hours(s, 12);
    expect(offer.status).toBe('completed');
  });

  it('rivals leave a fresh ore offer to the player for 12 game hours', () => {
    const s = founded();
    const depot = s.sections.find((x) => x.id === sectionOf(s, 2))!.depot;
    depot.regolith = 60_000;
    openBooks(s, 2);
    const offer = regolithOffer(s, s.tick);
    s.contracts.push(offer);
    hours(s, 11);
    expect(offer.holder).toBeNull();
    hours(s, 2);
    expect(offer.holder).not.toBeNull();
    expect(offer.holder).not.toBe(PLAYER);
  });

  it('after 3 game days the expander has built more than the cautious miner', () => {
    const s = founded();
    const start = [buildingsOf(s, 1).length, buildingsOf(s, 2).length];
    hours(s, 72);
    expect(buildingsOf(s, 1).length - start[0]!).toBeGreaterThan(
      buildingsOf(s, 2).length - start[1]!,
    );
  });

  it("rivals never touch the player's sections, orders or contracts", () => {
    const s = founded();
    const charter = sectionOf(s, PLAYER);
    hours(s, 72);
    for (const b of s.buildings.filter((x) => x.sectionId === charter)) {
      expect(s.sections.find((x) => x.id === b.sectionId)!.owner).toBe(PLAYER);
    }
    expect(s.orders.every((o) => o.companyId === PLAYER || o.sectionId !== charter)).toBe(true);
    // A tender to the player is never taken by a rival.
    expect(
      s.contracts.every((c) => c.tenderTo !== PLAYER || c.holder === null || c.holder === PLAYER),
    ).toBe(true);
    expect(s.sections.filter((x) => x.owner === PLAYER).map((x) => x.id)).toEqual([charter]);
  });

  it("3 game days with 5 rivals keep every company's books balanced and invariants clean", () => {
    const s = founded();
    hours(s, 72);
    expect(checkInvariants(s)).toEqual([]);
  });
});
