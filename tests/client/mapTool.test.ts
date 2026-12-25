import { beforeEach, describe, expect, it } from 'vitest';
import {
  beltTool,
  clickMap,
  mapTool,
  roadTool,
  toolBack,
  toolClick,
  toolPreview,
  type MapTool,
} from '../../src/client/mapTool';
import type { SimClient } from '../../src/client/simClient';
import { simClient, world } from '../../src/client/store';
import {
  angleBetween,
  localToDir,
  normalize,
  tangentBasis,
  type Vec3,
} from '../../src/shared/vec3';
import { planRoad, stretchAt } from '../../src/sim/build/roadTool';
import { gridFor, hubDir, sectionState } from '../../src/sim/build/sections';
import { buildWorldView } from '../../src/sim/views';
import { worldOf } from '../../src/sim/world/luna';
import { cellDir, GRID_SIZE } from '../../src/sim/world/roads';
import { sectionAt } from '../../src/sim/world/sections';
import { founded, HOME, place } from '../helpers/game';

const s = founded();
const mine = place(s, 'mine');
const w = buildWorldView(s, 1);
const hub = hubDir(s, HOME);
const { radius, sections } = worldOf(s);
/** The ground some units east and north of the hub. */
const at = (east: number, north: number): Vec3 =>
  localToDir(hub, tangentBasis(hub), east, north, radius);
const apart = (a: Vec3, b: Vec3) => angleBetween(a, b) * radius;

// The first road runs from the crew quarters to the hub.
const line = sectionState(s, HOME)!.roadNet!.polylines[0]!.cells;
const cell = line[4]!;
const onRoad = cellDir(gridFor(s, HOME), cell);
const beside = cellDir(gridFor(s, HOME), cell + 10);
const bare = at(-5, -2);
const barer = at(-6, -3);

describe('a click with a tool in hand', () => {
  it('sets the start of a road, then its end; a further click moves the end', () => {
    const one = toolClick(roadTool(HOME), bare);
    expect(one).toMatchObject({ from: bare, to: null });
    const two = toolClick(one, beside);
    expect(two).toMatchObject({ from: bare, to: beside, plan: null });
    const planned = { ...two, plan: { points: [], cells: 3, cents: 5 } };
    expect(toolClick(planned, barer)).toMatchObject({ from: bare, to: barer, plan: null });
  });

  it('adds a point to a belt; a fifth is ignored and the tool says so', () => {
    const points = [bare, barer, beside, onRoad];
    const full = points.reduce(toolClick, beltTool(7, HOME, false));
    expect(full).toMatchObject({ waypoints: points, error: null });
    expect(toolClick(full, at(3, 3))).toEqual({ ...full, error: 'TOO_MANY_POINTS' });
  });

  it('a right-click steps back, then leaves', () => {
    const one = { ...roadTool(HOME), from: onRoad, stretch: [onRoad, bare] };
    const two: MapTool = { ...toolClick(one, beside), error: 'NO_ROAD_ACCESS' };
    // The road under the start can be taken away again.
    expect(toolBack(two)).toEqual(one);
    expect(toolBack(one)).toEqual(roadTool(HOME));
    expect(toolBack(roadTool(HOME))).toBeNull();
    const belt = toolClick(toolClick(beltTool(7, HOME, false), bare), barer);
    expect(toolBack(belt)).toMatchObject({ waypoints: [bare] });
    expect(toolBack(beltTool(7, HOME, false))).toBeNull();
  });
});

describe('a click on the map', () => {
  beforeEach(() => {
    world.value = w;
    simClient.value = {
      planRoad: (id: number, from: Vec3, to: Vec3) => Promise.resolve(planRoad(s, id, from, to)),
      stretchAt: (id: number, dir: Vec3) => Promise.resolve(stretchAt(s, id, dir)?.points ?? null),
    } as unknown as SimClient;
    mapTool.value = roadTool(HOME);
  });

  it('on a road with no start selects the stretch to remove', async () => {
    await clickMap(onRoad);
    expect(mapTool.value).toMatchObject({ from: onRoad, to: null, error: null });
    expect(mapTool.value).toHaveProperty('stretch', stretchAt(s, HOME, onRoad)!.points);
  });

  it('twice asks what the road between would be', async () => {
    await clickMap(onRoad);
    await clickMap(beside);
    expect(mapTool.value).toMatchObject({ plan: planRoad(s, HOME, onRoad, beside), error: null });
  });

  it('says why no road can go there', async () => {
    await clickMap(bare);
    expect(mapTool.value).toHaveProperty('stretch', null);
    await clickMap(barer);
    expect(mapTool.value).toMatchObject({ plan: null, error: 'ROAD_NOT_JOINED' });
    await clickMap(onRoad);
    expect(mapTool.value).toMatchObject({ plan: planRoad(s, HOME, bare, onRoad), error: null });
  });

  it('takes no point that lies out of reach', async () => {
    // Land of the section, but further than its roads go.
    const bearings = Array.from({ length: 64 }, (_, i) => (i * Math.PI) / 32);
    const far = bearings
      .map((a) => at(15 * Math.sin(a), 15 * Math.cos(a)))
      .find((p) => sectionAt(sections, p) === HOME)!;
    await clickMap(far);
    expect(mapTool.value).toEqual({ ...roadTool(HOME), error: 'OUTSIDE_SECTION' });
    await clickMap(bare);
    expect(mapTool.value).toMatchObject({ from: bare, error: null });
    mapTool.value = beltTool(7, HOME, false);
    await clickMap(far);
    expect(mapTool.value).toMatchObject({ waypoints: [far], error: null });
    const stranger = sections[HOME]!.neighbors[0]!;
    await clickMap(sections[stranger]!.center);
    expect(mapTool.value).toMatchObject({ waypoints: [far], error: 'OUTSIDE_SECTION' });
  });

  it('an answer that comes late changes nothing', async () => {
    const asked = clickMap(onRoad);
    mapTool.value = null;
    await asked;
    expect(mapTool.value).toBeNull();
    await clickMap(onRoad);
    expect(mapTool.value).toBeNull();
  });
});

describe('what a tool shows on the ground', () => {
  const road = (over: Partial<ReturnType<typeof roadTool>>) =>
    toolPreview({ ...roadTool(HOME), ...over }, w);

  it('the road to build, or the stretch to remove', () => {
    const plan = { points: [onRoad, beside], cells: 10, cents: 75_000 };
    expect(road({ from: onRoad, to: beside, plan })).toMatchObject({
      lines: [plan.points],
      marks: [onRoad, beside],
      refused: false,
    });
    const stretch = [onRoad, bare];
    expect(road({ from: onRoad, stretch })).toMatchObject({ lines: [stretch], marks: [onRoad] });
    expect(road({ from: onRoad, stretch, error: 'ROAD_IN_USE' })).toMatchObject({
      lines: [stretch],
      refused: true,
    });
  });

  it('the straight way of a road that the game refuses, and nothing while it thinks', () => {
    const { lines, refused } = road({ from: bare, to: barer, error: 'ROAD_NOT_JOINED' });
    expect(refused).toBe(true);
    expect(lines).toHaveLength(1);
    expect(apart(lines[0]![0]!, bare)).toBeCloseTo(0, 6);
    expect(apart(lines[0]!.at(-1)!, barer)).toBeCloseTo(0, 6);
    expect(road({ from: onRoad, to: beside, stretch: [onRoad, bare] })).toMatchObject({
      lines: [],
      refused: false,
    });
  });

  it('how far roads reach, inside the section only', () => {
    const whole = road({}).limit;
    expect(whole).toHaveLength(1);
    expect(apart(whole[0]![0]!, whole[0]!.at(-1)!)).toBeLessThan(1e-6);
    // In some sections the circle runs over the border and comes back.
    const broken = sections.filter(({ id }) => {
      const { limit } = toolPreview(roadTool(id), w);
      for (const part of limit) {
        expect(part.length).toBeGreaterThan(1);
        expect(part.every((p) => sectionAt(sections, p) === id)).toBe(true);
        expect(part.every((p) => Math.abs(apart(p, hubDir(s, id)) - 14) < 1e-6)).toBe(true);
        expect(part.slice(1).every((p, i) => apart(p, part[i]!) < 1)).toBe(true);
      }
      return limit.length > 1;
    });
    expect(broken.length).toBeGreaterThan(0);
  });

  it('a belt from its building past the points to its end', () => {
    const belt = w.belts.find((b) => b.buildingId === mine.id)!;
    const show = (waypoints: Vec3[]) =>
      toolPreview({ ...beltTool(belt.id, HOME, false), waypoints }, w);
    expect(show([]).lines).toHaveLength(1);
    const { lines, marks, limit } = show([bare, barer]);
    expect(marks).toEqual([bare, barer]);
    expect(limit).toEqual([]);
    const path = lines.flat();
    expect(path[0]).toEqual(belt.points[0]);
    expect(apart(path.at(-1)!, belt.points.at(-1)!)).toBeCloseTo(0, 6);
    for (const p of marks) expect(Math.min(...path.map((q) => apart(p, q)))).toBeCloseTo(0, 6);
    // A belt that is gone shows nothing.
    expect(toolPreview(beltTool(-1, HOME, false), w)).toMatchObject({ lines: [], marks: [] });
  });
});

it('the test points lie where the tests say', () => {
  const { roadCells } = sectionState(s, HOME)!.roadNet!;
  expect(roadCells).toContain(cell);
  for (const p of [beside, bare, barer]) {
    const near = roadCells.map((c) => apart(cellDir(gridFor(s, HOME), c), p));
    expect(Math.min(...near)).toBeGreaterThan(1);
  }
  expect(cell % GRID_SIZE).toBeGreaterThan(0);
  expect(normalize(bare)[0]).toBeCloseTo(bare[0], 9);
});
