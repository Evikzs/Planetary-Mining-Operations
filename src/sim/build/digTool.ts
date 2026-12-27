import { DIG } from '../../data/balance';
import type { BuildingDef } from '../../data/buildings';
import {
  nearest,
  roomiest,
  smoothStroke,
  snap,
  strokeLength,
  type Flat,
  type Stroke,
} from '../../shared/dig';
import { PLOT_SPACING } from '../../shared/scale';
import { angleBetween, dot, normalize, type Vec3 } from '../../shared/vec3';
import { fail, OK, type CommandError, type CommandResult } from '../commands';
import { activeCompany, companyOf, PLAYER, type CompanyId } from '../companies';
import { recognize } from '../finance/books';
import { haulPoints, TRENCH_ROOM } from '../haul/roads';
import { newId, type GameState } from '../state';
import { worldOf } from '../world/luna';
import { cellDir, cellOf, REACH, type SectionGrid } from '../world/roads';
import { sectionAt } from '../world/sections';
import { pay, shortFor } from './cost';
import { plotOccupied } from './construction';
import { digDone, type Dig } from './digs';
import { CITY_PLOTS, ringsIn } from './plots';
import { actorSection, gridFor, groundOf, sectionState, toDir, toFlat } from './sections';

/** A raw stroke of more points is no trench: the longest one takes 600. */
const MOST_POINTS = 2000;
/** What the middle line of a trench leaves to the middle of a plot, to a road, to a trench. */
const PLOT_ROOM = DIG.plotRoom + DIG.width / 2;
const ROAD_ROOM = 0.35;
const TRENCH_GAP = 0.6;
/** A line may come near to itself within this length: a bend does. */
const OWN_REACH = 1.2;

/** Why a closed line makes no plot. */
export type NoPlot = 'small' | 'nearPlot' | 'full' | 'cutOff';

export interface DigPlan {
  points: Vec3[];
  closed: boolean;
  length: number;
  /** The middle of the plot it makes. */
  middle: Vec3 | null;
  /** Why it makes none; null for an open line, and for one that nobody can dig. */
  noPlot: NoPlot | null;
  cents: number;
  kg: number;
  minutes: number;
  /** Why nobody can dig it, and the parts of the line at fault. Cash is not looked at. */
  error: CommandError | null;
  bad: Vec3[][];
}

const apart = (a: Flat, b: Flat): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** What is on the ground round a stroke, on the flat plane of its section. */
interface Around {
  /** Middles of plots, those inside rings too. */
  plots: Flat[];
  roads: Stroke[];
  haulRoads: Stroke[];
  trenches: Stroke[];
}

/** Looks in the section and its neighbours, no further from the stroke than any rule reaches. */
function around(state: GameState, sectionId: number, g: SectionGrid, line: Flat[]): Around {
  const world = worldOf(state);
  const [xs, ys] = [line.map((p) => p[0]), line.map((p) => p[1])];
  const [west, south] = [Math.min(...xs) - PLOT_SPACING, Math.min(...ys) - PLOT_SPACING];
  const [east, north] = [Math.max(...xs) + PLOT_SPACING, Math.max(...ys) + PLOT_SPACING];
  const near = ([x, y]: Flat) => x > west && x < east && y > south && y < north;
  const here = new Set([sectionId, ...world.sections[sectionId]!.neighbors]);
  const flat = (points: readonly Vec3[]) => points.map((p) => toFlat(g, p));
  /** The pieces of a line that come near the stroke. */
  const pieces = (points: readonly Vec3[]): Stroke[] => {
    const all = flat(points);
    return all.flatMap((p, i) => {
      const to = all[i + 1];
      return to && (near(p) || near(to)) ? [{ line: [p, to], closed: false }] : [];
    });
  };
  const digs = state.digs.filter((d) => here.has(d.sectionId));
  return {
    plots: flat([
      ...world.plots.filter((p) => here.has(p.sectionId)).map((p) => p.dir),
      ...[...here].flatMap((id) => ringsIn(state, id).map((r) => r.dir)),
    ]).filter(near),
    roads: [...here].flatMap((id) =>
      (sectionState(state, id)?.roadNet?.polylines ?? []).flatMap((l) => pieces(l.points)),
    ),
    haulRoads: state.haulRoads
      .filter((r) => here.has(r.a) || here.has(r.b))
      .flatMap((r) => pieces(haulPoints(state, r.a, r.b, r.id).points)),
    trenches: digs.flatMap((d) => {
      if (d.sectionId === sectionId) return d.line.some(near) ? [d] : [];
      const ground = groundOf(state, d.sectionId);
      const there = flat(d.line.map((p) => toDir(ground, p)));
      return there.some(near) ? [{ line: there, closed: d.closed }] : [];
    }),
  };
}

const meets = (lines: readonly Stroke[], p: Flat, room: number): boolean =>
  lines.some((l) => nearest(l, p).d < room);

/** What is wrong with each point of a line; null where a crew can dig. */
function faults(
  state: GameState,
  sectionId: number,
  g: SectionGrid,
  stroke: Stroke,
  there: Around,
): (CommandError | null)[] {
  const { line, closed } = stroke;
  const { sections } = worldOf(state);
  const length = strokeLength(stroke);
  const step = length / Math.max(1, closed ? line.length : line.length - 1);
  const dug = state.digs.filter((d) => d.sectionId === sectionId);
  const left = DIG.maxLength - dug.reduce((sum, d) => sum + strokeLength(d), 0);
  const within = (dir: Vec3) =>
    angleBetween(dir, g.hub) * g.radius <= REACH && sectionAt(sections, dir) === sectionId;
  const ground = (p: Flat): CommandError | null => {
    const dir = toDir(g, p);
    const cell = cellOf(g, dir);
    if (cell === null || !within(dir)) return 'OUTSIDE_SECTION';
    if (g.passable[cell]) return null;
    return within(cellDir(g, cell)) ? 'TOO_STEEP' : 'OUTSIDE_SECTION';
  };
  return line.map((p, i) => {
    if ((closed ? i + 1 : i) * step > left) return 'TRENCH_LIMIT';
    const before = line[i - 1] ?? (closed ? line.at(-1)! : p);
    const after = line[i + 1] ?? (closed ? line[0]! : p);
    const k = DIG.width / 2 / (apart(before, after) || 1);
    const [x, y] = [(before[1] - after[1]) * k, (after[0] - before[0]) * k];
    const edges: Flat[] = [p, [p[0] + x, p[1] + y], [p[0] - x, p[1] - y]];
    const off = edges.map(ground);
    if (off.includes('OUTSIDE_SECTION')) return 'OUTSIDE_SECTION';
    if (off.includes('TOO_STEEP')) return 'TOO_STEEP';
    if (there.plots.some((q) => apart(q, p) < PLOT_ROOM)) return 'ON_PLOT';
    if (meets(there.roads, p, ROAD_ROOM) || meets(there.haulRoads, p, TRENCH_ROOM)) {
      return 'ON_ROAD';
    }
    const itself = line.some((q, j) => {
      const along = Math.abs(i - j) * step;
      const way = closed ? Math.min(along, length - along) : along;
      return way > OWN_REACH && apart(p, q) < TRENCH_GAP;
    });
    return itself || meets(there.trenches, p, TRENCH_GAP) ? 'ON_TRENCH' : null;
  });
}

/** The plot that a closed line makes, or why it makes none. */
function plotIn(
  state: GameState,
  sectionId: number,
  g: SectionGrid,
  stroke: Stroke,
  plots: Flat[],
): { middle: Flat } | { noPlot: NoPlot | null } {
  if (!stroke.closed) return { noPlot: null };
  if (ringsIn(state, sectionId).length >= DIG.maxPlots) return { noPlot: 'full' };
  const inRing = (p: Flat) => nearest(stroke, p).d - PLOT_ROOM;
  const toPlots = (p: Flat) => Math.min(...plots.map((q) => apart(p, q))) - PLOT_SPACING;
  const best = roomiest(stroke, (raw) => {
    const p = snap(raw);
    const cell = cellOf(g, toDir(g, p));
    if (cell === null || !g.hubComponent[cell]) return -Infinity;
    return Math.min(inRing(p), toPlots(p));
  });
  if (best && best.room >= 0) return { middle: snap(best.p) };
  const fits = (room: (p: Flat) => number) => (roomiest(stroke, room)?.room ?? -1) >= 0;
  if (!fits(inRing)) return { noPlot: 'small' };
  return { noPlot: fits((p) => Math.min(inRing(p), toPlots(p))) ? 'cutOff' : 'nearPlot' };
}

/** The stretches of a line with a point at fault on them. */
function badParts(points: Vec3[], closed: boolean, off: (CommandError | null)[]): Vec3[][] {
  const parts: Vec3[][] = [];
  let open = false;
  for (let i = 0; i < points.length - (closed ? 0 : 1); i++) {
    const to = (i + 1) % points.length;
    const bad = off[i] !== null || off[to] !== null;
    if (bad && !open) parts.push([points[i]!]);
    if (bad) parts.at(-1)!.push(points[to]!);
    open = bad;
  }
  return parts;
}

/** A stroke as a trench of a section: its line, its plot, what it costs and what is wrong. */
function layOut(
  state: GameState,
  sectionId: number,
  raw: readonly Vec3[],
): { plan: DigPlan; dig: Omit<Dig, 'id'> } | CommandError {
  if (raw.length > MOST_POINTS) return 'TRENCH_LIMIT';
  const g = gridFor(state, sectionId);
  const dirs = raw.map(normalize);
  // The flat plane has no far side; a broken number is nowhere.
  if (!dirs.every((d) => dot(d, g.hub) > 1e-3)) return 'OUTSIDE_SECTION';
  const stroke = smoothStroke(dirs.map((d) => toFlat(g, d)));
  const length = strokeLength(stroke);
  const there = around(state, sectionId, g, stroke.line);
  const off = faults(state, sectionId, g, stroke, there);
  const error = off.find((e) => e !== null) ?? (length < DIG.minLength ? 'TOO_SHORT' : null);
  const inside = error ? { noPlot: null } : plotIn(state, sectionId, g, stroke, there.plots);
  const middle = 'middle' in inside ? inside.middle : null;
  const kg = Math.round(length * DIG.kgPerUnit);
  const soilCents = Math.round((kg * state.market.regolith.lastCents) / 1000);
  const landCents = Math.round(length * DIG.centsPerUnit) + (middle ? DIG.plotCents : 0);
  // A hair less, so that a round length does not take one minute more.
  const trench = Math.ceil(length * DIG.minutesPerUnit - 1e-6);
  const minutes = trench + (middle ? DIG.plotMinutes : 0);
  const points = stroke.line.map((p) => toDir(g, p));
  return {
    plan: {
      points,
      closed: stroke.closed,
      length,
      middle: middle && toDir(g, middle),
      noPlot: 'noPlot' in inside ? inside.noPlot : null,
      cents: landCents + soilCents,
      kg,
      minutes,
      error,
      bad: badParts(points, stroke.closed, off),
    },
    dig: {
      sectionId,
      ...stroke,
      middle,
      minutes: 0,
      workMinutes: minutes,
      kg,
      givenKg: 0,
      landCents,
      soilCents,
    },
  };
}

/** What a stroke on a section would dig and cost. A reason alone means that it is no stroke there. */
export function planDig(
  state: GameState,
  sectionId: number,
  points: readonly Vec3[],
  actor: CompanyId = PLAYER,
): DigPlan | CommandError {
  const section = actorSection(state, sectionId, actor);
  if (typeof section === 'string') return section;
  const laid = layOut(state, sectionId, points);
  return typeof laid === 'string' ? laid : laid.plan;
}

/** What filling in a trench takes: work, and as much regolith as came out of it. */
export const fillCost = (d: Pick<Dig, 'kg'>): BuildingDef['cost'] => ({
  cents: Math.round((d.kg * DIG.fillCentsPerUnit) / DIG.kgPerUnit),
  materials: { regolith: d.kg / 1000 },
});

/** Closes a finished trench: its plot goes, and its land value with it. */
export function fillIn(
  state: GameState,
  { digId }: { digId: number },
  actor: CompanyId = PLAYER,
): CommandResult {
  const company = activeCompany(state, actor);
  if (!company) return fail('NOT_FOUNDED');
  const filled = state.digs.find((d) => d.id === digId);
  if (!filled) return fail('UNKNOWN_ID');
  const section = sectionState(state, filled.sectionId);
  if (section?.owner !== actor) return fail('NOT_OWNED');
  if (!digDone(filled)) return fail('DIGGING');
  const plotId = CITY_PLOTS + digId;
  if (plotOccupied(state, plotId)) return fail('PLOT_IN_USE');
  const cost = fillCost(filled);
  const short = shortFor(state, actor, section.depot, cost);
  if (short) return fail(short);
  const spent = pay(state, actor, section.depot, cost);
  section.landCents -= filled.landCents;
  company.books.landCents -= filled.landCents;
  recognize(state, actor, -spent - filled.landCents);
  state.digs = state.digs.filter((d) => d !== filled);
  // A bus that left the plot keeps its line, so a save must hold it: the plot is gone.
  for (const t of state.trips) if (t.originPlotId === plotId) delete t.originPlotId;
  return OK;
}

/** Orders a trench. Its whole price goes on the books as land, the regolith until it comes out. */
export function dig(
  state: GameState,
  cmd: { sectionId: number; points: readonly Vec3[] },
  actor: CompanyId = PLAYER,
): CommandResult {
  const section = actorSection(state, cmd.sectionId, actor);
  if (typeof section === 'string') return fail(section);
  const laid = layOut(state, cmd.sectionId, cmd.points);
  if (typeof laid === 'string') return fail(laid);
  if (laid.plan.error) return fail(laid.plan.error);
  const cost = { cents: laid.plan.cents, materials: {} };
  const short = shortFor(state, actor, section.depot, cost);
  if (short) return fail(short);
  const spent = pay(state, actor, section.depot, cost);
  section.landCents += spent;
  companyOf(state, actor)!.books.landCents += spent;
  state.digs.push({ id: newId(state), ...laid.dig });
  return OK;
}
