import { describe, expect, it } from 'vitest';
import type { HaulageView } from '../../src/sim/haul/view';
import { haulerText, nextHauler, ruleText } from '../../src/ui/components/Haulage';

type Hauler = HaulageView['haulers'][number];

const hauler = (over: Partial<Hauler> = {}): Hauler => ({
  id: 1,
  kind: 'rover',
  garageId: 9,
  routeId: null,
  at: 56,
  run: null,
  ...over,
});
const run = { to: 43, goodId: 'ilmenite', kg: 20_000, minutesLeft: 72 } as const;

describe('what a hauler does now', () => {
  it.each<[string, Hauler, string]>([
    ['has no route', hauler(), 'Stands at section 56 without a route.'],
    ['waits', hauler({ routeId: 4 }), 'Waits at section 56.'],
    [
      'carries a load',
      hauler({ routeId: 4, run }),
      'Carries 20.0 t of Ilmenite to section 43, 1 h 12 min left.',
    ],
    [
      'goes back',
      hauler({ routeId: 4, run: { ...run, goodId: null, kg: 0 } }),
      'Goes empty to section 43, 1 h 12 min left.',
    ],
  ])('%s', (_, h, text) => expect(haulerText(h)).toBe(text));
});

it('a route says in words how much it moves', () => {
  expect(ruleText({ kind: 'keep', kg: 40_000 })).toBe('Keeps 40.0 t there.');
  expect(ruleText({ kind: 'above', kg: 5_000 })).toBe('Sends all above 5.00 t.');
  expect(ruleText({ kind: 'above', kg: 0 })).toBe('Sends all of it.');
});

describe('one hauler more or less on a route', () => {
  const route = { id: 4, from: 56, to: 43 };

  it('more takes a free one, first one that stands at an end of the route', () => {
    const fleet = [
      hauler({ id: 1, routeId: 8 }),
      hauler({ id: 2, at: 50 }),
      hauler({ id: 3, kind: 'drone' }),
      hauler({ id: 4, at: 43 }),
    ];
    expect(nextHauler(fleet, route, 'rover', 'more')).toBe(4);
    expect(nextHauler(fleet.slice(0, 3), route, 'rover', 'more')).toBe(2);
    expect(nextHauler(fleet, route, 'drone', 'more')).toBe(3);
    expect(nextHauler(fleet.slice(0, 1), route, 'rover', 'more')).toBeUndefined();
  });

  it('less takes off one that stands still, before one on its way', () => {
    const fleet = [
      hauler({ id: 1, routeId: 4, run }),
      hauler({ id: 2, routeId: 4 }),
      hauler({ id: 3, routeId: 8 }),
    ];
    expect(nextHauler(fleet, route, 'rover', 'less')).toBe(2);
    expect(nextHauler(fleet.slice(0, 1), route, 'rover', 'less')).toBe(1);
    expect(nextHauler(fleet, route, 'drone', 'less')).toBeUndefined();
  });
});
