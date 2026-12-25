import { describe, expect, it } from 'vitest';
import { cruiseEase, cubicBezierEase, industrialEase } from '../../src/shared/ease';

describe('ease', () => {
  it('industrialEase pins', () => {
    expect(industrialEase(0.25)).toBeCloseTo(0.0759, 4);
    expect(industrialEase(0.5)).toBeCloseTo(0.6173, 4);
    expect(industrialEase(0.75)).toBeCloseTo(0.9484, 4);
  });

  it('runs from 0 to 1 without going back', () => {
    expect(industrialEase(0)).toBe(0);
    expect(industrialEase(1)).toBe(1);
    let prev = 0;
    for (let i = 1; i <= 100; i++) {
      const y = industrialEase(i / 100);
      expect(y).toBeGreaterThanOrEqual(prev);
      prev = y;
    }
  });

  it('cruiseEase gets up to speed, keeps it, and slows down as it began', () => {
    const at = (t: number) => cruiseEase(t, 0.1);
    expect([at(-1), at(0), at(1), at(2)]).toEqual([0, 0, 1, 1]);
    expect(at(0.5)).toBeCloseTo(0.5, 9);
    // One pace from the first tenth to the last, and no jump on the way to it.
    const pace = (at(0.6) - at(0.4)) / 0.2;
    for (const t of [0.1, 0.3, 0.5, 0.7, 0.88]) {
      expect((at(t + 0.02) - at(t)) / 0.02).toBeCloseTo(pace, 6);
    }
    expect(at(0.1001) - at(0.0999)).toBeLessThan(0.001);
    expect(at(0.03)).toBeCloseTo(1 - at(0.97), 9);
    expect(at(0.05)).toBeLessThan((pace * 0.05) / 1.9);
  });

  it('a linear curve is the identity', () => {
    const linear = cubicBezierEase(0.25, 0.25, 0.75, 0.75);
    for (const t of [0.1, 0.33, 0.9]) expect(linear(t)).toBeCloseTo(t, 9);
  });
});
