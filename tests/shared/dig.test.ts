import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  along,
  inside,
  nearest,
  roomiest,
  smoothStroke,
  strokeLength,
  type Flat,
  type Stroke,
} from '../../src/shared/dig';

/** Points on a circle round [0, 0], from one angle to another. */
const circle = (r: number, from: number, to: number, n = 80): Flat[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / n;
    return [r * Math.cos(a), r * Math.sin(a)];
  });
const far = ([x, y]: Flat): number => Math.hypot(x, y);
const straight: Stroke = smoothStroke([
  [0, 0],
  [2, 0],
]);
const ring = smoothStroke(circle(1, 0, 1.9 * Math.PI));

describe('smoothStroke', () => {
  it('a straight stroke keeps its ends and gets a point every 0.2 units', () => {
    expect(straight.closed).toBe(false);
    expect(straight.line).toHaveLength(11);
    expect(straight.line[0]).toEqual([0, 0]);
    expect(straight.line[1]).toEqual([0.2, 0]);
    expect(straight.line.at(-1)).toEqual([2, 0]);
    expect(strokeLength(straight)).toBeCloseTo(2, 9);
  });

  it('a shaky hand gives a smooth line', () => {
    const raw = Array.from({ length: 121 }, (_, i): Flat => [i * 0.05, i % 2 ? 0.04 : -0.04]);
    const { line } = smoothStroke(raw);
    for (const [, y] of line.slice(1, -1)) expect(Math.abs(y)).toBeLessThan(0.03);
    expect(strokeLength({ line, closed: false })).toBeCloseTo(6, 1);
  });

  it('a corner becomes a bend that a trench can take', () => {
    const { line } = smoothStroke([
      [0, 0],
      [3, 0],
      [3, 3],
    ]);
    for (let i = 2; i < line.length; i++) {
      const [a, b, c] = [line[i - 2]!, line[i - 1]!, line[i]!];
      const turn = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
      // Half a trench is 0.2 wide: a radius above that is a turn below one radian in 0.2 units.
      expect(Math.abs(turn)).toBeLessThan(0.75);
    }
  });

  it('a line that comes back near its start closes', () => {
    expect(ring.closed).toBe(true);
    expect(Math.abs(strokeLength(ring) / (2 * Math.PI) - 1)).toBeLessThan(0.03);
    for (const p of ring.line) expect(Math.abs(far(p) - 1)).toBeLessThan(0.04);
    // The line does not repeat its first point.
    const [first, last] = [ring.line[0]!, ring.line.at(-1)!];
    expect(Math.hypot(first[0] - last[0], first[1] - last[1])).toBeGreaterThan(0.15);
  });

  it('a line that runs past its start loses the rest', () => {
    const { line, closed } = smoothStroke(circle(1, 0, 2.3 * Math.PI));
    expect(closed).toBe(true);
    expect(Math.abs(strokeLength({ line, closed }) / (2 * Math.PI) - 1)).toBeLessThan(0.03);
  });

  it('a tail that crosses the start is cut at the crossing', () => {
    // A square whose last side runs one unit past the first.
    const { line, closed } = smoothStroke([
      [0, 0.5],
      [4, 0.5],
      [4, 4],
      [0.5, 4],
      [0.5, -0.5],
    ]);
    expect(closed).toBe(true);
    for (const [, y] of line) expect(y).toBeGreaterThan(0.4);
  });

  it('a line whose ends stay apart stays open', () => {
    expect(smoothStroke(circle(1, 0, 1.5 * Math.PI)).closed).toBe(false);
  });

  it('a short hook does not close', () => {
    const hook: Flat[] = [
      [0, 0],
      [1, 0],
      [1, 0.3],
      [0, 0.3],
    ];
    expect(smoothStroke(hook).closed).toBe(false);
  });

  it('any finite stroke gives finite points on the grid of 0.001', () => {
    const at = fc.double({ min: -50, max: 50, noNaN: true });
    fc.assert(
      fc.property(fc.array(fc.tuple(at, at), { maxLength: 200 }), (raw) => {
        const s = smoothStroke(raw);
        expect(s.line.length > 0).toBe(raw.length > 0);
        for (const v of s.line.flat()) {
          expect(Number.isFinite(v)).toBe(true);
          expect(Object.is(v, Math.round(v * 1000) / 1000 + 0)).toBe(true);
        }
        expect(Number.isFinite(strokeLength(s))).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});

describe('a line in use', () => {
  it('finds the nearest point of a line and how far along it lies', () => {
    expect(nearest(straight, [1.3, 0.5]).d).toBeCloseTo(0.5, 9);
    expect(nearest(straight, [1.3, 0.5]).at).toBeCloseTo(1.3, 9);
    expect(nearest(straight, [3, 0]).d).toBe(1);
    expect(nearest(straight, [3, 0]).at).toBeCloseTo(2, 9);
    expect(nearest({ line: [], closed: false }, [0, 0]).d).toBe(Infinity);
    expect(nearest({ line: [[1, 0]], closed: false }, [0, 0])).toEqual({ d: 1, at: 0 });
    // A ring runs on from its last point to its first.
    const square: Stroke = {
      line: [
        [0, 0],
        [2, 0],
        [2, 2],
        [0, 2],
      ],
      closed: true,
    };
    expect(nearest(square, [0.1, 1])).toEqual({ d: 0.1, at: 7 });
    expect(strokeLength(square)).toBe(8);
  });

  it('gives the point and the direction at a length', () => {
    const { p, dir } = along(straight, 1.3);
    expect(p[0]).toBeCloseTo(1.3, 9);
    expect(p[1]).toBeCloseTo(0, 9);
    expect(dir[0]).toBeCloseTo(1, 9);
    expect(along(straight, -1).p).toEqual([0, 0]);
    expect(along(straight, 9).p).toEqual([2, 0]);
    // A ring goes round again.
    const length = strokeLength(ring);
    expect(along(ring, length + 0.5).p[0]).toBeCloseTo(along(ring, 0.5).p[0], 9);
    expect(along(ring, length - 0.05).p[0]).toBeCloseTo(along(ring, -0.05).p[0], 9);
  });

  it('knows what lies inside a ring', () => {
    expect(inside(ring, [0.5, 0])).toBe(true);
    expect(inside(ring, [0, -0.9])).toBe(true);
    expect(inside(ring, [1.5, 0])).toBe(false);
    expect(inside({ ...ring, closed: false }, [0.5, 0])).toBe(false);
  });

  it('finds the roomiest place in a ring', () => {
    const best = roomiest(ring, (p) => nearest(ring, p).d)!;
    expect(far(best.p)).toBeLessThan(0.05);
    expect(best.room).toBeGreaterThan(0.95);
    // The caller's measure counts, bad places included.
    const aside = roomiest(ring, (p) => -Math.hypot(p[0] - 0.5, p[1]))!;
    expect(Math.hypot(aside.p[0] - 0.5, aside.p[1])).toBeLessThan(0.05);
    expect(aside.room).toBeLessThanOrEqual(0);
    expect(roomiest(straight, () => 1)).toBeNull();
  });
});
