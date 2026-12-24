import { describe, expect, it } from 'vitest';
import {
  BRANCH_NAMES,
  BRANCHES,
  isRepeat,
  NODE_IDS,
  NODES,
  REPEATS,
  repeatRp,
  RESEARCH,
  TIER_RP,
  UNLOCKED_BY,
  type Branch,
  type NodeId,
} from '../../src/data/research';

describe('the research table', () => {
  it('has the 50 nodes of the design, 83,700 points in all', () => {
    expect(NODE_IDS).toHaveLength(50);
    const per = (b: Branch) => NODE_IDS.filter((id) => NODES[id].branch === b).length;
    expect(BRANCHES.map(per)).toEqual([10, 10, 9, 9, 7, 5]);
    expect(TIER_RP).toEqual({ 1: 300, 2: 700, 3: 1500, 4: 3000, 5: 6000 });
    expect(NODE_IDS.reduce((sum, id) => sum + TIER_RP[NODES[id].tier], 0)).toBe(83_700);
    expect(new Set(NODE_IDS.map((id) => NODES[id].name)).size).toBe(50);
    expect(Object.keys(BRANCH_NAMES)).toEqual(BRANCHES);
  });

  it('has 16 patentable nodes', () => {
    expect(NODE_IDS.filter((id) => NODES[id].patentable).join(' ')).toBe(
      'X4 X6 X8 X10 P4 P5 P7 P10 L5 L6 L8 S4 S7 F5 F7 E5',
    );
  });

  it('every need is an earlier node of the same branch, so nothing waits for itself', () => {
    for (const id of NODE_IDS) {
      for (const need of NODES[id].needs) {
        expect(NODES[need].branch, id).toBe(NODES[id].branch);
        expect(NODES[need].tier, id).toBeLessThanOrEqual(NODES[id].tier);
        expect(NODE_IDS.indexOf(need), id).toBeLessThan(NODE_IDS.indexOf(id));
      }
      expect(NODES[id].needs.length === 0, id).toBe(NODES[id].tier === 1);
    }
  });

  it.each<[NodeId, object]>([
    ['X1', { needs: [], effects: [{ kind: 'extraction', factor: 1.05, types: ['mine'] }] }],
    [
      'X9',
      {
        needs: ['X7'],
        effects: [{ kind: 'extraction', factor: 1.2, types: ['iceDrill', 'he3Harvester'] }],
      },
    ],
    ['X10', { needs: ['X8', 'X9'], effects: [{ kind: 'extraction', factor: 1.15 }] }],
    ['P1', { needs: [], effects: [{ kind: 'powerUse', factor: 0.9, types: ['smelter'] }] }],
    [
      'P4',
      {
        needs: ['P2'],
        effects: [
          { kind: 'processing', factor: 1.1, types: ['chemicalRefinery', 'electrolysisPlant'] },
        ],
      },
    ],
    ['P5', { needs: ['P2'], effects: [{ kind: 'inputs', factor: 0.95 }] }],
    ['P8', { needs: ['P3', 'P5'], effects: [{ kind: 'inputs', factor: 0.92 }] }],
    [
      'L8',
      {
        needs: ['L5'],
        effects: [
          { kind: 'haulers', factor: 1.3 },
          { kind: 'speed', factor: 1.15 },
        ],
      },
    ],
    ['S2', { needs: [], effects: [{ kind: 'coverage', factor: 1.2 }] }],
    ['S5', { needs: ['S4'], effects: [{ kind: 'unlock', what: 'arcology' }] }],
    ['S8', { needs: ['S1', 'S6'], effects: [{ kind: 'morale', add: 5 }] }],
    ['F3', { needs: ['F2'], effects: [{ kind: 'loanRate', add: -0.0025 }] }],
    ['F5', { needs: ['F3'], effects: [{ kind: 'loanRate', add: -0.005 }] }],
    ['E1', { needs: [], effects: [{ kind: 'lotFee', factor: 0.5 }] }],
    ['E5', { needs: ['E2'], effects: [{ kind: 'bidWeight', add: 0.05 }] }],
  ])('%s does what the design says', (id, expected) => {
    expect(NODES[id]).toMatchObject(expected);
  });

  it('repeatable research costs 6,000 points and 40% more each level', () => {
    expect([1, 2, 3].map(repeatRp)).toEqual([6000, 8400, 11_760]);
    expect(Object.values(REPEATS).map((r) => r.branch)).toEqual(BRANCHES);
    expect(REPEATS['L+'].effects).toEqual([
      { kind: 'belts', factor: 1.02 },
      { kind: 'haulers', factor: 1.02 },
    ]);
    expect(isRepeat('S+')).toBe(true);
    expect(isRepeat('S1')).toBe(false);
  });

  it('pins patent numbers and what a node unlocks', () => {
    expect(RESEARCH).toEqual({
      queueMax: 5,
      patentDays: 720,
      licenceCentsPerRp: 3000,
      royaltyShare: 0.1,
      centsPerLicenceRp: 20_000,
      lotReserveFactor: 2,
      minLoanRate: 0.005,
    });
    expect(UNLOCKED_BY).toEqual({ patentLab: 'F1', arcology: 'S5', haulerDrone: 'L5' });
  });
});
