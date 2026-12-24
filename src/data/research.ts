import type { BuildingTypeId } from './buildings';

/** The six branches of the research tree, in column order. */
export type Branch =
  'extraction' | 'processing' | 'logistics' | 'society' | 'finance' | 'exploration';

type OneToSeven = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** One of the 50 nodes: the branch's letter and its place in the design's table. */
export type NodeId =
  | `X${OneToSeven | 8 | 9 | 10}`
  | `P${OneToSeven | 8 | 9 | 10}`
  | `L${OneToSeven | 8 | 9}`
  | `S${OneToSeven | 8 | 9}`
  | `F${OneToSeven}`
  | `E${1 | 2 | 3 | 4 | 5}`;

/** The repeatable node a branch offers once all its nodes are done or licensed. */
export type RepeatId = 'X+' | 'P+' | 'L+' | 'S+' | 'F+' | 'E+';

export type ResearchId = NodeId | RepeatId;

export type Unlock = 'patentLab' | 'arcology' | 'haulerDrone';

/** What a node changes. `types` limits it to some buildings; without them it holds for all. */
export type Effect =
  | { kind: 'extraction' | 'processing' | 'powerUse'; factor: number; types?: BuildingTypeId[] }
  | {
      kind:
        | 'inputs'
        | 'belts'
        | 'haulers'
        | 'speed'
        | 'build'
        | 'storage'
        | 'needs'
        | 'coverage'
        | 'training'
        | 'credit'
        | 'contracts'
        | 'lotFee'
        | 'research';
      factor: number;
    }
  | { kind: 'morale' | 'loanRate' | 'bidWeight'; add: number }
  | { kind: 'unlock'; what: Unlock };

export type Tier = 1 | 2 | 3 | 4 | 5;

export interface NodeDef {
  id: NodeId;
  name: string;
  branch: Branch;
  tier: Tier;
  needs: NodeId[];
  effects: Effect[];
  patentable: boolean;
}

export const BRANCHES: Branch[] = [
  'extraction',
  'processing',
  'logistics',
  'society',
  'finance',
  'exploration',
];

export const BRANCH_NAMES: Record<Branch, string> = {
  extraction: 'Extraction',
  processing: 'Processing',
  logistics: 'Logistics',
  society: 'Society',
  finance: 'Finance',
  exploration: 'Exploration',
};

/** Research points one node of each tier costs. */
export const TIER_RP: Record<Tier, number> = { 1: 300, 2: 700, 3: 1500, 4: 3000, 5: 6000 };

const extraction = (factor: number, ...types: BuildingTypeId[]): Effect =>
  types.length ? { kind: 'extraction', factor, types } : { kind: 'extraction', factor };
const processing = (factor: number, ...types: BuildingTypeId[]): Effect =>
  types.length ? { kind: 'processing', factor, types } : { kind: 'processing', factor };

type Row = [name: string, tier: Tier, needs: NodeId[], effects: Effect[], patentable?: 'patent'];

const ROWS: Record<NodeId, Row> = {
  X1: ['Hardened drill bits', 1, [], [extraction(1.05, 'mine')]],
  X2: ['Regolith sifting', 1, [], [extraction(1.08, 'regolithScoop')]],
  X3: ['Thermal ice coring', 2, ['X1'], [extraction(1.1, 'iceDrill')]],
  X4: ['Ore sorting', 2, ['X1'], [extraction(1.05)], 'patent'],
  X5: ['He-3 sieving', 2, ['X2'], [extraction(1.1, 'he3Harvester')]],
  X6: ['Autonomous haul trucks', 3, ['X4'], [extraction(1.08)], 'patent'],
  X7: ['Deep-bore mining', 3, ['X3'], [extraction(1.15, 'mine')]],
  X8: ['Seismic mapping', 4, ['X6'], [extraction(1.1)], 'patent'],
  X9: ['Cryogenic extraction', 4, ['X7'], [extraction(1.2, 'iceDrill', 'he3Harvester')]],
  X10: ['Swarm excavators', 5, ['X8', 'X9'], [extraction(1.15)], 'patent'],

  P1: ['Furnace insulation', 1, [], [{ kind: 'powerUse', factor: 0.9, types: ['smelter'] }]],
  P2: ['Process control', 1, [], [processing(1.05)]],
  P3: ['Sintering kilns', 2, ['P1'], [processing(1.1, 'smelter')]],
  P4: [
    'Catalyst beds',
    2,
    ['P2'],
    [processing(1.1, 'chemicalRefinery', 'electrolysisPlant')],
    'patent',
  ],
  P5: ['Lean recipes', 3, ['P2'], [{ kind: 'inputs', factor: 0.95 }], 'patent'],
  P6: ['Clean-room fabs', 3, ['P4'], [processing(1.2, 'waferFab')]],
  P7: ['Robotic assembly', 3, ['P5'], [processing(1.15, 'assemblyWorks')], 'patent'],
  P8: ['Zero-waste smelting', 4, ['P3', 'P5'], [{ kind: 'inputs', factor: 0.92 }]],
  P9: [
    'Closed-loop life support',
    4,
    ['P4'],
    [processing(1.2, 'hydroponicsFarm', 'waterPlant', 'airPlant')],
  ],
  P10: ['Molecular refining', 5, ['P7', 'P8'], [processing(1.15)], 'patent'],

  L1: ['Belt lubrication', 1, [], [{ kind: 'belts', factor: 1.15 }]],
  L2: ['Route planning', 1, [], [{ kind: 'speed', factor: 1.1 }]],
  L3: ['Heavy haulers', 2, ['L2'], [{ kind: 'haulers', factor: 1.25 }]],
  L4: ['Stacked storage', 2, ['L1'], [{ kind: 'storage', factor: 1.2 }]],
  L5: ['Cargo drones', 3, ['L3'], [{ kind: 'unlock', what: 'haulerDrone' }], 'patent'],
  L6: ['High-speed belts', 3, ['L1'], [{ kind: 'belts', factor: 1.3 }], 'patent'],
  L7: ['Automated depots', 4, ['L4'], [{ kind: 'storage', factor: 1.3 }]],
  L8: [
    'Drone swarms',
    4,
    ['L5'],
    [
      { kind: 'haulers', factor: 1.3 },
      { kind: 'speed', factor: 1.15 },
    ],
    'patent',
  ],
  L9: ['Maglev belts', 5, ['L6', 'L7'], [{ kind: 'belts', factor: 1.5 }]],

  S1: ['Shift rotas', 1, [], [{ kind: 'morale', add: 3 }]],
  S2: ['Community events', 1, [], [{ kind: 'coverage', factor: 1.2 }]],
  S3: ['Training curricula', 2, ['S1'], [{ kind: 'training', factor: 0.75 }]],
  S4: ['Recycled air and water', 2, ['S2'], [{ kind: 'needs', factor: 0.9 }], 'patent'],
  S5: ['Habitat engineering', 3, ['S4'], [{ kind: 'unlock', what: 'arcology' }]],
  S6: ['Mentoring', 3, ['S3'], [{ kind: 'training', factor: 0.7 }]],
  S7: ['Telemedicine', 3, ['S2'], [{ kind: 'coverage', factor: 1.3 }], 'patent'],
  S8: ['Ergonomics', 4, ['S1', 'S6'], [{ kind: 'morale', add: 5 }]],
  S9: ['Arcology commons', 5, ['S5'], [{ kind: 'needs', factor: 0.85 }]],

  F1: ['Intellectual property office', 1, [], [{ kind: 'unlock', what: 'patentLab' }]],
  F2: ['Investor relations', 1, [], [{ kind: 'credit', factor: 1.2 }]],
  F3: ['Credit analytics', 2, ['F2'], [{ kind: 'loanRate', add: -0.0025 }]],
  F4: ['Contract law', 2, ['F1'], [{ kind: 'contracts', factor: 1.05 }]],
  F5: ['Treasury automation', 3, ['F3'], [{ kind: 'loanRate', add: -0.005 }], 'patent'],
  F6: ['Research grants', 3, ['F1'], [{ kind: 'research', factor: 1.1 }]],
  F7: ['Licensing desk', 4, ['F6'], [{ kind: 'research', factor: 1.15 }], 'patent'],

  E1: ['Orbital survey', 1, [], [{ kind: 'lotFee', factor: 0.5 }]],
  E2: ['Bid analytics', 2, ['E1'], [{ kind: 'bidWeight', add: 0.03 }]],
  E3: ['Deposit prospecting', 3, ['E1'], [extraction(1.05)]],
  E4: ['Rapid site prep', 3, ['E1'], [{ kind: 'build', factor: 0.8 }]],
  E5: ['Charter diplomacy', 4, ['E2'], [{ kind: 'bidWeight', add: 0.05 }], 'patent'],
};

/** Every node, in table order. */
export const NODE_IDS = Object.keys(ROWS) as NodeId[];

const branchOf = (id: ResearchId): Branch => BRANCHES['XPLSFE'.indexOf(id[0]!)]!;

export const NODES = Object.fromEntries(
  NODE_IDS.map((id): [NodeId, NodeDef] => {
    const [name, tier, needs, effects, patent] = ROWS[id];
    return [
      id,
      { id, name, branch: branchOf(id), tier, needs, effects, patentable: patent === 'patent' },
    ];
  }),
) as Record<NodeId, NodeDef>;

/** Efficiency research without a last level: one per branch, open once the branch is complete. */
export const REPEATS: Record<RepeatId, { branch: Branch; name: string; effects: Effect[] }> = {
  'X+': { branch: 'extraction', name: 'Extraction efficiency', effects: [extraction(1.02)] },
  'P+': { branch: 'processing', name: 'Processing efficiency', effects: [processing(1.02)] },
  'L+': {
    branch: 'logistics',
    name: 'Logistics efficiency',
    effects: [
      { kind: 'belts', factor: 1.02 },
      { kind: 'haulers', factor: 1.02 },
    ],
  },
  'S+': {
    branch: 'society',
    name: 'Society efficiency',
    effects: [{ kind: 'needs', factor: 0.98 }],
  },
  'F+': {
    branch: 'finance',
    name: 'Finance efficiency',
    effects: [{ kind: 'research', factor: 1.02 }],
  },
  'E+': {
    branch: 'exploration',
    name: 'Exploration efficiency',
    effects: [{ kind: 'build', factor: 0.98 }],
  },
};

/** The 50 nodes in table order, then the repeatables. */
export const RESEARCH_IDS: ResearchId[] = [...NODE_IDS, ...(Object.keys(REPEATS) as RepeatId[])];

export const isRepeat = (id: ResearchId): id is RepeatId => id.endsWith('+');

export const researchName = (id: ResearchId): string =>
  isRepeat(id) ? REPEATS[id].name : NODES[id].name;

/** Points the given level of a repeatable costs; the first level is 1. */
export const repeatRp = (level: number): number => Math.round(6000 * 1.4 ** (level - 1));

export const RESEARCH = {
  queueMax: 5,
  /** Two game years. */
  patentDays: 720,
  /** Upfront licence price: LM 30 for each point the node costs. */
  licenceCentsPerRp: 3000,
  /** Each month's royalty, as a share of the upfront price. */
  royaltyShare: 0.1,
  /** The holder gains a point for each LM 200 of licence income. */
  centsPerLicenceRp: 20_000,
  /** A bankrupt holder's patent opens at this many times the upfront price. */
  lotReserveFactor: 2,
  minLoanRate: 0.005,
};

/** The node that opens each locked building, and the hauler drone. */
export const UNLOCKED_BY = Object.fromEntries(
  NODE_IDS.flatMap((id) =>
    NODES[id].effects.flatMap((e) => (e.kind === 'unlock' ? [[e.what, id]] : [])),
  ),
) as Partial<Record<BuildingTypeId | Unlock, NodeId>>;
