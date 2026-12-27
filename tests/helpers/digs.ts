import { DIG } from '../../src/data/balance';
import { nearest, smoothStroke, strokeLength, type Flat, type Stroke } from '../../src/shared/dig';
import { angleBetween, type Vec3 } from '../../src/shared/vec3';
import type { Dig } from '../../src/sim/build/digs';
import { gridFor, sectionState, toDir, toFlat } from '../../src/sim/build/sections';
import { haulPoints } from '../../src/sim/haul/roads';
import { newId, type GameState } from '../../src/sim/state';
import { worldOf } from '../../src/sim/world/luna';
import { cellDir, cellOf, GRID_SIZE } from '../../src/sim/world/roads';
import { HOME } from './game';

const apart = (a: Flat, b: Flat): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Points on a circle round a place, back to the first one. */
export const round = (at: Flat, r = 1, n = 48): Flat[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = (2 * Math.PI * i) / n;
    return [at[0] + r * Math.cos(a), at[1] + r * Math.sin(a)];
  });

/** The ground under flat places of a section. */
export const ground = (s: GameState, places: readonly Flat[], sectionId = HOME): Vec3[] =>
  places.map((p) => toDir(gridFor(s, sectionId), p));

/**
 * Places round which a ring of radius `r` is legal, nearest to the hub first; `count` of them can
 * lie side by side. The ground is good for a road up to 0.9 units outside each ring.
 */
export function ringSpots(s: GameState, count = 1, sectionId = HOME, r = 1): Flat[] {
  const g = gridFor(s, sectionId);
  const near = (dir: Vec3) => angleBetween(dir, g.hub) * g.radius < 20;
  const plots = worldOf(s).plots.flatMap((p) => (near(p.dir) ? [toFlat(g, p.dir)] : []));
  const lines: Stroke[] = [
    ...sectionState(s, sectionId)!.roadNet!.polylines.map((l) => l.points),
    ...s.haulRoads.map((r) => haulPoints(s, r.a, r.b, r.id).points),
  ].map((points) => ({ line: points.filter(near).map((p) => toFlat(g, p)), closed: false }));
  const digs = s.digs.filter((d) => d.sectionId === sectionId);
  const cells = Array.from({ length: GRID_SIZE ** 2 }, (_, c) => c)
    .filter((c) => g.hubComponent[c])
    .map((c) => toFlat(g, cellDir(g, c)))
    .sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  const open = ([x, y]: Flat): boolean => {
    for (let out = 0.25; out <= r + 0.9; out += 0.15) {
      for (const p of round([x, y], out, 24)) {
        const c = cellOf(g, toDir(g, p));
        if (c === null || !g.passable[c]) return false;
      }
    }
    return true;
  };
  const found: Flat[] = [];
  for (const at of cells) {
    if (found.length === count) break;
    if (found.some((f) => apart(f, at) < 2 * r + 0.7)) continue;
    if (plots.some((p) => apart(p, at) < r + 1.3)) continue;
    if (lines.some((l) => nearest(l, at).d < r + 0.5)) continue;
    if (digs.some((d) => nearest(d, at).d < r + 0.7)) continue;
    if (open(at)) found.push(at);
  }
  if (found.length < count) throw new Error(`section ${sectionId} has ${found.length} ring spots`);
  return found;
}

/** The stroke of a legal ring in a section, as a hand on the map would draw it. */
export const ringAt = (s: GameState, sectionId = HOME, nth = 0): Vec3[] =>
  ground(s, round(ringSpots(s, nth + 1, sectionId)[nth]!), sectionId);

/** A finished trench that nobody paid for. */
export function putDig(s: GameState, raw: Flat[], over: Partial<Dig> = {}): Dig {
  const stroke = smoothStroke(raw);
  const length = strokeLength(stroke);
  const kg = Math.round(length * DIG.kgPerUnit);
  const workMinutes = length * DIG.minutesPerUnit;
  const dig: Dig = {
    id: newId(s),
    sectionId: HOME,
    ...stroke,
    middle: null,
    minutes: workMinutes,
    workMinutes,
    kg,
    givenKg: kg,
    landCents: 0,
    soilCents: 0,
    ...over,
  };
  s.digs.push(dig);
  return dig;
}

/** A finished ring with its plot, on the first place that takes one. */
export function putRing(s: GameState, sectionId = HOME, over: Partial<Dig> = {}): Dig {
  const [at] = ringSpots(s, 1, sectionId);
  return putDig(s, round(at!), { sectionId, middle: at!, ...over });
}
