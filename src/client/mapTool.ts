import { signal } from '@preact/signals';
import { MAX_WAYPOINTS } from '../data/balance';
import type { ToolPreview } from '../render/world/toolLayer';
import { add, angleBetween, arc, scale, tangentBasis, type Vec3 } from '../shared/vec3';
import type { RoadPlan } from '../sim/build/roadTool';
import type { Command, CommandError } from '../sim/commands';
import type { WorldView } from '../sim/views';
import { REACH } from '../sim/world/roads';
import { sectionAt } from '../sim/world/sections';
import { simClient, world } from './store';

interface RoadTool {
  kind: 'road';
  sectionId: number;
  from: Vec3 | null;
  /** The road under the start, up to the next junctions: it can be taken away. */
  stretch: Vec3[] | null;
  to: Vec3 | null;
  /** The road from start to end; null until the game has laid it out. */
  plan: RoadPlan | null;
  /** Why the game says no to the last step. */
  error: CommandError | null;
}

interface BeltTool {
  kind: 'reroute';
  beltId: number;
  sectionId: number;
  /** The belt passes points now, so a way without any is a change too. */
  bent: boolean;
  waypoints: Vec3[];
  error: CommandError | null;
}

/** What the player has in hand on the map: the clicks go to it, not to the selection. */
export type MapTool = RoadTool | BeltTool;

export const mapTool = signal<MapTool | null>(null);

export const roadTool = (sectionId: number): RoadTool => ({
  kind: 'road',
  sectionId,
  from: null,
  stretch: null,
  to: null,
  plan: null,
  error: null,
});

export const beltTool = (beltId: number, sectionId: number, bent: boolean): BeltTool => ({
  kind: 'reroute',
  beltId,
  sectionId,
  bent,
  waypoints: [],
  error: null,
});

/** The tool after a click on the ground. */
export function toolClick(tool: MapTool, dir: Vec3): MapTool {
  if (tool.kind === 'reroute') {
    return tool.waypoints.length < MAX_WAYPOINTS
      ? { ...tool, waypoints: [...tool.waypoints, dir], error: null }
      : { ...tool, error: 'TOO_MANY_POINTS' };
  }
  return tool.from
    ? { ...tool, to: dir, plan: null, error: null }
    : { ...tool, from: dir, error: null };
}

/** The tool with its last click taken back; null when there is none, and the player leaves it. */
export function toolBack(tool: MapTool): MapTool | null {
  if (tool.kind === 'reroute') {
    const { waypoints } = tool;
    return waypoints.length ? { ...tool, waypoints: waypoints.slice(0, -1), error: null } : null;
  }
  if (tool.to) return { ...tool, to: null, plan: null, error: null };
  return tool.from ? roadTool(tool.sectionId) : null;
}

/** What the tool can do now: the command, and the word on its button. */
export function toolAction(tool: MapTool): { verb: string; cmd: Command } | null {
  if (tool.kind === 'reroute') {
    const { beltId, bent, waypoints } = tool;
    if (!bent && !waypoints.length) return null;
    return { verb: 'Re-route', cmd: { t: 'rerouteBelt', beltId, waypoints } };
  }
  const { sectionId, from, to, plan, stretch } = tool;
  if (from && to) {
    return plan && { verb: 'Build', cmd: { t: 'buildRoad', sectionId, from, to } };
  }
  return from && stretch && { verb: 'Remove', cmd: { t: 'removeRoad', sectionId, at: from } };
}

const hubOf = (w: WorldView, sectionId: number): Vec3 =>
  w.plots.find((p) => p.sectionId === sectionId && p.kind === 'hub')!.dir;

/** Whether a tool works at a point: in its section, and for roads not too far from the hub. */
function inReach(tool: MapTool, dir: Vec3, w: WorldView): boolean {
  if (sectionAt(w.sections, dir) !== tool.sectionId) return false;
  return tool.kind === 'reroute' || angleBetween(dir, hubOf(w, tool.sectionId)) * w.radius <= REACH;
}

/** A click on the ground with a tool in hand; for a road it asks the game what lies there. */
export async function clickMap(dir: Vec3): Promise<void> {
  const [tool, w, client] = [mapTool.value, world.value, simClient.value];
  if (!tool || !w || !client) return;
  if (!inReach(tool, dir, w)) {
    mapTool.value = { ...tool, error: 'OUTSIDE_SECTION' };
    return;
  }
  const next = toolClick(tool, dir);
  mapTool.value = next;
  if (next.kind !== 'road' || !next.from) return;
  const { sectionId, from, to } = next;
  const found = to
    ? await client.planRoad(sectionId, from, to)
    : { stretch: await client.stretchAt(sectionId, from) };
  // The player may have gone on in the meantime.
  if (mapTool.value !== next) return;
  if (typeof found === 'string') mapTool.value = { ...next, error: found };
  else if ('stretch' in found) mapTool.value = { ...next, stretch: found.stretch };
  else mapTool.value = { ...next, plan: found };
}

/** Points along the circle that roads can reach. */
const RING = 288;

/** The circle round the hub that roads can reach, where it runs through the section's land. */
function reachLines(w: WorldView, sectionId: number): Vec3[][] {
  const hub = hubOf(w, sectionId);
  const { east, north } = tangentBasis(hub);
  const [out, up] = [Math.sin(REACH / w.radius), Math.cos(REACH / w.radius)];
  const lines: Vec3[][] = [[]];
  for (let i = 0; i <= RING; i++) {
    const a = (2 * Math.PI * i) / RING;
    const aside = add(scale(east, out * Math.sin(a)), scale(north, out * Math.cos(a)));
    const p = add(scale(hub, up), aside);
    if (sectionAt(w.sections, p) === sectionId) lines.at(-1)!.push(p);
    else if (lines.at(-1)!.length) lines.push([]);
  }
  return lines.filter((l) => l.length > 1);
}

/** What the map draws for the tool. */
export function toolPreview(tool: MapTool, w: WorldView): ToolPreview {
  const between = (a: Vec3, b: Vec3) => arc(a, b, w.radius, 0.2).points;
  const refused = tool.error !== null;
  if (tool.kind === 'reroute') {
    const belt = w.belts.find((b) => b.id === tool.beltId);
    if (!belt) return { lines: [], marks: [], limit: [], refused };
    const stops = [belt.points[0]!, ...tool.waypoints, belt.points.at(-1)!];
    const lines = stops.slice(1).map((stop, i) => between(stops[i]!, stop));
    return { lines, marks: tool.waypoints, limit: [], refused };
  }
  const { from, to, plan, stretch } = tool;
  const line = to ? (plan?.points ?? (refused ? between(from!, to) : null)) : stretch;
  return {
    lines: line ? [line] : [],
    marks: [from, to].filter((p) => p !== null),
    limit: reachLines(w, tool.sectionId),
    refused,
  };
}
