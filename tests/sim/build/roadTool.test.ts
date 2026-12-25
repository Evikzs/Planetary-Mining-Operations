import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  add,
  angleBetween,
  localToDir,
  normalize,
  scale,
  sub,
  type Vec3,
} from '../../../src/shared/vec3';
import { fromSaveFile, toSaveFile } from '../../../src/save/saveFile';
import { planRoad, stretchAt } from '../../../src/sim/build/roadTool';
import { plotRoute } from '../../../src/sim/build/routes';
import { plotOccupied } from '../../../src/sim/build/construction';
import { gridFor, hubDir, ownSection, sectionState } from '../../../src/sim/build/sections';
import type { CommandError } from '../../../src/sim/commands';
import { PLAYER, playerCompany } from '../../../src/sim/companies';
import { applyCommand, createGame } from '../../../src/sim/engine';
import { hashState } from '../../../src/sim/hash';
import { checkInvariants } from '../../../src/sim/invariants';
import type { GameState } from '../../../src/sim/state';
import { worldSignature } from '../../../src/sim/views';
import { worldOf } from '../../../src/sim/world/luna';
import { cellDir, cellOf, GRID_SIZE, joinedCells } from '../../../src/sim/world/roads';
import { sectionAt } from '../../../src/sim/world/sections';
import { addTestCompany } from '../../helpers/companies';
import { founded, freeNeighbour, HOME, run } from '../../helpers/game';
import { cash, setCash } from '../../helpers/rivals';

const netOf = (s: GameState) => sectionState(s, HOME)!.roadNet!;
const col = (cell: number) => cell % GRID_SIZE;
const row = (cell: number) => Math.floor(cell / GRID_SIZE);
/** The ground at a grid cell of HOME. */
const dirOf = (s: GameState, cell: number): Vec3 => cellDir(gridFor(s, HOME), cell);
/** The ground some cells east and north of a cell. */
const beside = (s: GameState, cell: number, east: number, north = 0): Vec3 =>
  dirOf(s, cell + east + north * GRID_SIZE);
const build = (s: GameState, from: Vec3, to: Vec3, actor = PLAYER) =>
  applyCommand(s, { t: 'buildRoad', sectionId: HOME, from, to }, actor);
const remove = (s: GameState, at: Vec3, actor = PLAYER) =>
  applyCommand(s, { t: 'removeRoad', sectionId: HOME, at }, actor);
const refused = (error: CommandError) => ({ ok: false, error });
const ok = { ok: true };

/** The home section's buildings and the four roads that founding laid: to the quarters, the garage, two arrays. */
function home() {
  const s = founded();
  const at = (type: string, n = 0) =>
    s.buildings.filter((b) => b.sectionId === HOME && b.type === type)[n]!;
  const [toQuarters, toGarage, toArray, toSecond] = netOf(s).polylines.map((l) => l.cells);
  return {
    s,
    quarters: at('crewQuarters'),
    array: at('solarArray'),
    second: at('solarArray', 1),
    toQuarters: toQuarters!,
    toGarage: toGarage!,
    toArray: toArray!,
    toSecond: toSecond!,
  };
}
const dirOfPlot = (s: GameState, plotId: number) => worldOf(s).plots[plotId]!.dir;

describe('building roads', () => {
  it('a road costs LM 75 a new cell and books as land', () => {
    const { s, quarters } = home();
    const from = dirOfPlot(s, quarters.plotId);
    const to = beside(s, cellOf(gridFor(s, HOME), from)!, 10);
    expect(planRoad(s, HOME, from, to)).toMatchObject({ cells: 10, cents: 75_000 });
    const before = { cash: cash(s, PLAYER), lines: netOf(s).polylines.length };
    const cells = netOf(s).roadCells.length;
    expect(build(s, from, to)).toEqual(ok);
    expect(cash(s, PLAYER)).toBe(before.cash - 75_000);
    expect(playerCompany(s)!.books.landCents).toBe(75_000);
    expect(sectionState(s, HOME)!.landCents).toBe(75_000);
    expect(netOf(s).polylines).toHaveLength(before.lines + 1);
    expect(netOf(s).roadCells).toHaveLength(cells + 10);
    expect(netOf(s).roadCells).toEqual([...netOf(s).roadCells].sort((a, b) => a - b));
    expect(checkInvariants(s)).toEqual([]);
    setCash(s, PLAYER, 74_999);
    expect(build(s, to, beside(s, cellOf(gridFor(s, HOME), to)!, 0, 10))).toEqual(
      refused('INSUFFICIENT_CASH'),
    );
  });

  it('the plan draws the road from end to end', () => {
    const { s, quarters } = home();
    const from = dirOfPlot(s, quarters.plotId);
    const start = cellOf(gridFor(s, HOME), from)!;
    const plan = planRoad(s, HOME, from, beside(s, start, 10));
    if (typeof plan === 'string') throw new Error(plan);
    expect(plan.points[0]).toEqual(dirOf(s, start));
    expect(plan.points.at(-1)).toEqual(beside(s, start, 10));
  });

  it('old cells are free: a road across another one is two new lines', () => {
    const { s, toGarage } = home();
    const cross = toGarage[9]!;
    const [from, to] = [beside(s, cross, -5), beside(s, cross, 5)];
    expect(planRoad(s, HOME, from, to)).toMatchObject({ cells: 10, cents: 75_000 });
    const lines = netOf(s).polylines.length;
    expect(build(s, from, to)).toEqual(ok);
    const added = netOf(s).polylines.slice(lines);
    expect(added.map((l) => l.cells.length)).toEqual([6, 6]);
    expect(added[0]!.cells.at(-1)).toBe(cross);
    expect(added[1]!.cells[0]).toBe(cross);
    // Nothing is left to build.
    expect(build(s, from, to)).toEqual(refused('ROAD_EXISTS'));
    expect(new Set(netOf(s).polylines.map((l) => l.id)).size).toBe(lines + 2);
  });

  it('a click close to a road starts on it', () => {
    const { s, toGarage } = home();
    const cell = toGarage[6]!;
    // Two cells off is half a unit: a rover's length.
    expect(planRoad(s, HOME, beside(s, cell, 2), beside(s, cell, 8))).toMatchObject({ cells: 8 });
    expect(planRoad(s, HOME, beside(s, cell, 8), beside(s, cell, 2))).toMatchObject({ cells: 8 });
  });

  it('a road that joins nothing is refused', () => {
    const { s, toGarage } = home();
    const far = toGarage[9]!;
    const before = hashState(s);
    expect(build(s, beside(s, far, -20), beside(s, far, -30))).toEqual(refused('ROAD_NOT_JOINED'));
    expect(hashState(s)).toBe(before);
  });

  it('a point outside the section, too far from the hub or broken is refused', () => {
    const { s } = home();
    const hub = hubDir(s, HOME);
    const grid = gridFor(s, HOME);
    const { sections } = worldOf(s);
    const next = hubDir(s, sections[HOME]!.neighbors[0]!);
    // Fifteen units from the hub: past the reach of roads, but no other section.
    const west = localToDir(hub, grid.basis, -15, 0, grid.radius);
    const corner = localToDir(hub, grid.basis, -11, -11, grid.radius);
    for (const dir of [west, corner]) expect(sectionAt(sections, dir)).toBe(HOME);
    for (const bad of [next, west, corner, [NaN, 0, 0], [Infinity, 0, 0], [0, 0, 0]] as Vec3[]) {
      expect(planRoad(s, HOME, hub, bad), String(bad)).toBe('OUTSIDE_SECTION');
      expect(planRoad(s, HOME, bad, hub), String(bad)).toBe('OUTSIDE_SECTION');
      expect(remove(s, bad), String(bad)).toEqual(refused('NO_ROAD_HERE'));
    }
  });

  it('a road stays in its section where the next one is close', () => {
    const { s } = home();
    const { sections, radius } = worldOf(s);
    // The first free section with a border nearer to its hub than roads reach.
    const { id, hub, over } = sections
      .filter((x) => x.id !== HOME)
      .map((x) => {
        const hub = hubDir(s, x.id);
        const to = hubDir(s, x.neighbors[0]!);
        const over = normalize(
          add(hub, scale(sub(to, hub), 13 / (angleBetween(hub, to) * radius))),
        );
        return { id: x.id, hub, over };
      })
      .find((x) => sectionAt(sections, x.over) !== x.id)!;
    expect(angleBetween(hub, over) * radius).toBeLessThan(14);
    ownSection(s, id, PLAYER);
    expect(planRoad(s, id, hub, over)).toBe('OUTSIDE_SECTION');
  });

  it('nor does a road start or end on ground that is too steep', () => {
    const { s } = home();
    const grid = gridFor(s, HOME);
    const steep = grid.passable.findIndex(
      (free, c) =>
        !free &&
        Math.hypot(col(c) - 56, row(c) - 56) < 45 &&
        sectionAt(worldOf(s).sections, cellDir(grid, c)) === HOME,
    );
    expect(planRoad(s, HOME, hubDir(s, HOME), cellDir(grid, steep))).toBe('NO_ROAD_ACCESS');
    expect(planRoad(s, HOME, cellDir(grid, steep), hubDir(s, HOME))).toBe('NO_ROAD_ACCESS');
    // The floor of a crater is flat, but its walls are not.
    const floor = grid.passable.findIndex((free, c) => free === 1 && !grid.hubComponent[c]);
    expect(planRoad(s, HOME, hubDir(s, HOME), cellDir(grid, floor))).toBe('NO_ROAD_ACCESS');
  });

  it('buses take a new short cut', () => {
    const { s, quarters, second } = home();
    run(s, 1);
    const p = s.people;
    const i = p.job.findIndex((job, k) => k < p.count && job === second.id);
    const before = {
      way: plotRoute(s, HOME, quarters.plotId, second.plotId)!.length,
      minutes: p.commuteMin[i]!,
    };
    expect(build(s, dirOfPlot(s, quarters.plotId), dirOfPlot(s, second.plotId))).toEqual(ok);
    const way = plotRoute(s, HOME, quarters.plotId, second.plotId)!.length;
    expect(way).toBeLessThan(0.7 * before.way);
    run(s, 1);
    expect(p.commuteMin[i]).toBeLessThan(0.75 * before.minutes);
  });
});

describe('removing roads', () => {
  /** A loop beside the road to the first array: it leaves the road at one cell and joins it lower down. */
  function loop() {
    const h = home();
    const { s, toArray } = h;
    const top = toArray.find((c) => row(c) === 51)!;
    const low = toArray.find((c) => row(c) === 47)!;
    const side = beside(s, top, 8);
    expect(build(s, dirOf(s, top), side)).toEqual(ok);
    expect(build(s, side, dirOf(s, low))).toEqual(ok);
    return { ...h, top, low };
  }

  it('removing a stretch between junctions leaves the rest', () => {
    const { s, toArray, toSecond, array, second, top, low } = loop();
    const net = netOf(s);
    const ids = new Set(net.polylines.map((l) => l.id));
    const line = net.polylines.find((l) => l.cells[0] === toArray[0])!;
    const middle = dirOf(
      s,
      toArray.find((c) => row(c) === 49)!,
    );
    expect(remove(s, middle)).toEqual(ok);
    const after = netOf(s);
    // The caches of routes know a net by its object.
    expect(after).not.toBe(net);
    expect(after.polylines).toHaveLength(net.polylines.length + 1);
    expect(after.polylines).not.toContain(line);
    const pieces = after.polylines.filter((l) => !ids.has(l.id));
    const [a, b] = [toArray.indexOf(low), toArray.indexOf(top)];
    expect(pieces.map((l) => l.cells)).toEqual([toArray.slice(0, a + 1), toArray.slice(b)]);
    // A line still starts at its building, not at the middle of a cell.
    expect(pieces.map((l) => l.points[0])).toEqual([dirOfPlot(s, array.plotId), dirOf(s, top)]);
    const gone = toArray.slice(a + 1, b);
    expect(gone).toHaveLength(3);
    expect(after.roadCells).toEqual(net.roadCells.filter((c) => !gone.includes(c)));
    // Both arrays still have a way, round the loop.
    for (const x of [array, second]) {
      expect(plotRoute(s, HOME, x.plotId, s.buildings[0]!.plotId)).not.toBeNull();
    }
    expect(after.polylines.some((l) => l.cells[0] === toSecond[0])).toBe(true);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('the preview shows the stretch that would go', () => {
    const { s, toArray, top, low } = loop();
    const at = beside(
      s,
      toArray.find((c) => row(c) === 49)!,
      1,
    );
    const { points } = stretchAt(s, HOME, at)!;
    const ends = [points[0]!, points.at(-1)!];
    expect(ends).toEqual([dirOf(s, low), dirOf(s, top)]);
    // A click must be close.
    expect(stretchAt(s, HOME, beside(s, toArray[0]!, -8))).toBeNull();
    expect(stretchAt(s, freeNeighbour(s, HOME), at)).toBeNull();
  });

  it('a dead end goes with its end', () => {
    const { s, toGarage } = home();
    const before = netOf(s).roadCells;
    const cell = toGarage[9]!;
    expect(build(s, dirOf(s, cell), beside(s, cell, 8))).toEqual(ok);
    expect(remove(s, beside(s, cell, 8))).toEqual(ok);
    expect(netOf(s).roadCells).toEqual(before);
    expect(netOf(s).polylines).toHaveLength(4);
    expect(remove(s, beside(s, cell, 8))).toEqual(refused('NO_ROAD_HERE'));
  });

  it('the road of a demolished building may go, and its plot gets a new one', () => {
    const { s, second, toSecond } = home();
    const middle = dirOf(s, toSecond[7]!);
    expect(remove(s, middle)).toEqual(refused('ROAD_IN_USE'));
    expect(applyCommand(s, { t: 'demolish', buildingId: second.id })).toEqual(ok);
    expect(remove(s, middle)).toEqual(ok);
    expect(netOf(s).roadCells).not.toContain(toSecond[0]);
    sectionState(s, HOME)!.depot.solarPanels = 10_000;
    const { plotId } = second;
    expect(applyCommand(s, { t: 'build', plotId, type: 'warehouse' })).toEqual(ok);
    expect(netOf(s).roadCells).toContain(toSecond[0]);
  });

  /** A warehouse on the free plot east of the quarters, beside or at the end of a new road. */
  function roadside(gap: number) {
    const h = home();
    const { s, quarters } = h;
    const start = dirOfPlot(s, quarters.plotId);
    const plot = worldOf(s)
      .plots.filter((p) => p.sectionId === HOME && p.kind === 'build' && !plotOccupied(s, p.id))
      .sort((x, y) => angleBetween(x.dir, start) - angleBetween(y.dir, start))[0]!;
    const cell = cellOf(gridFor(s, HOME), plot.dir)!;
    const before = netOf(s).roadCells;
    expect(build(s, start, beside(s, cell, -gap))).toEqual(ok);
    expect(applyCommand(s, { t: 'build', plotId: plot.id, type: 'warehouse' })).toEqual(ok);
    return { s, cell, before, start, warehouse: s.buildings.at(-1)! };
  }

  it('a plot on a road leaves nothing behind when both go', () => {
    const { s, cell, before, warehouse } = roadside(0);
    expect(netOf(s).polylines.at(-1)!.cells).toEqual([cell]);
    expect(applyCommand(s, { t: 'demolish', buildingId: warehouse.id })).toEqual(ok);
    expect(remove(s, beside(s, cell, -5))).toEqual(ok);
    expect(netOf(s).roadCells).toEqual(before);
    expect(netOf(s).polylines).toHaveLength(4);
  });

  it('a building right beside a road keeps its step to it', () => {
    const { s, cell } = roadside(1);
    expect(netOf(s).polylines.at(-1)!.cells).toEqual([cell, cell - 1]);
    expect(remove(s, dirOf(s, cell))).toEqual(refused('ROAD_IN_USE'));
  });

  it('a stretch a building needs stays, and nothing changes', () => {
    const { s, toArray, toGarage, toQuarters } = home();
    const before = hashState(s);
    for (const cell of [toArray[12]!, toArray[2]!, toGarage[9]!, toQuarters[1]!]) {
      expect(remove(s, dirOf(s, cell))).toEqual(refused('ROAD_IN_USE'));
    }
    expect(hashState(s)).toBe(before);
  });

  it("another company's roads are not mine", () => {
    const { s, toGarage } = home();
    addTestCompany(s, 1, freeNeighbour(s, HOME));
    const cell = dirOf(s, toGarage[9]!);
    const away = beside(s, toGarage[9]!, 8);
    expect(build(s, cell, away, 1)).toEqual(refused('NOT_OWNED'));
    expect(remove(s, cell, 1)).toEqual(refused('NOT_OWNED'));
    expect(planRoad(s, 9_999, cell, away)).toBe('UNKNOWN_ID');
    expect(applyCommand(s, { t: 'removeRoad', sectionId: 9_999, at: cell })).toEqual(
      refused('UNKNOWN_ID'),
    );
    const fresh = createGame(42, { rivals: false });
    expect(planRoad(fresh, HOME, cell, away)).toBe('NOT_FOUNDED');
    expect(remove(fresh, cell)).toEqual(refused('NOT_FOUNDED'));
  });
});

describe('edited roads', () => {
  it('a save after edits loads with the same roads and hash', () => {
    const { s, quarters, second, toArray } = home();
    // Buses are on their way to the day shift.
    run(s, 25);
    expect(s.trips.length).toBeGreaterThan(0);
    expect(build(s, dirOfPlot(s, quarters.plotId), dirOfPlot(s, second.plotId))).toEqual(ok);
    // The arrays now hang on the new road: the old one to the hub may go.
    expect(
      remove(
        s,
        dirOf(
          s,
          toArray.find((c) => row(c) === 50)!,
        ),
      ),
    ).toEqual(ok);
    const file = JSON.parse(JSON.stringify(toSaveFile(s, 0, false))) as ReturnType<
      typeof toSaveFile
    >;
    const loaded = fromSaveFile(file);
    if (!loaded.ok) throw new Error(loaded.error);
    expect(sectionState(loaded.state, HOME)!.roadNet).toEqual(netOf(s));
    expect(hashState(loaded.state)).toBe(hashState(s));
    run(s, 600);
    run(loaded.state, 600);
    expect(hashState(loaded.state)).toBe(hashState(s));
    expect(checkInvariants(s)).toEqual([]);
  });

  it('whatever goes up or comes down, every building keeps its way to the hub', () => {
    const cell = fc.tuple(fc.integer({ min: 40, max: 80 }), fc.integer({ min: 34, max: 74 }));
    const edit = fc.record({ build: fc.boolean(), from: cell, to: cell });
    fc.assert(
      fc.property(fc.array(edit, { minLength: 4, maxLength: 14 }), (edits) => {
        const { s } = home();
        const g = gridFor(s, HOME);
        for (const e of edits) {
          const [from, to] = [e.from, e.to].map(([i, j]) => cellDir(g, j * GRID_SIZE + i));
          const before = hashState(s);
          const laid = netOf(s).roadCells;
          const somewhere = laid[(e.from[0] * GRID_SIZE + e.from[1]) % laid.length]!;
          const { ok: done } = e.build ? build(s, from!, to!) : remove(s, cellDir(g, somewhere));
          if (!done) expect(hashState(s)).toBe(before);
          const { roadCells, polylines } = netOf(s);
          const plots = s.buildings
            .filter((b) => b.sectionId === HOME)
            .map((b) => cellOf(g, dirOfPlot(s, b.plotId))!);
          const drawn = new Set([...plots, ...polylines.flatMap((l) => l.cells)]);
          expect(roadCells).toEqual([...drawn].sort((a, b) => a - b));
          const joined = joinedCells(new Set(roadCells), cellOf(g, hubDir(s, HOME))!);
          for (const c of plots) expect(joined.has(c)).toBe(true);
        }
        expect(checkInvariants(s)).toEqual([]);
      }),
      { numRuns: 30 },
    );
  });

  it('the page draws each edit', () => {
    const { s, toGarage, toArray, array } = home();
    const cell = toGarage[9]!;
    const before = worldSignature(s);
    build(s, dirOf(s, cell), beside(s, cell, 8));
    const built = worldSignature(s);
    expect(built).not.toBe(before);
    remove(s, beside(s, cell, 8));
    expect(worldSignature(s)).not.toBe(built);
    // The lower end of a line goes: one line takes the place of another.
    applyCommand(s, { t: 'demolish', buildingId: array.id });
    const { polylines } = netOf(s);
    const demolished = worldSignature(s);
    expect(remove(s, dirOf(s, toArray[2]!))).toEqual(ok);
    expect(netOf(s).polylines).toHaveLength(polylines.length);
    expect(worldSignature(s)).not.toBe(demolished);
  });
});
