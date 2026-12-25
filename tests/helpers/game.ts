import { BUILDINGS, type BuildingTypeId, type Skill } from '../../src/data/buildings';
import type { NodeId } from '../../src/data/research';
import { createBelt } from '../../src/sim/build/belts';
import { plotOccupied } from '../../src/sim/build/construction';
import { addBuilding, gridFor, ownSection, sectionState } from '../../src/sim/build/sections';
import { companyOf, PLAYER, type CompanyId } from '../../src/sim/companies';
import { applyCommand, createGame, step } from '../../src/sim/engine';
import type { SimEvent } from '../../src/sim/events';
import type { HaulRoad } from '../../src/sim/haul/haulers';
import { seatCurrentShift } from '../../src/sim/people/commute';
import { autoAssign, slotsPerShift } from '../../src/sim/people/jobs';
import { addWorker, SKILL_CODE } from '../../src/sim/people/store';
import { newId, type Building, type GameState } from '../../src/sim/state';
import { worldOf } from '../../src/sim/world/luna';
import { connectToNetwork } from '../../src/sim/world/roads';

/** The player's company on its founding section, seed 42, without rivals. */
export function founded(): GameState {
  const s = createGame(42, { rivals: false });
  applyCommand(s, { t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
  return s;
}

export const HOME = worldOf({ seed: 42 }).foundingSectionId;

/** The first neighbour of a section that nobody owns. */
export const freeNeighbour = (s: GameState, of: number): number =>
  worldOf(s).sections[of]!.neighbors.find((n) => !sectionState(s, n))!;

/** Gives the player the first free neighbour of a section; returns its id. */
export function takeSection(s: GameState, of = HOME): number {
  const id = freeNeighbour(s, of);
  ownSection(s, id, PLAYER);
  return id;
}

/** A section past a neighbour of HOME that HOME does not touch, and nobody owns. */
export function beyond(s: GameState, next: number): number {
  const { sections } = worldOf(s);
  const near = new Set([HOME, ...sections[HOME]!.neighbors]);
  return sections[next]!.neighbors.find((n) => !near.has(n) && !sectionState(s, n))!;
}

/** A company with three sections in a row: HOME, its neighbour, and one beyond. */
export function chain(): { s: GameState; next: number; far: number } {
  const s = founded();
  const next = takeSection(s);
  const far = beyond(s, next);
  ownSection(s, far, PLAYER);
  return { s, next, far };
}

/** A finished haul road between two neighbours, without its cost. */
export function haulRoad(s: GameState, x: number, y: number): HaulRoad {
  const road = {
    id: newId(s),
    a: Math.min(x, y),
    b: Math.max(x, y),
    progress: 1,
    workHours: 0,
  };
  s.haulRoads.push(road);
  return road;
}

/** A finished building on the section's first free plot that takes it, with its road and belt. */
export function place(
  s: GameState,
  type: BuildingTypeId,
  { sectionId = HOME, level = 1 }: { sectionId?: number; level?: number } = {},
): Building {
  const def = BUILDINGS[type];
  const plot = worldOf(s).plots.find(
    (p) =>
      p.sectionId === sectionId &&
      p.kind === def.plot &&
      !plotOccupied(s, p.id) &&
      (def.plot !== 'deposit' || def.depositGoods.includes(p.deposit!.goodId)),
  )!;
  const b = addBuilding(s, plot, type, 'active');
  b.level = level;
  const net = sectionState(s, sectionId)!.roadNet!;
  connectToNetwork(gridFor(s, sectionId), net, plot.dir, () => newId(s));
  if (def.belt) createBelt(s, b);
  return b;
}

/** Fills every slot of a building on all three shifts with settled people; the shift is at work. */
export function staff(s: GameState, b: Building, level = 1): void {
  const home = s.buildings.find(
    (x) => x.type === 'crewQuarters' && x.sectionId === b.sectionId,
  )!.id;
  for (const [skill, n] of Object.entries(slotsPerShift(s, b)) as [Skill, number][]) {
    for (let k = 0; k < 3 * n; k++) {
      addWorker(s.people, { first: 0, last: 0, skill: SKILL_CODE[skill], level, home, morale: 90 });
    }
  }
  autoAssign(s);
  seatCurrentShift(s);
}

export function run(
  s: GameState,
  steps: number,
  mode: 'fine' | 'coarse' = 'fine',
  offlineEfficiency = 1,
): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < steps; i++) events.push(...step(s, { mode, offlineEfficiency }));
  return events;
}

/** Nodes a company has finished, without the points or the patents. */
export function research(s: GameState, ids: NodeId[], co: CompanyId = PLAYER): void {
  companyOf(s, co)!.research.done.push(...ids);
}
