import { Mesh, MeshBasicMaterial, type Object3D } from 'three';
import type { Terrain } from '../../shared/terrain';
import { localToDir, tangentBasis, type Vec3 } from '../../shared/vec3';
import { ink } from '../../ui/tokens';
import { dashes, drapedRibbon, mergeRibbons } from './ribbon';

/** What a map tool shows on the ground. */
export interface ToolPreview {
  /** The road or belt to come, or the stretch of road to go. */
  lines: Vec3[][];
  /** The points the player has set. */
  marks: Vec3[];
  /** How far the tool reaches. */
  limit: Vec3[][];
  /** The game says no. */
  refused: boolean;
}

const WIDTH = 0.14;
const LIMIT_WIDTH = 0.07;
const MARK_RADIUS = 0.3;
/** Above the roads. */
const LIFT = 0.06;

/** Lines on the ground for the tool in the player's hand: lamp light, or hazard when refused. */
export class ToolLayer {
  private readonly strong = this.paint(0.95);
  private readonly faint = this.paint(0.45);
  private meshes: Mesh[] = [];

  constructor(
    private readonly parent: Object3D,
    private readonly terrain: Terrain,
    private readonly radius: number,
  ) {}

  set(preview: ToolPreview | null): void {
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    this.meshes = [];
    if (!preview) return;
    this.strong.color.set(preview.refused ? ink.hazard : ink.lamp);
    this.show([...preview.lines, ...preview.marks.map((p) => this.ring(p))], WIDTH, this.strong);
    this.show(
      preview.limit.flatMap((line) => dashes(line, 2)),
      LIMIT_WIDTH,
      this.faint,
    );
  }

  dispose(): void {
    this.set(null);
    this.strong.dispose();
    this.faint.dispose();
  }

  private paint(opacity: number): MeshBasicMaterial {
    return new MeshBasicMaterial({
      color: ink.lamp,
      transparent: true,
      opacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6,
    });
  }

  private ring(center: Vec3): Vec3[] {
    const basis = tangentBasis(center);
    return Array.from({ length: 25 }, (_, i) => {
      const a = (i * Math.PI) / 12;
      const [x, y] = [MARK_RADIUS * Math.sin(a), MARK_RADIUS * Math.cos(a)];
      return localToDir(center, basis, x, y, this.radius);
    });
  }

  private show(lines: Vec3[][], width: number, material: MeshBasicMaterial): void {
    if (!lines.length) return;
    const parts = lines.map((line) => drapedRibbon(line, width, this.terrain, this.radius, LIFT));
    const mesh = new Mesh(mergeRibbons(parts), material);
    this.meshes.push(mesh);
    this.parent.add(mesh);
  }
}
