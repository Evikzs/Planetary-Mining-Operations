import { Group, type Mesh, type MeshBasicMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { ToolLayer, type ToolPreview } from '../../src/render/world/toolLayer';
import { LUNA_RADIUS } from '../../src/shared/scale';
import { createTerrain } from '../../src/shared/terrain';
import { arc, normalize, type Vec3 } from '../../src/shared/vec3';
import { ink } from '../../src/ui/tokens';

const terrain = createTerrain(42);
const [a, b]: Vec3[] = [
  [0, 0, 1],
  [0.05, 0, 1],
].map(([x, y, z]) => normalize([x!, y!, z!]));
const line = arc(a!, b!, LUNA_RADIUS, 0.2).points;
const show = (over: Partial<ToolPreview>): ToolPreview => ({
  lines: [line],
  marks: [],
  limit: [],
  refused: false,
  ...over,
});

describe('the lines of a map tool', () => {
  const group = new Group();
  const layer = new ToolLayer(group, terrain, LUNA_RADIUS);
  const meshes = () => group.children as Mesh<Mesh['geometry'], MeshBasicMaterial>[];
  const colour = () => `#${meshes()[0]!.material.color.getHexString()}`;

  it('lie on the ground, in lamp light, or in the hazard colour when the game says no', () => {
    layer.set(show({}));
    expect(meshes()).toHaveLength(1);
    expect(colour()).toBe(ink.lamp);
    const at = meshes()[0]!.geometry.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      const p: Vec3 = [at.getX(i), at.getY(i), at.getZ(i)];
      const height = Math.hypot(...p) - LUNA_RADIUS - terrain.height(normalize(p));
      expect(height).toBeCloseTo(0.06, 4);
    }
    layer.set(show({ refused: true }));
    expect(meshes()).toHaveLength(1);
    expect(colour()).toBe(ink.hazard);
  });

  it('ring each point, and draw the reach apart and fainter', () => {
    layer.set(show({ lines: [], marks: [a!] }));
    const one = meshes()[0]!.geometry.getAttribute('position').count;
    layer.set(show({ lines: [], marks: [a!, b!], limit: [line] }));
    const [marks, limit] = meshes();
    expect(marks!.geometry.getAttribute('position').count).toBe(2 * one);
    expect(limit!.material.opacity).toBeLessThan(marks!.material.opacity);
  });

  it('go when the tool is put down, and leave nothing behind', () => {
    let freed = 0;
    for (const m of meshes()) m.geometry.addEventListener('dispose', () => freed++);
    layer.set(null);
    expect(meshes()).toHaveLength(0);
    expect(freed).toBe(2);
  });
});
