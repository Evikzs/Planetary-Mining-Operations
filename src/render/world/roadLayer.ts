import { Mesh, MeshLambertMaterial, type Object3D } from 'three';
import type { Terrain } from '../../shared/terrain';
import type { Vec3 } from '../../shared/vec3';
import type { WorldView } from '../../sim/views';
import { kit } from '../../ui/tokens';
import type { GlobeCameraState } from '../camera/globeCamera';
import { visibleLayers } from './lod';
import { drapedRibbon, haulLines, mergeRibbons, type Ribbon } from './ribbon';

const WIDTH = 0.18;
const HAUL_WIDTH = 0.3;
const LIFT = 0.02;

/**
 * Dark asphalt ribbons draped over the ground, the haul roads wider than the rest; from altitude
 * 30 the traffic lines take over.
 */
export class RoadLayer {
  private readonly material = new MeshLambertMaterial({
    color: kit.road,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  private readonly built = new Map<string, Ribbon[]>();
  private mesh: Mesh | null = null;

  constructor(
    private readonly parent: Object3D,
    private readonly terrain: Terrain,
    private readonly radius: number,
  ) {}

  setWorld(w: WorldView): void {
    const parts = [
      ...w.roads.flatMap((r) => this.ribbons(`${r.id}`, [r.points], WIDTH)),
      ...w.haulRoads.flatMap((r) => this.ribbons(`${r.id}:${r.built}`, haulLines(r), HAUL_WIDTH)),
    ];
    this.mesh?.removeFromParent();
    this.mesh?.geometry.dispose();
    this.mesh = new Mesh(mergeRibbons(parts), this.material);
    this.mesh.receiveShadow = true;
    this.parent.add(this.mesh);
  }

  update(view: GlobeCameraState): void {
    if (this.mesh) this.mesh.visible = !visibleLayers(view.altitude).traffic;
  }

  dispose(): void {
    this.mesh?.removeFromParent();
    this.mesh?.geometry.dispose();
    this.material.dispose();
  }

  private ribbons(key: string, lines: Vec3[][], width: number): Ribbon[] {
    const { terrain, radius } = this;
    const kept =
      this.built.get(key) ?? lines.map((line) => drapedRibbon(line, width, terrain, radius, LIFT));
    this.built.set(key, kept);
    return kept;
  }
}
