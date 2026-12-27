import { describe, expect, it } from 'vitest';
import { nearest, type Flat } from '../../../src/shared/dig';
import { angleBetween, type Vec3 } from '../../../src/shared/vec3';
import { CITY_PLOTS, cityPlots, plotOf, ringsIn } from '../../../src/sim/build/plots';
import { removeRoad } from '../../../src/sim/build/roadTool';
import { plotRoute } from '../../../src/sim/build/routes';
import { addBuilding, gridFor, sectionState, toFlat } from '../../../src/sim/build/sections';
import { haulPoints } from '../../../src/sim/haul/roads';
import { tripGeometry } from '../../../src/sim/people/commute';
import { newId, type GameState } from '../../../src/sim/state';
import { worldOf } from '../../../src/sim/world/luna';
import { cellDir, cellOf, connectToNetwork, routeCells } from '../../../src/sim/world/roads';
import { ground, putDig, putRing, ringSpots, round } from '../../helpers/digs';
import { founded, HOME, takeSection } from '../../helpers/game';

const hubPlot = (s: GameState): number => worldOf(s).sections[HOME]!.hubPlotId;
/** Map units between a direction and a flat place of HOME. */
const from = (s: GameState, dir: Vec3, at: Flat): number =>
  angleBetween(dir, ground(s, [at])[0]!) * worldOf(s).radius;

/** A company with crew quarters on a city plot, joined to the hub by a road. */
function cityHome() {
  const s = founded();
  const ring = putRing(s);
  const plot = plotOf(s, CITY_PLOTS + ring.id)!;
  const net = sectionState(s, HOME)!.roadNet!;
  const road = connectToNetwork(gridFor(s, HOME), net, plot.dir, () => newId(s));
  const home = addBuilding(s, plot, 'crewQuarters', 'active');
  return { s, ring, plot, road, home };
}

describe('city plots', () => {
  it('a finished ring is a plot of its section; a ring in work is none', () => {
    const s = founded();
    expect(cityPlots(s)).toEqual([]);
    const ring = putRing(s);
    const plot = plotOf(s, CITY_PLOTS + ring.id)!;
    expect(plot).toMatchObject({ kind: 'city', sectionId: HOME, deposit: null });
    expect(from(s, plot.dir, ring.middle!)).toBeLessThan(0.001);
    expect(cityPlots(s)).toEqual([plot]);
    ring.minutes = 0;
    expect(plotOf(s, CITY_PLOTS + ring.id)).toBeUndefined();
    expect(cityPlots(s)).toEqual([]);
    // Its place is taken all the same.
    const [taken] = ringsIn(s, HOME);
    expect(taken).toMatchObject({ id: ring.id, middle: ring.middle });
    expect(taken!.reach).toBeCloseTo(1, 1);
    expect(ringsIn(s, HOME + 1)).toEqual([]);
  });

  it('a plain trench is no plot, and the plots of the world stay as they are', () => {
    const s = founded();
    const count = worldOf(s).plots.length;
    const [at] = ringSpots(s);
    const trench = putDig(s, round(at!).slice(0, 20));
    expect(plotOf(s, CITY_PLOTS + trench.id)).toBeUndefined();
    putRing(s);
    expect(worldOf(s).plots).toHaveLength(count);
    expect(plotOf(s, 3)).toBe(worldOf(s).plots[3]);
    expect(plotOf(s, count)).toBeUndefined();
    expect(plotOf(s, CITY_PLOTS + 999_999)).toBeUndefined();
  });

  it('a road runs to a city plot and across its trench', () => {
    const { s, ring, plot, road } = cityHome();
    expect(road).not.toBeNull();
    const route = plotRoute(s, HOME, hubPlot(s), plot.id)!;
    expect(angleBetween(route.points.at(-1)!, plot.dir)).toBeLessThan(1e-9);
    const g = gridFor(s, HOME);
    const crossing = Math.min(...route.points.map((p) => nearest(ring, toFlat(g, p)).d));
    expect(crossing).toBeLessThan(0.15);
  });

  it('a new road keeps off the middle of a ring', () => {
    const s = founded();
    const [at] = ringSpots(s);
    const way = (): number => {
      const g = gridFor(s, HOME);
      const [west, east] = ground(s, [
        [at![0] - 1.8, at![1]],
        [at![0] + 1.8, at![1]],
      ]);
      const cells = routeCells(g, cellOf(g, west!)!, (c) => c === cellOf(g, east!))!;
      return Math.min(...cells.map((c) => from(s, cellDir(g, c), at!)));
    };
    expect(way()).toBeLessThan(0.2);
    putRing(s);
    expect(way()).toBeGreaterThan(0.6);
  });

  it('a new road crosses a trench and does not follow it', () => {
    const s = founded();
    const [at] = ringSpots(s);
    const [x, y] = at!;
    // A trench on the straight way between two places, 1.2 units long.
    const trench = putDig(s, [
      [x - 0.6, y],
      [x + 0.6, y],
    ]);
    const g = gridFor(s, HOME);
    const [west, east] = ground(s, [
      [x - 1.8, y],
      [x + 1.8, y],
    ]);
    const cells = routeCells(g, cellOf(g, west!)!, (c) => c === cellOf(g, east!))!;
    const on = cells.filter((c) => nearest(trench, toFlat(g, cellDir(g, c))).d < 0.2);
    expect(on.length).toBeLessThan(3);
  });

  it('two games on one seed do not share a ring', () => {
    const [s, other] = [founded(), founded()];
    const before = gridFor(other, HOME);
    putRing(s);
    expect(gridFor(s, HOME).cost).not.toEqual(before.cost);
    expect(gridFor(other, HOME)).toBe(before);
    // The grid of the game with the ring is worked out once.
    expect(gridFor(s, HOME)).toBe(gridFor(s, HOME));
  });

  it('removing a road keeps a city building joined', () => {
    const { s, road } = cityHome();
    const g = gridFor(s, HOME);
    const at = cellDir(g, road!.cells[Math.floor(road!.cells.length / 2)]!);
    expect(removeRoad(s, { sectionId: HOME, at })).toEqual({ ok: false, error: 'ROAD_IN_USE' });
  });

  it('a bus drives from a city plot to the garage', () => {
    const { s, plot } = cityHome();
    const garage = s.buildings.find((b) => b.type === 'roverGarage')!;
    const stops = [{ s: 0, buildingId: garage.id, workerIds: [], dwell: 1 }];
    const { points, cum } = tripGeometry(s, { sectionId: HOME, originPlotId: plot.id, stops });
    expect(angleBetween(points[0]!, plot.dir)).toBeLessThan(1e-9);
    expect(angleBetween(points.at(-1)!, plotOf(s, garage.plotId)!.dir)).toBeLessThan(1e-9);
    expect(cum.at(-1)).toBeGreaterThan(1);
  });

  it.each([
    ['the smallest ring', 0.96, 3],
    ['a ring next to the hub', 1, 2],
    ['a wide ring', 1.9, 4.5],
  ])('a new haul road bends round %s and leaves its trench alone', (_, r, away) => {
    const s = founded();
    const next = takeSection(s);
    const [a, b] = [Math.min(HOME, next), Math.max(HOME, next)];
    const g = gridFor(s, HOME);
    const straight = haulPoints(s, a, b).points;
    const at = straight.find((p) => Math.abs(angleBetween(p, g.hub) * g.radius - away) < 0.2)!;
    const ring = putDig(s, round(toFlat(g, at), r), { middle: toFlat(g, at) });
    const road = haulPoints(s, a, b).points;
    const near = road.filter((p) => angleBetween(p, g.hub) * g.radius < 10);
    const gap = Math.min(...near.map((p) => nearest(ring, toFlat(g, p)).d));
    expect(gap).toBeGreaterThan(0.42);
    // It still runs from hub to hub without a jump.
    for (let i = 1; i < road.length; i++) {
      expect(angleBetween(road[i - 1]!, road[i]!) * g.radius).toBeLessThan(0.6);
    }
    // A ring in work keeps its place too; a ring that is younger than the road does not move it.
    ring.minutes = 0;
    expect(haulPoints(s, a, b).points).toEqual(road);
    expect(haulPoints(s, a, b, ring.id - 1).points).toEqual(straight);
  });

  it('a haul road crosses a trench too wide to go round, and keeps off the plot in it', () => {
    const s = founded();
    const next = takeSection(s);
    const [a, b] = [Math.min(HOME, next), Math.max(HOME, next)];
    const g = gridFor(s, HOME);
    const straight = haulPoints(s, a, b).points;
    const at = straight.find((p) => Math.abs(angleBetween(p, g.hub) * g.radius - 5) < 0.2)!;
    putDig(s, round(toFlat(g, at), 3, 90), { middle: toFlat(g, at) });
    const gap = Math.min(...haulPoints(s, a, b).points.map((p) => angleBetween(p, at) * g.radius));
    expect(gap).toBeGreaterThan(1.38);
    expect(gap).toBeLessThan(1.6);
  });
});
