import { describe, expect, it } from 'vitest';
import {
  CARE,
  LAB_RP_PER_HOUR,
  levelBuses,
  levelJobs,
  levelOutput,
  levelPower,
  MAX_LEVEL,
  START_WORKERS,
  TRAINING,
  upgradeCost,
  upgradeHours,
  WAGE_CENTS_PER_DAY,
} from '../../src/data/balance';
import { BUILDING_IDS, BUILDINGS, RECIPES, SKILLS } from '../../src/data/buildings';
import { CODEX } from '../../src/data/codex';
import { BUILDING_ROLE, SKILL_NAME, SKILL_NAMES } from '../../src/data/copy';
import { GOOD_IDS, GOODS, type GoodId } from '../../src/data/goods';
import { FIRST_NAMES, LAST_NAMES } from '../../src/data/names';
import { RAW_GOODS } from '../../src/sim/world/types';
import { SUITS } from '../../src/ui/tokens';

const value = (amounts: Partial<Record<GoodId, number>>) =>
  Object.entries(amounts).reduce((sum, [g, t]) => sum + GOODS[g as GoodId].basePriceCents * t, 0);

describe('data integrity', () => {
  it('has 22 goods with positive prices and volumes', () => {
    expect(GOOD_IDS).toHaveLength(22);
    for (const id of GOOD_IDS) {
      expect(GOODS[id].id).toBe(id);
      expect(GOODS[id].basePriceCents).toBeGreaterThan(0);
      expect(GOODS[id].npc.volumeTph).toBeGreaterThan(0);
    }
  });

  it('every recipe good exists and every building recipe exists', () => {
    for (const r of Object.values(RECIPES)) {
      for (const g of [...Object.keys(r.inputs), ...Object.keys(r.outputs)]) {
        expect(GOOD_IDS).toContain(g);
      }
    }
    for (const b of Object.values(BUILDINGS)) {
      for (const r of b.recipes) expect(RECIPES[r]).toBeDefined();
      for (const g of Object.keys(b.cost.materials)) expect(GOOD_IDS).toContain(g);
    }
  });

  it('every recipe adds value at base prices', () => {
    for (const r of Object.values(RECIPES)) {
      expect(value(r.outputs), r.id).toBeGreaterThan(value(r.inputs));
    }
  });

  it('deposit buildings only list raw goods and extract something', () => {
    for (const b of Object.values(BUILDINGS)) {
      if (b.plot !== 'deposit') continue;
      expect(b.depositGoods.length).toBeGreaterThan(0);
      for (const g of b.depositGoods) expect(RAW_GOODS).toContain(g);
      expect(b.extractTph).toBeGreaterThan(0);
    }
  });

  it('has six skills, each with a wage, a name and a suit of its own', () => {
    expect(SKILLS).toEqual(['miner', 'technician', 'engineer', 'scientist', 'pilot', 'crew']);
    expect(WAGE_CENTS_PER_DAY).toEqual({
      miner: 9000,
      technician: 13000,
      engineer: 20000,
      scientist: 22000,
      pilot: 16000,
      crew: 11000,
    });
    expect(START_WORKERS).toEqual({
      miner: 18,
      technician: 12,
      engineer: 3,
      scientist: 0,
      pilot: 0,
      crew: 0,
    });
    for (const names of [SKILL_NAME, SKILL_NAMES]) {
      expect(new Set(SKILLS.map((s) => names[s])).size).toBe(6);
    }
    expect(SUITS).toHaveLength(6);
    expect(new Set(SUITS).size).toBe(6);
  });

  it.each([
    //                LM      materials (t)                                           h  jobs                           kW    housing
    [
      'researchLab',
      25_000,
      { prefabStructures: 30, machinery: 2, electronics: 2 },
      6,
      { scientist: 3 },
      -300,
      null,
    ],
    [
      'patentLab',
      40_000,
      { prefabStructures: 30, electronics: 4 },
      8,
      { scientist: 4 },
      -400,
      null,
    ],
    ['clinic', 10_000, { prefabStructures: 25, machinery: 1 }, 4, { technician: 2 }, -120, null],
    [
      'recreationCentre',
      8_000,
      { prefabStructures: 30, glass: 10 },
      4,
      { technician: 2 },
      -150,
      null,
    ],
    [
      'trainingCentre',
      15_000,
      { prefabStructures: 30, machinery: 2 },
      6,
      { technician: 2, engineer: 1 },
      -150,
      null,
    ],
    [
      'arcology',
      60_000,
      { prefabStructures: 250, glass: 60, steel: 40 },
      14,
      {},
      -500,
      { capacity: 320, quality: 30 },
    ],
  ] as const)('%s has the numbers of the design', (id, lm, materials, hours, jobs, kW, housing) => {
    expect(BUILDINGS[id]).toMatchObject({ id, plot: 'build', belt: false, recipes: [] });
    expect(BUILDINGS[id].cost).toEqual({ cents: lm * 100, materials });
    expect(BUILDINGS[id].buildHours).toBe(hours);
    expect(BUILDINGS[id].jobs).toEqual(jobs);
    expect(BUILDINGS[id].powerKw).toBe(kW);
    expect(BUILDINGS[id].housing).toEqual(housing);
  });

  it('pins research, care and training numbers', () => {
    expect(LAB_RP_PER_HOUR).toEqual({ researchLab: 3, patentLab: 4 });
    expect(CARE).toEqual({
      freeResidents: 60,
      medical: { building: 'clinic', serves: 120, morale: 8 },
      recreation: { building: 'recreationCentre', serves: 160, morale: 6 },
    });
    expect(TRAINING).toEqual({
      seats: 6,
      maxLevel: 5,
      levelCents: 100_000,
      levelDays: 1,
      retrainCents: 250_000,
      retrainDays: 2,
    });
  });

  it('every building says what it is for, on its card and in the Codex', () => {
    for (const id of BUILDING_IDS) {
      expect(BUILDING_ROLE[id].length, id).toBeGreaterThan(10);
      if (id === 'depot' || id === 'contractSite') continue;
      expect(CODEX[`building.${id}`]?.title, id).toBe(BUILDINGS[id].name);
    }
  });

  it('pins level scaling', () => {
    expect(levelOutput(1)).toBe(1);
    expect(levelOutput(10)).toBeCloseTo(4.15, 9);
    expect(levelJobs(10, 6)).toBe(20);
    expect(levelJobs(1, 6)).toBe(6);
    expect(levelPower(10)).toBeCloseTo(3.7, 9);
    expect(levelBuses(1)).toBe(4);
    expect(MAX_LEVEL).toBe(10);
    expect(upgradeCost(BUILDINGS.mine, 1)).toEqual({
      cents: 360_000,
      materials: { prefabStructures: 12, machinery: 1.2 },
    });
    expect(upgradeHours(BUILDINGS.mine, 1)).toBe(2);
  });

  it('has 160 unique first and last names', () => {
    expect(FIRST_NAMES).toHaveLength(160);
    expect(LAST_NAMES).toHaveLength(160);
    expect(new Set(FIRST_NAMES).size).toBe(160);
    expect(new Set(LAST_NAMES).size).toBe(160);
  });
});
