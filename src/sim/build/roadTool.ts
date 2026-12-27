import { ROAD_CENTS_PER_CELL } from '../../data/balance';
import { add, angleBetween, normalize, type Vec3 } from '../../shared/vec3';
import { fail, OK, type CommandError, type CommandResult } from '../commands';
import { activeCompany, companyOf, PLAYER, type CompanyId } from '../companies';
import { newId, type GameState, type SectionState } from '../state';
import { worldOf } from '../world/luna';
import {
  cellDir,
  cellOf,
  joinedCells,
  polylinePoints,
  REACH,
  routeCells,
  type Polyline,
  type SectionGrid,
} from '../world/roads';
import { sectionAt } from '../world/sections';
import { pay, shortFor } from './cost';
import { plotOf } from './plots';
import { gridFor, sectionState } from './sections';

/** Map units within which a click meets a road: a little over two cells. */
const CLICK_REACH = 0.55;

export interface RoadPlan {
  points: Vec3[];
  /** Grid cells that are no road yet; only they cost money. */
  cells: number;
  cents: number;
}

/** The actor's section, or why its roads are not the actor's to edit. */
function ownSection(
  state: GameState,
  sectionId: number,
  actor: CompanyId,
): SectionState | CommandError {
  if (!activeCompany(state, actor)) return 'NOT_FOUNDED';
  if (!worldOf(state).sections[sectionId]) return 'UNKNOWN_ID';
  const section = sectionState(state, sectionId);
  return section?.owner === actor ? section : 'NOT_OWNED';
}

/** The cells of a road between two points of a section. An end close to a road starts on it. */
function layOut(
  state: GameState,
  section: SectionState,
  from: Vec3,
  to: Vec3,
): { g: SectionGrid; roads: Set<number>; path: number[]; cost: RoadPlan } | CommandError {
  const g = gridFor(state, section.id);
  const roads = new Set(section.roadNet!.roadCells);
  const ends: number[] = [];
  for (const point of [from, to]) {
    const dir = normalize(point);
    let cell = cellOf(g, dir);
    const near = angleBetween(dir, g.hub) * g.radius <= REACH; // false for a broken number
    if (cell === null || !near || sectionAt(worldOf(state).sections, dir) !== section.id) {
      return 'OUTSIDE_SECTION';
    }
    let min = CLICK_REACH / g.radius;
    for (const c of roads) {
      const angle = angleBetween(cellDir(g, c), dir);
      if (angle < min) [min, cell] = [angle, c];
    }
    if (!g.passable[cell]) return 'NO_ROAD_ACCESS';
    ends.push(cell);
  }
  const path = routeCells(g, ends[0]!, (c) => c === ends[1]);
  if (!path) return 'NO_ROAD_ACCESS';
  const cells = path.filter((c) => !roads.has(c)).length;
  if (cells === 0) return 'ROAD_EXISTS';
  const joined = joinedCells(roads, cellOf(g, g.hub)!);
  if (!path.some((c) => joined.has(c))) return 'ROAD_NOT_JOINED';
  const points = polylinePoints(g, cellDir(g, path[0]!), path);
  return { g, roads, path, cost: { points, cells, cents: cells * ROAD_CENTS_PER_CELL } };
}

/** What a road between two points of a section would be and cost, or why it cannot go there. */
export function planRoad(
  state: GameState,
  sectionId: number,
  from: Vec3,
  to: Vec3,
  actor: CompanyId = PLAYER,
): RoadPlan | CommandError {
  const section = ownSection(state, sectionId, actor);
  if (typeof section === 'string') return section;
  const plan = layOut(state, section, from, to);
  return typeof plan === 'string' ? plan : plan.cost;
}

/** Puts edited roads in place as a new object: the caches of routes know a network by its object. */
function replaceRoads(
  state: GameState,
  section: SectionState,
  polylines: Polyline[],
  cells: Set<number>,
): void {
  const roadCells = [...cells].sort((a, b) => a - b);
  section.roadNet = { sectionId: section.id, roadCells, polylines };
  state.jobsDirty = true;
  // Buses under way keep their line, so a save must hold it: the new roads would give another.
  for (const t of state.trips) if (t.sectionId === section.id) delete t.originPlotId;
}

export function buildRoad(
  state: GameState,
  cmd: { sectionId: number; from: Vec3; to: Vec3 },
  actor: CompanyId = PLAYER,
): CommandResult {
  const section = ownSection(state, cmd.sectionId, actor);
  if (typeof section === 'string') return fail(section);
  const plan = layOut(state, section, cmd.from, cmd.to);
  if (typeof plan === 'string') return fail(plan);
  const { g, roads, path } = plan;
  const cost = { cents: plan.cost.cents, materials: {} };
  const short = shortFor(state, actor, section.depot, cost);
  if (short) return fail(short);
  const spent = pay(state, actor, section.depot, cost);
  section.landCents += spent;
  companyOf(state, actor)!.books.landCents += spent;
  // A new line runs from road to road: it shares no cell with another but its ends.
  const lines: number[][] = [[]];
  for (const cell of path) {
    lines.at(-1)!.push(cell);
    if (roads.has(cell)) lines.push([cell]);
  }
  const added = lines
    .filter((cells) => cells.some((c) => !roads.has(c)))
    .map((cells) => ({
      id: newId(state),
      cells,
      points: polylinePoints(g, cellDir(g, cells[0]!), cells),
    }));
  const net = section.roadNet!;
  replaceRoads(state, section, [...net.polylines, ...added], new Set([...roads, ...path]));
  return OK;
}

interface Stretch {
  g: SectionGrid;
  line: Polyline;
  /** The junctions, or ends of the line, on both sides of the click. */
  lo: number;
  hi: number;
}

/** The stretch of road under a click, from one junction to the next. */
function findStretch(state: GameState, section: SectionState, at: Vec3): Stretch | null {
  const g = gridFor(state, section.id);
  const dir = normalize(at);
  if (cellOf(g, dir) === null) return null;
  const { polylines } = section.roadNet!;
  let found: { line: Polyline; k: number } | null = null;
  let min = CLICK_REACH / g.radius;
  const lines = new Map<number, number>();
  for (const line of polylines) {
    line.cells.forEach((cell, k) => {
      lines.set(cell, (lines.get(cell) ?? 0) + 1);
      if (k === 0) return;
      const middle = normalize(add(cellDir(g, line.cells[k - 1]!), cellDir(g, cell)));
      const angle = angleBetween(middle, dir);
      if (angle < min) [min, found] = [angle, { line, k }];
    });
  }
  if (!found) return null;
  const { line, k } = found as { line: Polyline; k: number };
  const junction = (i: number) => lines.get(line.cells[i]!)! > 1;
  let lo = k - 1;
  while (lo > 0 && !junction(lo)) lo--;
  let hi = k;
  while (hi < line.cells.length - 1 && !junction(hi)) hi++;
  return { g, line, lo, hi };
}

/** The part of a line between two of its cells, as a line of its own. */
function part(g: SectionGrid, line: Polyline, lo: number, hi: number): Omit<Polyline, 'id'> {
  const cells = line.cells.slice(lo, hi + 1);
  const from = lo === 0 ? line.points[0]! : cellDir(g, cells[0]!);
  return { cells, points: polylinePoints(g, from, cells) };
}

/** The line that removeRoad would take away under a click. */
export function stretchAt(
  state: GameState,
  sectionId: number,
  at: Vec3,
): { points: Vec3[] } | null {
  const section = sectionState(state, sectionId);
  const s = section && findStretch(state, section, at);
  return s ? { points: part(s.g, s.line, s.lo, s.hi).points } : null;
}

/** Takes away the road under a click, up to the next junctions, if every building keeps a way. */
export function removeRoad(
  state: GameState,
  cmd: { sectionId: number; at: Vec3 },
  actor: CompanyId = PLAYER,
): CommandResult {
  const section = ownSection(state, cmd.sectionId, actor);
  if (typeof section === 'string') return fail(section);
  const stretch = findStretch(state, section, cmd.at);
  if (!stretch) return fail('NO_ROAD_HERE');
  const { g, line, lo, hi } = stretch;
  const net = section.roadNet!;
  // Every building stands on a road cell, the depot on the hub.
  const built = state.buildings
    .filter((b) => b.sectionId === section.id)
    .map((b) => cellOf(g, plotOf(state, b.plotId)!.dir)!);
  // Lines of one cell only say that a plot lies on a road: they draw nothing.
  const others = net.polylines.filter((l) => l !== line && l.cells.length > 1);
  const rest = [part(g, line, 0, lo), part(g, line, hi, line.cells.length - 1)].filter(
    (l) => l.cells.length > 1,
  );
  const cells = new Set([...built, ...[...others, ...rest].flatMap((l) => l.cells)]);
  const joined = joinedCells(cells, cellOf(g, g.hub)!);
  if (cells.size === net.roadCells.length || built.some((c) => !joined.has(c))) {
    return fail('ROAD_IN_USE');
  }
  const pieces = rest.map((l) => ({ id: newId(state), ...l }));
  replaceRoads(state, section, [...others, ...pieces], cells);
  return OK;
}
