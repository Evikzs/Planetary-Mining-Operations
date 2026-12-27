import type { BuildingDef, BuildingTypeId, Skill } from './buildings';
import type { GoodId } from './goods';

export const MAX_LEVEL = 10;
export const levelOutput = (level: number) => 1 + 0.35 * (level - 1);
export const levelJobs = (level: number, n: number) => Math.ceil(n * (1 + 0.25 * (level - 1)));
export const levelPower = (level: number) => 1 + 0.3 * (level - 1);
export const levelBuses = (level: number) => 4 + (level - 1);

/** Cost to go from `level` to `level + 1`. */
export function upgradeCost(def: BuildingDef, level: number): BuildingDef['cost'] {
  const k = 0.6 * level;
  const materials: Partial<Record<GoodId, number>> = {};
  for (const [g, t] of Object.entries(def.cost.materials)) {
    materials[g as GoodId] = Math.round(t * k * 1000) / 1000;
  }
  return { cents: Math.round(def.cost.cents * k), materials };
}

/** A build's or upgrade's cost under a company's build modifier, materials to the kilogram. */
export function scaledCost(cost: BuildingDef['cost'], k: number): BuildingDef['cost'] {
  if (k === 1) return cost;
  const materials: BuildingDef['cost']['materials'] = {};
  for (const [g, t] of Object.entries(cost.materials)) {
    materials[g as GoodId] = Math.round(t * k * 1000) / 1000;
  }
  return { cents: Math.round(cost.cents * k), materials };
}

/** What a building or a hauler pays back when it goes: a quarter of its price. */
export const scrapCents = (cents: number) => Math.round(cents * 0.25);

export const upgradeHours = (def: BuildingDef, level: number) => def.buildHours * 0.5 * level;

export const START_CASH_CENTS = 25_000_000;
export const START_WORKERS: Record<Skill, number> = {
  miner: 18,
  technician: 12,
  engineer: 3,
  scientist: 0,
  pilot: 0,
  crew: 0,
};
export const START_STOCK_T: Partial<Record<GoodId, number>> = {
  prefabStructures: 150,
  machinery: 12,
  solarPanels: 10,
  electronics: 2,
  oxygen: 6,
  potableWater: 10,
  hydroponicProduce: 1.5,
  glass: 20,
};
export const START_BUILDINGS: BuildingTypeId[] = [
  'crewQuarters',
  'roverGarage',
  'solarArray',
  'solarArray',
];

export const NEEDS_KG_PER_DAY = { oxygen: 0.84, potableWater: 3.0, hydroponicProduce: 1.8 };
export const WAGE_CENTS_PER_DAY: Record<Skill, number> = {
  miner: 9000,
  technician: 13000,
  engineer: 20000,
  scientist: 22000,
  pilot: 16000,
  crew: 11000,
};
export type WageLevel = 'low' | 'standard' | 'high';
export const WAGE_LEVEL: Record<WageLevel, { factor: number; morale: number }> = {
  low: { factor: 0.8, morale: -10 },
  standard: { factor: 1, morale: 0 },
  high: { factor: 1.25, morale: 10 },
};
export const MORALE = {
  base: 30,
  air: 15,
  water: 15,
  food: 15,
  power: 10,
  unpaid: -20,
  longCommuteMin: 45,
  longCommute: -5,
  driftPerHour: 2,
  strikeBelow: 25,
  strikeHours: 6,
  strikeResume: 35,
  emigrateBelow: 15,
  emigrateChancePerHour: 0.02,
  migrateMinMorale: 50,
} as const;
export const migrationPerDay = (population: number) => 2 + 0.05 * population;
export const moraleProductivity = (morale: number) => 0.85 + 0.003 * morale;
export const commuteProductivity = (minutes: number) =>
  1 - Math.min(0.3, Math.max(0, (minutes - 20) / 200));

export const BUS_CAPACITY = 24;
export const BUS_LEAD_MINUTES = 40;
export const STOP_DWELL_MINUTES = 1;
export const MAX_STOPS = 4;
export const BELT_CAPACITY_TPH = 30;
export const BUFFER_HOURS = 2;

/** Research points an hour from a level 1 lab with a full, able crew. */
export const LAB_RP_PER_HOUR: Partial<Record<BuildingTypeId, number>> = {
  researchLab: 3,
  patentLab: 4,
};

/** What a section's residents miss once there are too many of them: care and rest. */
export const CARE = {
  /** So many live in a section without either. */
  freeResidents: 60,
  medical: { building: 'clinic', serves: 120, morale: 8 },
  recreation: { building: 'recreationCentre', serves: 160, morale: 6 },
} as const;

/** Extra productivity for each skill level above the first. */
export const LEVEL_PRODUCTIVITY = 0.1;

export const TRAINING = {
  seats: 6,
  maxLevel: 5,
  /** Per level the worker has already. */
  levelCents: 100_000,
  levelDays: 1,
  retrainCents: 250_000,
  retrainDays: 2,
} as const;

/** The fee of a course for a worker of this level, and its hours with a full staff. */
export function courseTerms(
  level: number,
  to: 'level' | Skill,
  factor: number,
): { cents: number; hours: number } {
  const [cents, days] =
    to === 'level'
      ? [TRAINING.levelCents * level, TRAINING.levelDays * level]
      : [TRAINING.retrainCents, TRAINING.retrainDays];
  return { cents: Math.round(cents * factor), hours: 24 * days * factor };
}

/** What the road tool takes for each new grid cell, a quarter of a unit. */
export const ROAD_CENTS_PER_CELL = 7_500;

/** A belt from one building straight to another takes steel for each unit of its length. */
export const directBeltCost = (length: number): BuildingDef['cost'] => ({
  cents: 200_000,
  materials: { steel: 0.2 * length },
});

/** Points a belt can be led past. */
export const MAX_WAYPOINTS = 4;

/** Haul roads between sections, and what runs on them. Speeds are in bus speeds. */
export const HAUL = {
  roadCentsPerUnit: 30_000,
  roadConcreteKgPerUnit: 1000,
  roadUnitsPerHour: 5,
  /** Loading or unloading before each trip. */
  dwellMinutes: 5,
  /** Less than this share of a full load waits. */
  minLoadShare: 0.25,
  perGarage: 2,
  rover: { cents: 400_000, materials: { machinery: 2 }, kg: 20_000, speed: 1, kw: 0 },
  drone: {
    cents: 900_000,
    materials: { machinery: 1, electronics: 1 },
    kg: 3_000,
    speed: 4,
    kw: 30,
  },
} as const;

/** Haulers a garage has room for at its level. */
export const haulerLimit = (level: number): number => HAUL.perGarage + level - 1;

/** Trenches and the plots inside them. Lengths are in map units of 40 m. */
export const DIG = {
  width: 0.4,
  depth: 0.15,
  /** For each unit of length; the regolith costs its market price on top. */
  kgPerUnit: 10_000,
  centsPerUnit: 25_000,
  minutesPerUnit: 10,
  minLength: 1,
  /** In one section, all its trenches together. */
  maxLength: 60,
  /** A closed trench with room inside for a circle of this radius makes a plot. */
  plotRoom: 0.75,
  plotCents: 500_000,
  plotMinutes: 30,
  /** In one section. */
  maxPlots: 4,
  fillCentsPerUnit: 20_000,
} as const;

export const MARKET = {
  meanReversion: 0.3,
  momentum: 0.1,
  noiseSigma: 0.01,
  boundsFactor: 20,
  historyHours: 168,
} as const;
export const COLONY = {
  startPop: 1200,
  demandExponent: 0.8,
  /** New colonists a completed contract brings, at least and at most. */
  growthPerContract: [3, 9],
} as const;
export const OFFLINE = {
  capMs: 28_800_000,
  efficiency: 0.5,
  fineThresholdTicks: 300,
  awayScreenMinHours: 10,
} as const;
