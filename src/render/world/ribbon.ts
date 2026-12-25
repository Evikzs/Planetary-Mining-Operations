import { BufferGeometry, Float32BufferAttribute, Uint32BufferAttribute } from 'three';
import type { Terrain } from '../../shared/terrain';
import { cross, normalize, scale, sub, add, type Vec3 } from '../../shared/vec3';
import type { WorldView } from '../../sim/views';

export interface Ribbon {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

/**
 * A flat strip along a path: two vertices per point, width/2 either side of it,
 * across the path and the surface normal; triangles face along the normal.
 */
export function ribbonGeometry(points: Vec3[], normals: Vec3[], width: number): Ribbon {
  const n = points.length;
  const positions = new Float32Array(n * 6);
  const outNormals = new Float32Array(n * 6);
  for (let i = 0; i < n; i++) {
    const p = points[i]!;
    const tangent = sub(points[Math.min(n - 1, i + 1)]!, points[Math.max(0, i - 1)]!);
    const side = scale(normalize(cross(tangent, normals[i]!)), width / 2);
    positions.set([...add(p, side), ...sub(p, side)], i * 6);
    outNormals.set([...normals[i]!, ...normals[i]!], i * 6);
  }
  const indices = new Uint32Array((n - 1) * 6);
  for (let i = 0; i < n - 1; i++) {
    const [l, r] = [i * 2, i * 2 + 1];
    indices.set([l, l + 2, r, r, l + 2, r + 2], i * 6);
  }
  return { positions, normals: outNormals, indices };
}

/** A strip along a line over the Moon, each edge set `lift` above the ground beneath it. */
export function drapedRibbon(
  dirs: Vec3[],
  width: number,
  terrain: Terrain,
  radius: number,
  lift: number,
): Ribbon {
  const at = (d: Vec3): Vec3 => scale(d, radius + terrain.height(d) + lift);
  const r = ribbonGeometry(dirs.map(at), dirs, width);
  for (let k = 0; k < r.positions.length; k += 3) {
    const d = normalize([r.positions[k]!, r.positions[k + 1]!, r.positions[k + 2]!]);
    r.positions.set(at(d), k);
  }
  return r;
}

/** Many strips as one geometry. */
export function mergeRibbons(parts: Ribbon[]): BufferGeometry {
  const positions = new Float32Array(parts.reduce((n, r) => n + r.positions.length, 0));
  const normals = new Float32Array(positions.length);
  const indices = new Uint32Array(parts.reduce((n, r) => n + r.indices.length, 0));
  let [v, i] = [0, 0];
  for (const r of parts) {
    positions.set(r.positions, v * 3);
    normals.set(r.normals, v * 3);
    indices.set(
      r.indices.map((x) => x + v),
      i,
    );
    v += r.positions.length / 3;
    i += r.indices.length;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  g.setIndex(new Uint32BufferAttribute(indices, 1));
  return g;
}

/** Every other stretch of `n` steps along a line. */
export const dashes = (points: Vec3[], n: number): Vec3[][] =>
  Array.from({ length: Math.ceil((points.length - 1) / (2 * n)) }, (_, k) =>
    points.slice(2 * n * k, 2 * n * k + n + 1),
  );

/** What to draw of a haul road: the whole line, or dashes while it is being built. */
export const haulLines = (road: WorldView['haulRoads'][number]): Vec3[][] =>
  road.built ? [road.points] : dashes(road.points, 4);
