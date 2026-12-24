import { BUILDINGS, type BuildingTypeId, type Skill } from '../../src/data/buildings';
import type { NodeId } from '../../src/data/research';
import { createBelt } from '../../src/sim/build/belts';
import { plotOccupied } from '../../src/sim/build/construction';
import { addBuilding, gridFor, sectionState } from '../../src/sim/build/sections';
import { companyOf, PLAYER, type CompanyId } from '../../src/sim/companies';
import { applyCommand, createGame, step } from '../../src/sim/engine';
import type { SimEvent } from '../../src/sim/events';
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
  for (const [skill, n] of Object.entries(slotsPerShift(b)) as [Skill, number][]) {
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
