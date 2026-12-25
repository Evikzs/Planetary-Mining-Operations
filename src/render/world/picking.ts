import { InstancedMesh, Matrix4, MeshBasicMaterial, SphereGeometry, type Raycaster } from 'three';
import { HEIGHT_MAX, HEIGHT_MIN, type Terrain } from '../../shared/terrain';
import { add, dot, len, normalize, scale, type Vec3 } from '../../shared/vec3';
import type { WorldView } from '../../sim/views';
import type { MapPick } from '../renderer';
import { MODEL_FOOTPRINT } from './models';
import { standAt } from './placement';

/** Finer than any ridge or crater rim, in world units. */
const RAY_STEP = 0.15;

/** Where a ray first meets the ground, as a direction from the Moon's middle; null in the sky. */
export function groundHit(
  terrain: Terrain,
  radius: number,
  origin: Vec3,
  toward: Vec3,
): Vec3 | null {
  const dirAt = (t: number): Vec3 => normalize(add(origin, scale(toward, t)));
  const above = (t: number): boolean =>
    len(add(origin, scale(toward, t))) > radius + terrain.height(dirAt(t));
  // All ground lies between two spheres: walk the ray from the outer one to the inner one.
  const middle = -dot(origin, toward);
  const halfChord = (height: number): number =>
    Math.sqrt(middle ** 2 - dot(origin, origin) + (radius + height) ** 2); // NaN: it misses
  const [outer, inner] = [halfChord(HEIGHT_MAX), halfChord(HEIGHT_MIN)];
  const start = Math.max(0, middle - outer);
  const end = Number.isNaN(inner) ? middle + outer : middle - inner;
  for (let t = start; t < end; t += RAY_STEP) {
    if (above(t + RAY_STEP)) continue;
    let [lo, hi] = [t, t + RAY_STEP];
    while (hi - lo > 1e-4) {
      const mid = (lo + hi) / 2;
      if (above(mid)) lo = mid;
      else hi = mid;
    }
    return dirAt(hi);
  }
  return null;
}

/** Invisible spheres over every plot; a hit on a built plot picks its building. */
export class PlotPicker {
  private readonly geometry = new SphereGeometry(MODEL_FOOTPRINT, 8, 6);
  private readonly material = new MeshBasicMaterial({ visible: false });
  private mesh: InstancedMesh | null = null;
  private plotIds: number[] = [];
  private buildingOn = new Map<number, number>();

  constructor(
    private readonly terrain: Terrain,
    private readonly radius: number,
  ) {}

  setWorld(w: WorldView): void {
    this.mesh?.dispose();
    this.plotIds = w.plots.map((p) => p.id);
    this.buildingOn = new Map(w.buildings.map((b) => [b.plotId, b.id]));
    this.mesh = new InstancedMesh(this.geometry, this.material, w.plots.length);
    const m = new Matrix4();
    w.plots.forEach((p, i) =>
      this.mesh!.setMatrixAt(i, standAt(p.dir, this.radius, this.terrain, 0, m, 0.2)),
    );
    this.mesh.updateMatrixWorld();
  }

  pick(raycaster: Raycaster): MapPick | null {
    if (!this.mesh) return null;
    const hit = raycaster.intersectObject(this.mesh)[0];
    if (hit?.instanceId === undefined) return null;
    const plotId = this.plotIds[hit.instanceId]!;
    const buildingId = this.buildingOn.get(plotId);
    return buildingId === undefined
      ? { kind: 'plot', id: plotId }
      : { kind: 'building', id: buildingId };
  }

  dispose(): void {
    this.mesh?.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
