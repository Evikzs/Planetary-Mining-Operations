import { BUILDINGS, type BuildingTypeId, type RecipeId } from '../../data/buildings';
import { levelOutput } from '../../data/balance';
import type { Flat } from '../../shared/dig';
import { dirToLocal, localToDir, tangentBasis, type Vec3 } from '../../shared/vec3';
import {
  newId,
  type Building,
  type BuildingStatus,
  type GameState,
  type SectionState,
} from '../state';
import { worldOf } from '../world/luna';
import { buildSectionGrid, createRoadNet, dugGrid, type SectionGrid } from '../world/roads';
import { NO_POWER } from './power';
import { ALL_MET } from '../people/needs';
import type { Plot } from '../world/types';
import type { CommandError } from '../commands';
import { activeCompany, type CompanyId } from '../companies';
import { modifiersAt } from '../research/modifiers';

export function sectionState(state: GameState, sectionId: number): SectionState | undefined {
  return state.sections.find((s) => s.id === sectionId);
}

/** The actor's section, or why its ground is not the actor's to change. */
export function actorSection(
  state: GameState,
  sectionId: number,
  actor: CompanyId,
): SectionState | CommandError {
  if (!activeCompany(state, actor)) return 'NOT_FOUNDED';
  if (!worldOf(state).sections[sectionId]) return 'UNKNOWN_ID';
  const section = sectionState(state, sectionId);
  return section?.owner === actor ? section : 'NOT_OWNED';
}

export function hubDir(state: GameState, sectionId: number): Vec3 {
  const world = worldOf(state);
  return world.plots[world.sections[sectionId]!.hubPlotId]!.dir;
}

/** The flat plane on which a section's trenches are drawn: it touches the ground at the hub. */
type Ground = Pick<SectionGrid, 'hub' | 'basis' | 'radius'>;

export function groundOf(state: GameState, sectionId: number): Ground {
  const hub = hubDir(state, sectionId);
  return { hub, basis: tangentBasis(hub), radius: worldOf(state).radius };
}

export const toDir = (g: Ground, [x, y]: Flat): Vec3 => localToDir(g.hub, g.basis, x, y, g.radius);

/** Only for ground on the hub's side of the Moon: the plane has no other. */
export function toFlat(g: Ground, dir: Vec3): Flat {
  const { x, y } = dirToLocal(g.hub, g.basis, dir, g.radius);
  return [x, y];
}

/** Grids of sections with trenches; the world's own grids are shared by every game on its seed. */
const dugGrids = new WeakMap<GameState, Map<number, { digs: string; grid: SectionGrid }>>();

export function gridFor(state: GameState, sectionId: number): SectionGrid {
  const grid = buildSectionGrid(worldOf(state), sectionId, hubDir(state, sectionId));
  const here = state.digs.filter((d) => d.sectionId === sectionId);
  if (!here.length) return grid;
  // A dig never changes its line or its place, so their ids name them.
  const digs = here.map((d) => d.id).join();
  const mine = dugGrids.get(state) ?? new Map<number, { digs: string; grid: SectionGrid }>();
  dugGrids.set(state, mine);
  let known = mine.get(sectionId);
  if (known?.digs !== digs) mine.set(sectionId, (known = { digs, grid: dugGrid(grid, here) }));
  return known.grid;
}

/** Depot plus warehouses, in kg. */
export function storageCapKg(state: GameState, sectionId: number): number {
  let cap = 0;
  const { storage } = modifiersAt(state, sectionId);
  for (const b of state.buildings) {
    if (b.sectionId !== sectionId || b.status === 'constructing') continue;
    const t = BUILDINGS[b.type].storageT;
    if (t > 0) cap += Math.round(t * levelOutput(b.level) * storage * 1000);
  }
  return cap;
}

export function addBuilding(
  state: GameState,
  plot: Plot,
  type: BuildingTypeId,
  status: BuildingStatus,
  recipeId: RecipeId | null = BUILDINGS[type].recipes[0] ?? null,
): Building {
  const building: Building = {
    id: newId(state),
    plotId: plot.id,
    sectionId: plot.sectionId,
    type,
    level: 1,
    status,
    progress: status === 'constructing' ? 0 : 1,
    workHours: status === 'constructing' ? BUILDINGS[type].buildHours : 0,
    recipeId,
    priority: 'normal',
    input: {},
    output: {},
    remainders: {},
    beltId: null,
    lowMoraleMinutes: 0,
    strike: false,
    costCents: 0,
    bookCents: 0,
  };
  state.buildings.push(building);
  return building;
}

/** Takes a section for a company: state, depot on the hub, and a road net seeded there. */
export function ownSection(state: GameState, sectionId: number, owner: CompanyId): SectionState {
  const world = worldOf(state);
  const section: SectionState = {
    id: sectionId,
    owner,
    depot: {},
    roadNet: createRoadNet(gridFor(state, sectionId)),
    power: { ...NO_POWER },
    needsMet: { ...ALL_MET },
    consumeRemainder: {},
    shortageWarned: {},
    landCents: 0,
  };
  state.sections.push(section);
  addBuilding(state, world.plots[world.sections[sectionId]!.hubPlotId]!, 'depot', 'active');
  return section;
}
