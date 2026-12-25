import { describe, expect, it } from 'vitest';
import { Group, type InstancedMesh, Matrix4, Vector3 } from 'three';
import { BeltLayer } from '../../src/render/world/beltLayer';
import { createSceneUniforms } from '../../src/render/world/kit';
import { LUNA_RADIUS } from '../../src/shared/scale';
import { createTerrain } from '../../src/shared/terrain';
import { angleBetween, arc, normalize, type Vec3 } from '../../src/shared/vec3';
import type { WorldView } from '../../src/sim/views';

const LIFT = 2.5 / 40;
const belt = (id: number, from: Vec3, to: Vec3) => ({
  id,
  buildingId: 7,
  ...arc(from, to, LUNA_RADIUS, 0.2),
});
const world = (...belts: ReturnType<typeof belt>[]) => ({ belts }) as unknown as WorldView;

describe('belts on the ground', () => {
  const group = new Group();
  const terrain = createTerrain(42);
  const layer = new BeltLayer(group, terrain, LUNA_RADIUS, createSceneUniforms(42), false);
  const plot: Vec3 = [0, 0, 1];
  const [hub, east] = [normalize([0, 0.04, 1]), normalize([0.05, 0, 1])];

  /** The directions of the middles of all belt segments. */
  function drawn(): Vec3[] {
    // The segment mesh is the only one at belt height with a stretched z.
    const m = new Matrix4();
    const at = new Vector3();
    for (const child of group.children as InstancedMesh[]) {
      const out: Vec3[] = [];
      for (let i = 0; i < child.count; i++) {
        child.getMatrixAt(i, m);
        at.setFromMatrixPosition(m);
        const dir = normalize([at.x, at.y, at.z]);
        if (Math.abs(at.length() - LUNA_RADIUS - terrain.height(dir) - LIFT) < 0.02) out.push(dir);
      }
      if (out.length > 10) return out;
    }
    return [];
  }
  const near = (line: Vec3[], p: Vec3) =>
    Math.min(...line.map((d) => angleBetween(d, p) * LUNA_RADIUS));

  it('a belt with a new line is drawn there, under the same id', () => {
    layer.setWorld(world(belt(1, plot, hub)));
    expect(near(drawn(), hub)).toBeLessThan(0.2);
    expect(near(drawn(), east)).toBeGreaterThan(3);
    layer.setWorld(world(belt(1, plot, east)));
    expect(near(drawn(), east)).toBeLessThan(0.2);
    expect(near(drawn(), hub)).toBeGreaterThan(3);
  });
});
