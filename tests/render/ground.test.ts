import { describe, expect, it } from 'vitest';
import { cameraPose, createCameraState } from '../../src/render/camera/globeCamera';
import { groundHit } from '../../src/render/world/picking';
import { LUNA_RADIUS } from '../../src/shared/scale';
import { createTerrain } from '../../src/shared/terrain';
import {
  add,
  angleBetween,
  fibonacciSphere,
  normalize,
  scale,
  sub,
  tangentBasis,
  type Vec3,
} from '../../src/shared/vec3';

const terrain = createTerrain(42);
const surface = (dir: Vec3): Vec3 => scale(dir, LUNA_RADIUS + terrain.height(dir));
const apart = (a: Vec3, b: Vec3) => angleBetween(a, b) * LUNA_RADIUS;

describe('the ground under a click', () => {
  it('is the point the camera looks at, at any height and tilt', () => {
    for (const dir of fibonacciSphere(40)) {
      for (const altitude of [0.5, 1.5, 4, 12, 30, 200]) {
        const { position, target } = cameraPose(
          createCameraState(dir, altitude),
          LUNA_RADIUS,
          terrain.height(dir),
        );
        const hit = groundHit(terrain, LUNA_RADIUS, position, normalize(sub(target, position)))!;
        // A ridge on the way may hide the target: then the hit is nearer.
        const [near, far] = [surface(hit), target].map((p) => Math.hypot(...sub(p, position)));
        expect(near).toBeLessThan(far! + 0.05);
        if (altitude >= 4) expect(apart(hit, dir)).toBeLessThan(0.05);
      }
    }
  });

  /** The first ground on a ray, found by a walk in steps of 40 centimetres. */
  const walk = (eye: Vec3, toward: Vec3): Vec3 | null => {
    for (let t = 0; t < 20; t += 0.01) {
      const p = add(eye, scale(toward, t));
      if (Math.hypot(...p) <= LUNA_RADIUS + terrain.height(normalize(p))) return normalize(p);
    }
    return null;
  };

  it('is the ridge in front, not the ground behind it', () => {
    let hits = 0;
    for (const dir of fibonacciSphere(12)) {
      const eye = scale(dir, LUNA_RADIUS + terrain.height(dir) + 1.2);
      const { east, north } = tangentBasis(dir);
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const level = add(scale(east, Math.sin(a)), scale(north, Math.cos(a)));
        const toward = normalize(add(level, scale(dir, -0.15)));
        const first = walk(eye, toward);
        if (!first) continue;
        hits++;
        expect(apart(groundHit(terrain, LUNA_RADIUS, eye, toward)!, first)).toBeLessThan(0.02);
      }
    }
    expect(hits).toBeGreaterThan(30);
  });

  it('is a hilltop against the sky', () => {
    // The highest ground of the Moon, seen level from some units away: no ground lies behind it.
    const top = fibonacciSphere(20_000).reduce((a, b) =>
      terrain.height(b) > terrain.height(a) ? b : a,
    );
    const { east } = tangentBasis(top);
    for (const away of [5, 8, -6]) {
      const goal = scale(top, LUNA_RADIUS + terrain.height(top) - 0.04);
      const eye = add(goal, scale(east, away));
      const toward = scale(east, -Math.sign(away));
      const hit = groundHit(terrain, LUNA_RADIUS, eye, toward);
      expect(hit).not.toBeNull();
      expect(apart(hit!, walk(eye, toward)!)).toBeLessThan(0.02);
    }
  });

  it('is nothing in the sky', () => {
    const up: Vec3 = [0, 0, 1];
    expect(groundHit(terrain, LUNA_RADIUS, scale(up, 105), up)).toBeNull();
    expect(groundHit(terrain, LUNA_RADIUS, scale(up, 105), [0, 1, 0])).toBeNull();
  });
});
