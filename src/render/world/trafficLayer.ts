import { AdditiveBlending, Mesh, MeshBasicMaterial, type Object3D } from 'three';
import type { Terrain } from '../../shared/terrain';
import type { Trip } from '../../shared/trips';
import { scale, type Vec3 } from '../../shared/vec3';
import type { WorldView } from '../../sim/views';
import { ink } from '../../ui/tokens';
import type { GlobeCameraState } from '../camera/globeCamera';
import { visibleLayers } from './lod';
import { haulLines, mergeRibbons, ribbonGeometry } from './ribbon';

const LIFT = 0.15;
const HOUR = 60;

/** Line width for a section's roads: wider the more buses left in the last game hour. */
export const trafficWidth = (trips: number): number => Math.min(0.8, 0.15 + 0.05 * trips);

/** From orbit, roads as lines of lamp light that swell with rush hour. */
export class TrafficLayer {
  private readonly material = new MeshBasicMaterial({
    color: ink.lamp,
    transparent: true,
    opacity: 0.75,
    blending: AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  private roads: { sectionId: number | null; points: Vec3[] }[] = [];
  private mesh: Mesh | null = null;
  private key = '';

  constructor(
    private readonly parent: Object3D,
    private readonly terrain: Terrain,
    private readonly radius: number,
  ) {}

  setWorld(w: WorldView): void {
    // Buses never take the haul roads: those keep the thinnest line.
    this.roads = [
      ...w.roads,
      ...w.haulRoads.flatMap((r) => haulLines(r).map((points) => ({ sectionId: null, points }))),
    ];
    this.key = '';
  }

  setTrips(trips: Trip[], tick: number): void {
    const count = new Map<number | null, number>();
    for (const t of trips) {
      if (t.departTick >= tick - HOUR) count.set(t.sectionId, (count.get(t.sectionId) ?? 0) + 1);
    }
    const key = `${this.roads.length}|${[...count].sort((a, b) => a[0]! - b[0]!).join(';')}`;
    if (key === this.key) return;
    this.key = key;
    this.rebuild(count);
  }

  update(view: GlobeCameraState): void {
    if (this.mesh) this.mesh.visible = visibleLayers(view.altitude).traffic;
  }

  dispose(): void {
    this.mesh?.removeFromParent();
    this.mesh?.geometry.dispose();
    this.material.dispose();
  }

  private rebuild(count: Map<number | null, number>): void {
    const parts = this.roads
      .filter((r) => r.points.length > 1)
      .map((r) => {
        const at = (d: Vec3): Vec3 => scale(d, this.radius + this.terrain.height(d) + LIFT);
        return ribbonGeometry(
          r.points.map(at),
          r.points,
          trafficWidth(count.get(r.sectionId) ?? 0),
        );
      });
    this.mesh?.removeFromParent();
    this.mesh?.geometry.dispose();
    this.mesh = new Mesh(mergeRibbons(parts), this.material);
    this.parent.add(this.mesh);
  }
}
