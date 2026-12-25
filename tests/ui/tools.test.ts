import { describe, expect, it } from 'vitest';
import { beltTool, roadTool, toolAction, type MapTool } from '../../src/client/mapTool';
import { ERROR_COPY } from '../../src/data/copy';
import type { Vec3 } from '../../src/shared/vec3';
import type { UiSnapshot, WorldView } from '../../src/sim/views';
import { beltEnds, beltGoods, beltText } from '../../src/ui/components/BeltTools';
import { toolText } from '../../src/ui/shell/ToolBar';

const [from, to]: Vec3[] = [
  [0, 0, 1],
  [0, 1, 0],
];
const plan = { points: [], cells: 14, cents: 105_000 };
const stretch = [from!, to!];

describe('the bar of a map tool', () => {
  it('says the next step of a road, and offers what can be done', () => {
    const steps: [MapTool, string, object | null][] = [
      [roadTool(56), 'Click where a road starts. To remove a road, click it.', null],
      [{ ...roadTool(56), from: from! }, 'Click where the road ends.', null],
      [
        { ...roadTool(56), from: from!, stretch },
        'Remove this stretch, or click where a new road ends.',
        { verb: 'Remove', cmd: { t: 'removeRoad', sectionId: 56, at: from } },
      ],
      [{ ...roadTool(56), from: from!, stretch, to: to! }, 'Click where the road ends.', null],
      [
        { ...roadTool(56), from: from!, stretch, to: to!, plan },
        '140 m of new road for LM 1,050.00. Click elsewhere to move its end.',
        { verb: 'Build', cmd: { t: 'buildRoad', sectionId: 56, from, to } },
      ],
    ];
    for (const [tool, text, action] of steps) {
      expect(toolText(tool)).toBe(text);
      expect(toolAction(tool)).toEqual(action);
    }
  });

  it('counts the points of a belt', () => {
    const belt = (n: number) => ({
      ...beltTool(7, 56, true),
      waypoints: Array<Vec3>(n).fill(from!),
    });
    expect(toolText(belt(0))).toBe(
      'Click up to 4 points for the belt to pass. With none, it runs straight.',
    );
    expect(toolAction(belt(0))).toEqual({
      verb: 'Re-route',
      cmd: { t: 'rerouteBelt', beltId: 7, waypoints: [] },
    });
    expect(toolText(belt(1))).toBe('The belt passes 1 point. Click the next one, or re-route it.');
    expect(toolText(belt(3))).toBe('The belt passes 3 points. Click the next one, or re-route it.');
    expect(toolText(belt(4))).toBe('The belt passes 4 points. It can take no more.');
    expect(toolAction(belt(1))).toEqual({
      verb: 'Re-route',
      cmd: { t: 'rerouteBelt', beltId: 7, waypoints: [from] },
    });
  });

  it('has nothing to do to a straight belt before the first point', () => {
    expect(toolText(beltTool(7, 56, false))).toBe('Click up to 4 points for the belt to pass.');
    expect(toolAction(beltTool(7, 56, false))).toBeNull();
  });

  it('says why the game refuses, whatever the step', () => {
    expect(toolText({ ...roadTool(56), from: from!, stretch, error: 'ROAD_IN_USE' })).toBe(
      ERROR_COPY.ROAD_IN_USE,
    );
    expect(toolText({ ...beltTool(7, 56, true), error: 'OUTSIDE_SECTION' })).toBe(
      ERROR_COPY.OUTSIDE_SECTION,
    );
  });
});

describe('a belt from one building to another', () => {
  it('carries what the one makes and the other takes', () => {
    const farm = { outputTph: { potableWater: 0, oxygen: 1.2 }, recipeId: null };
    expect(beltGoods(farm, { recipeId: 'produce' })).toEqual(['potableWater']);
    expect(beltGoods({ outputTph: { ilmenite: 3 } }, { recipeId: 'steel' })).toEqual(['ilmenite']);
    expect(beltGoods({ outputTph: { ilmenite: 3 } }, { recipeId: null })).toEqual([]);
  });

  it('says what it carries and how it runs', () => {
    expect(beltText(null, 0)).toBe('Runs straight.');
    expect(beltText('Ilmenite', 1)).toBe('Carries Ilmenite. Passes 1 point.');
    // The other building has changed its recipe.
    expect(beltText('', 2)).toBe('Carries nothing now. Passes 2 points.');
  });

  it('names the building and its plot, and how far it is', () => {
    const w = {
      radius: 100,
      plots: [
        { id: 1, dir: from },
        { id: 2, dir: [0, Math.sin(0.1), Math.cos(0.1)] },
      ],
      buildings: [
        { id: 10, plotId: 1 },
        { id: 20, plotId: 2 },
      ],
    } as unknown as WorldView;
    const snap = {
      buildings: [
        { id: 10, type: 'mine', recipeId: null, outputTph: { ilmenite: 6 } },
        { id: 20, type: 'smelter', recipeId: 'steel', outputTph: { steel: 1 } },
        { id: 30, type: 'smelter', recipeId: 'steel', outputTph: { steel: 1 } },
      ],
    } as unknown as UiSnapshot;
    const ends = beltEnds(10, [20, 30], snap, w, new Map([[2, 'Build plot 1']]));
    // The map no longer holds building 30, or not yet: the two arrive one after the other.
    expect(ends).toHaveLength(1);
    expect(ends[0]).toMatchObject({ id: 20, name: 'Smelter, Build plot 1', goods: 'Ilmenite' });
    expect(ends[0]!.length).toBeCloseTo(10, 6);
  });
});
