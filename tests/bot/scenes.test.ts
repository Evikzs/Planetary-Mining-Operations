import { describe, expect, it } from 'vitest';
import { makeBenchState, makeDemoState, makeRivalBenchState } from '../../bot/scenes';
import { BUILDINGS, type BuildingTypeId } from '../../src/data/buildings';
import { tripDuration } from '../../src/shared/trips';
import { formatGameDate } from '../../src/sim/clock';
import { PLAYER } from '../../src/sim/companies';
import { applyCommand } from '../../src/sim/engine';
import { checkInvariants } from '../../src/sim/invariants';
import { patentOn } from '../../src/sim/research/state';
import { run } from '../helpers/game';

describe('scenes', () => {
  it('bench has exactly 10,000 workers and ≥ 150 buildings; demo has trips in flight', () => {
    const bench = makeBenchState(42);
    const p = bench.people;
    expect(p.count).toBe(10_000);
    expect(bench.sections).toHaveLength(16);
    expect(bench.buildings.length).toBeGreaterThanOrEqual(150);
    expect(bench.buildings.filter((b) => b.type === 'habitatDome')).toHaveLength(26);
    const workplaces = bench.buildings.filter(
      (b) => Object.keys(BUILDINGS[b.type].jobs).length > 0,
    );
    expect(workplaces.length).toBeGreaterThanOrEqual(140);
    expect(bench.buildings.every((b) => b.level === 10)).toBe(true);
    const homed = Array.from(p.home.subarray(0, p.count)).every((h) => h >= 0);
    const employed = Array.from(p.job.subarray(0, p.count)).every((j) => j >= 0);
    expect([homed, employed]).toEqual([true, true]);
    expect(checkInvariants(bench)).toEqual([]);

    const demo = makeDemoState(42);
    expect(formatGameDate(demo.tick)).toBe('2091-03-02 05:30');
    const moving = demo.trips.filter(
      (t) => t.departTick <= demo.tick && demo.tick < t.departTick + tripDuration(t),
    );
    expect(moving.length).toBeGreaterThan(0);
    expect(demo.sections[0]!.depot.ilmenite ?? 0).toBeGreaterThanOrEqual(30_000);
    expect(demo.contracts.some((c) => c.status === 'active' && c.type === 'oreDelivery')).toBe(
      true,
    );
    for (const type of ['mine', 'iceDrill', 'smelter', 'waterPlant'] as const) {
      expect(demo.buildings.find((b) => b.type === type)?.status, type).not.toBe('constructing');
    }
    // A showcase: the grid carries the whole base.
    expect(demo.sections[0]!.power.factor).toBe(1);
    expect(checkInvariants(demo)).toEqual([]);
  }, 30_000);

  it('the rival bench holds 6 active companies and exactly 10,000 workers', () => {
    const s = makeRivalBenchState(1);
    expect(s.companies.filter((c) => c.status === 'active')).toHaveLength(6);
    expect(s.sections).toHaveLength(30);
    const p = s.people;
    expect(p.count).toBe(10_000);
    const owner = new Map(s.sections.map((x) => [x.id, x.owner]));
    const homeOwner = new Map(s.buildings.map((b) => [b.id, owner.get(b.sectionId)]));
    const workers = new Map<number, number>();
    for (let i = 0; i < p.count; i++) {
      expect(p.home[i]).toBeGreaterThanOrEqual(0);
      expect(p.job[i]).toBeGreaterThanOrEqual(0);
      const co = homeOwner.get(p.home[i]!)!;
      workers.set(co, (workers.get(co) ?? 0) + 1);
    }
    for (const c of s.companies) {
      expect(s.sections.filter((x) => x.owner === c.id)).toHaveLength(5);
      expect(workers.get(c.id)).toBeGreaterThan(1000);
    }
    expect(checkInvariants(s)).toEqual([]);
  }, 30_000);

  it('in the rival bench every company researches, cares, trains and hauls', () => {
    const s = makeRivalBenchState(1);
    const has = (sectionId: number, type: BuildingTypeId) =>
      s.buildings.some((b) => b.sectionId === sectionId && b.type === type);
    const landOf = (co: number) => s.sections.filter((x) => x.owner === co).map((x) => x.id);
    for (const { id } of s.sections) {
      expect([has(id, 'clinic'), has(id, 'recreationCentre')], `care in ${id}`).toEqual([
        true,
        true,
      ]);
    }
    for (const c of s.companies) {
      const land = landOf(c.id);
      for (const type of ['researchLab', 'patentLab', 'trainingCentre'] as const) {
        expect(
          land.some((id) => has(id, type)),
          `${type} of ${c.id}`,
        ).toBe(true);
      }
      expect(s.patents.filter((p) => p.holder === c.id)).toHaveLength(1);
      expect(s.licences.filter((l) => l.companyId === c.id)).toHaveLength(2);
      expect(s.haulRoads.some((r) => land.includes(r.a) && land.includes(r.b))).toBe(true);
    }
    expect(s.haulers.some((h) => h.kind === 'drone')).toBe(true);

    // An hour in, the courses run and most haulers are on their way.
    const points = () =>
      s.companies.map((c) => Object.values(c.research.progress).reduce((sum, rp) => sum + rp, 0));
    const before = points();
    run(s, 60);
    for (const c of s.companies) {
      expect(s.training.some((t) => t.companyId === c.id && t.centreId !== null)).toBe(true);
    }
    expect(s.haulers.filter((h) => h.run).length).toBeGreaterThan(s.haulers.length / 2);
    // The 06:00 shift takes its places, and all labs make points.
    run(s, 240);
    points().forEach((rp, co) => expect(rp, `points of ${co}`).toBeGreaterThan(before[co]!));
    expect(checkInvariants(s)).toEqual([]);
  }, 30_000);

  it('the rivals of the rival bench race for a patent, which the player can win', () => {
    const holderAfterTwoDays = (enter: boolean) => {
      const s = makeRivalBenchState(1);
      expect(s.companies.filter((c) => c.research.active === 'S7')).toHaveLength(5);
      if (enter) expect(applyCommand(s, { t: 'research', nodeId: 'S7' })).toEqual({ ok: true });
      run(s, 48, 'coarse');
      // The race is over: whoever lost it works on something else.
      expect(s.companies.filter((c) => c.research.active === 'S7')).toEqual([]);
      return patentOn(s, 'S7')!.holder;
    };
    expect(holderAfterTwoDays(false)).not.toBe(PLAYER);
    expect(holderAfterTwoDays(true)).toBe(PLAYER);
  }, 30_000);
});
