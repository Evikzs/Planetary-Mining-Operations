import { Group, type InstancedMesh, type Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createCameraState } from '../../src/render/camera/globeCamera';
import { HaulLayer, haulLine, haulPose, type Haul } from '../../src/render/world/haulLayer';
import { createSceneUniforms } from '../../src/render/world/kit';
import { LUNA_RADIUS } from '../../src/shared/scale';
import { createTerrain } from '../../src/shared/terrain';
import {
  add,
  angleBetween,
  arc,
  cross,
  dot,
  normalize,
  sub,
  type Vec3,
} from '../../src/shared/vec3';
import type { WorldView } from '../../src/sim/views';

// Three hubs in a row, 38 and 21 units apart; a road joins each to the next.
const hubs = new Map<number, Vec3>([
  [1, [0, 0, 1]],
  [2, normalize([0.4, 0, 1])],
  [3, normalize([0.4, 0.23, 1])],
]);
const road = (a: number, b: number) => ({
  id: 10 * a + b,
  a,
  b,
  built: true,
  points: arc(hubs.get(a)!, hubs.get(b)!, LUNA_RADIUS, 0.25).points,
});
const roads = [road(1, 2), road(2, 3)];
const haul = (over: Partial<Haul> = {}): Haul => ({
  id: 3,
  kind: 'rover',
  hops: [1, 2],
  departTick: 100,
  arriveTick: 232,
  goodId: 'ilmenite',
  kg: 20_000,
  ...over,
});
const poseOf = (h: Haul) => {
  const line = haulLine(h, roads, hubs)!;
  return (time: number) => haulPose(h, line, time);
};
const apart = (a: Vec3, b: Vec3) => angleBetween(a, b) * LUNA_RADIUS;

describe('haulPose', () => {
  it('stands still for the dwell, starts and stops with ease, ends at the target hub', () => {
    const at = poseOf(haul());
    expect(at(99.9)).toBeNull();
    expect(at(232.1)).toBeNull();
    expect(apart(at(100)!.dir, hubs.get(1)!)).toBeLessThan(2);
    expect(apart(at(100)!.dir, at(105)!.dir)).toBeLessThan(1e-6);
    expect(apart(at(232)!.dir, hubs.get(2)!)).toBeLessThan(2);
    const perMinute = Array.from({ length: 127 }, (_, m) =>
      apart(at(105 + m)!.dir, at(106 + m)!.dir),
    );
    const cruise = perMinute[60]!;
    expect(cruise).toBeGreaterThan(0.28);
    expect(perMinute[0]).toBeLessThan(cruise / 4);
    expect(perMinute.at(-1)).toBeLessThan(cruise / 4);
    // Never faster than the steady middle of the trip.
    expect(Math.max(...perMinute)).toBeLessThan(cruise * 1.01);
  });

  it('a hauler faces the way it goes, level with the ground', () => {
    const at = poseOf(haul());
    const [now, next] = [at(170)!, at(171)!];
    expect(now.lift).toBe(0);
    expect(Math.abs(dot(now.heading, now.dir))).toBeLessThan(1e-9);
    expect(dot(now.heading, normalize(sub(next.dir, now.dir)))).toBeGreaterThan(0.999);
  });

  it('a rover follows the roads from hub to hub, either way, and keeps to the right', () => {
    const there = poseOf(haul({ hops: [1, 2, 3], arriveTick: 305 }));
    const back = poseOf(haul({ hops: [3, 2, 1], arriveTick: 305 }));
    const minutes = Array.from({ length: 2000 }, (_, i) => 105 + i / 10);
    for (const at of [there, back]) {
      const nearest = Math.min(...minutes.map((m) => apart(at(m)!.dir, hubs.get(2)!)));
      expect(nearest).toBeLessThan(0.1);
    }
    // Where they meet, each has its own lane.
    const meet = Math.min(...minutes.map((m) => apart(there(m)!.dir, back(m)!.dir)));
    expect(meet).toBeGreaterThan(0.1);
    const { dir, heading } = there(150)!;
    const middle = roads[0]!.points.reduce((a, b) => (apart(a, dir) < apart(b, dir) ? a : b));
    expect(dot(sub(dir, middle), cross(heading, dir))).toBeGreaterThan(0);
    expect(haulLine(haul({ hops: [1, 3] }), roads, hubs)).toBeNull();
  });

  it('a drone flies above the ground and lands', () => {
    // No road joins 1 and 3: a drone needs none.
    const h = haul({ kind: 'drone', hops: [1, 3], arriveTick: 145 });
    const at = poseOf(h);
    expect(at(104)!.lift).toBe(0);
    expect(at(145)!.lift).toBeCloseTo(0, 6);
    // Over the tallest building, 46 m, well before it is far from the hub.
    expect(at(110)!.lift).toBeGreaterThan(1.2);
    expect(at(125)!.lift).toBeGreaterThan(1.2);
    expect(at(140)!.lift).toBeGreaterThan(1.2);
    const mid = normalize(add(hubs.get(1)!, hubs.get(3)!));
    expect(apart(at(125)!.dir, mid)).toBeLessThan(1);
  });

  it('haulers that set out together drive one behind the other', () => {
    const [first, second] = [poseOf(haul({ id: 3 })), poseOf(haul({ id: 4 }))];
    for (const time of [100, 110, 170, 232]) {
      expect(apart(first(time)!.dir, second(time)!.dir)).toBeCloseTo(0.4, 2);
    }
  });
});

describe('haulers on the map', () => {
  const group = new Group();
  const layer = new HaulLayer(group, createTerrain(42), LUNA_RADIUS, createSceneUniforms(42));
  const plots = [...hubs].map(([sectionId, dir]) => ({ sectionId, kind: 'hub', dir }));
  layer.setWorld({ haulRoads: roads, plots } as unknown as WorldView);
  layer.setHauls([haul(), haul({ id: 8, kind: 'drone', hops: [1, 3], arriveTick: 145 })]);
  const distanceTo = (dir: Vec3) => (at: Vector3) => apart(normalize([at.x, at.y, at.z]), dir);

  it('shows each on its way, and a click finds the nearest', () => {
    layer.update(125, createCameraState(hubs.get(1)!, 40));
    expect(layer.shown).toBe(2);
    const drone = haulPose(
      haul({ id: 8, kind: 'drone', hops: [1, 3], arriveTick: 145 }),
      haulLine(haul({ kind: 'drone', hops: [1, 3] }), roads, hubs)!,
      125,
    )!;
    expect(layer.nearest(distanceTo(drone.dir), 0.5)).toBe(8);
    expect(layer.nearest(distanceTo(poseOf(haul())(125)!.dir), 100)).toBe(3);
    expect(layer.positionOf(8)!.length()).toBeGreaterThan(LUNA_RADIUS + 0.5);
    // The drone has landed: only the rover is left.
    layer.update(150, createCameraState(hubs.get(1)!, 40));
    expect(layer.shown).toBe(1);
    expect(layer.positionOf(8)).toBeNull();
  });

  it('has room for a large fleet', () => {
    const fleet = Array.from({ length: 40 }, (_, id) => haul({ id }));
    layer.setHauls(fleet);
    layer.update(170, createCameraState(hubs.get(1)!, 40));
    const meshes = group.children as InstancedMesh[];
    expect(meshes).toHaveLength(2);
    const rovers = meshes.find((m) => m.count > 0)!;
    expect(rovers.count).toBe(40);
    expect(rovers.instanceMatrix.count).toBeGreaterThanOrEqual(40);
    expect(fleet.filter((h) => !layer.positionOf(h.id))).toEqual([]);
  });

  it('from orbit there is nothing to see or click', () => {
    layer.update(125, createCameraState(hubs.get(1)!, 60));
    expect(layer.shown).toBe(0);
    expect(layer.nearest(() => 0, 0.5)).toBeNull();
  });
});
