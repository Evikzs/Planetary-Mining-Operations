import { describe, expect, it } from 'vitest';
import { commuteProductivity } from '../../../src/data/balance';
import type { BuildingTypeId } from '../../../src/data/buildings';
import { alertText } from '../../../src/data/copy';
import { NODE_IDS, NODES, type NodeId, type ResearchId } from '../../../src/data/research';
import { sectionState } from '../../../src/sim/build/sections';
import { companyOf, PLAYER } from '../../../src/sim/companies';
import type { Command, CommandResult } from '../../../src/sim/commands';
import { applyCommand } from '../../../src/sim/engine';
import type { SimEvent } from '../../../src/sim/events';
import { openBooks } from '../../../src/sim/finance/books';
import { hashState } from '../../../src/sim/hash';
import { checkInvariants } from '../../../src/sim/invariants';
import { modifiersOf } from '../../../src/sim/research/modifiers';
import {
  addPoints,
  nodeStatus,
  researchCost,
  rpPerHour,
  settleQueue,
} from '../../../src/sim/research/research';
import type { GameState } from '../../../src/sim/state';
import { unlockFromState } from '../../../src/sim/story/codex';
import { buildUiSnapshot } from '../../../src/sim/views';
import { worldOf } from '../../../src/sim/world/luna';
import { founded, HOME, place, research, run, staff } from '../../helpers/game';

const lab = (s: GameState) => companyOf(s, PLAYER)!.research;
const pick = (s: GameState, nodeId: ResearchId) => applyCommand(s, { t: 'research', nodeId });
const queue = (s: GameState, nodeId: ResearchId) => applyCommand(s, { t: 'queueResearch', nodeId });
const drop = (s: GameState, nodeId: ResearchId) =>
  applyCommand(s, { t: 'unqueueResearch', nodeId });
const ok: CommandResult = { ok: true };
const no = (error: Extract<CommandResult, { ok: false }>['error']): CommandResult => ({
  ok: false,
  error,
});

/** Points for the player; returns the events they raise. */
function points(s: GameState, plain: number, patent = 0): SimEvent[] {
  const events: SimEvent[] = [];
  addPoints(s, PLAYER, plain, patent, events);
  return events;
}

/** A powered, fully staffed lab. */
function withLab(type: BuildingTypeId = 'researchLab', level = 1): GameState {
  const s = founded();
  for (let i = 0; i < 3; i++) staff(s, place(s, 'solarArray'));
  staff(s, place(s, type, { level }));
  return s;
}

/**
 * A day of points with morale held at 50, where people work at their nominal rate, over what the
 * crew's ride to the lab costs them.
 */
function day(s: GameState, mode: 'fine' | 'coarse', offlineEfficiency = 1): number {
  const b = s.buildings.find((x) => x.type === 'researchLab' || x.type === 'patentLab')!;
  for (let h = 0; h < 24; h++) {
    s.people.morale.fill(50);
    run(s, mode === 'fine' ? 60 : 1, mode, offlineEfficiency);
  }
  const rider = s.people.job.indexOf(b.id);
  const ride = commuteProductivity(s.people.commuteMin[rider]!);
  expect(ride).toBeGreaterThan(0.9);
  return (lab(s).points + lab(s).patentPoints) / ride;
}

describe('labs', () => {
  it('a full level-1 research lab makes 72 points a day', () => {
    for (const mode of ['fine', 'coarse'] as const) {
      expect(Math.abs(day(withLab(), mode) - 72), mode).toBeLessThanOrEqual(2);
    }
  });

  it('a patent lab makes 96, a level-2 lab 35% more, and grants add to both', () => {
    const s = withLab('patentLab');
    expect(Math.abs(day(s, 'coarse') - 96)).toBeLessThanOrEqual(2);
    expect(lab(s).points).toBe(0);
    expect(Math.abs(day(withLab('researchLab', 2), 'coarse') - 72 * 1.35)).toBeLessThanOrEqual(3);
    const g = withLab();
    const before = rpPerHour(g, PLAYER).plain;
    research(g, ['F6']);
    expect(rpPerHour(g, PLAYER).plain).toBeCloseTo(before * 1.1, 9);
  });

  it('no points while it is built, upgraded, on strike or without power', () => {
    const s = withLab();
    const b = s.buildings.find((x) => x.type === 'researchLab')!;
    const full = rpPerHour(s, PLAYER).plain;
    expect(full).toBeGreaterThan(0);
    sectionState(s, HOME)!.power.factor = 0.5;
    expect(rpPerHour(s, PLAYER).plain).toBeCloseTo(full / 2, 9);
    sectionState(s, HOME)!.power.factor = 1;
    b.status = 'upgrading';
    expect(rpPerHour(s, PLAYER).plain).toBe(0);
    b.status = 'active';
    b.strike = true;
    expect(rpPerHour(s, PLAYER).plain).toBe(0);
  });

  it('labs run at half speed while the player is away', () => {
    expect(Math.abs(day(withLab(), 'coarse', 0.5) - 36)).toBeLessThanOrEqual(1);
  });
});

describe('the queue', () => {
  it('points fill the active node, then the queue, then wait', () => {
    const s = founded();
    expect(pick(s, 'X1')).toEqual(ok);
    expect(queue(s, 'X2')).toEqual(ok);
    const events = points(s, 700);
    expect(lab(s)).toMatchObject({ done: ['X1', 'X2'], active: null, queue: [], points: 100 });
    expect(events).toEqual([
      { t: 'nodeDone', companyId: PLAYER, nodeId: 'X1' },
      { t: 'nodeDone', companyId: PLAYER, nodeId: 'X2' },
      { t: 'labsIdle', companyId: PLAYER },
    ]);
    // Said once, not every hour.
    expect(points(s, 3)).toEqual([]);
    expect(lab(s).points).toBe(103);
  });

  it('kept points go to the next node at once', () => {
    const s = founded();
    points(s, 500);
    expect(pick(s, 'E1')).toEqual(ok);
    expect(lab(s)).toMatchObject({ done: ['E1'], active: null, points: 200 });
    expect(queue(s, 'E2')).toEqual(ok);
    expect(lab(s)).toMatchObject({ active: 'E2', queue: [], points: 0, progress: { E2: 200 } });
    expect(s.pendingEvents.filter((e) => e.t === 'nodeDone')).toHaveLength(1);
  });

  it('patent-lab points count double toward a patentable node and once elsewhere', () => {
    const s = founded();
    research(s, ['X1']);
    pick(s, 'X4');
    points(s, 0, 300);
    expect(lab(s).progress.X4).toBe(600);
    // The patent lab's points go first: 50 of them finish it and the plain ones wait.
    points(s, 40, 60);
    expect(lab(s)).toMatchObject({ done: ['X1', 'X4'], points: 40, patentPoints: 10 });
    pick(s, 'X2');
    expect(lab(s).progress.X2).toBe(50);
    points(s, 260, 20);
    // Elsewhere the plain points go first.
    expect(lab(s)).toMatchObject({ done: ['X1', 'X4', 'X2'], points: 10, patentPoints: 20 });
  });

  it('a node opens when its needs are done or licensed', () => {
    const s = founded();
    expect(nodeStatus(s, PLAYER, 'X4')).toBe('locked');
    expect(pick(s, 'X4')).toEqual(no('NEEDS_RESEARCH'));
    research(s, ['X1']);
    expect(nodeStatus(s, PLAYER, 'X4')).toBe('available');
    expect(pick(s, 'X4')).toEqual(ok);
    expect(nodeStatus(s, PLAYER, 'X4')).toBe('active');
    expect(pick(s, 'X1')).toEqual(no('ALREADY_DONE'));
    expect(pick(s, 'X6')).toEqual(no('NEEDS_RESEARCH'));
    s.licences = [
      { nodeId: 'X4', companyId: PLAYER, upfrontCents: 1, royaltyCents: 1, boughtTick: 0 },
    ];
    expect(nodeStatus(s, PLAYER, 'X4')).toBe('licensed');
    expect(pick(s, 'X4')).toEqual(no('ALREADY_DONE'));
    expect(pick(s, 'X6')).toEqual(ok);
    expect(pick(s, 'Q9' as NodeId)).toEqual(no('UNKNOWN_ID'));
    expect(pick(s, 'toString' as NodeId)).toEqual(no('UNKNOWN_ID'));
  });

  it('the queue takes nodes whose needs stand ahead of them, five at most', () => {
    const s = founded();
    expect(queue(s, 'X4')).toEqual(no('NEEDS_RESEARCH'));
    for (const id of ['X1', 'X4', 'X6', 'X8', 'P1', 'P3'] as const) {
      expect(queue(s, id), id).toEqual(ok);
    }
    expect(lab(s)).toMatchObject({ active: 'X1', queue: ['X4', 'X6', 'X8', 'P1', 'P3'] });
    expect(queue(s, 'P2')).toEqual(no('QUEUE_FULL'));
    // Already waiting: nothing changes.
    expect(queue(s, 'X6')).toEqual(ok);
    expect(lab(s).queue).toHaveLength(5);
    // Its needs are only ahead of it: it cannot start now.
    expect(pick(s, 'X8')).toEqual(no('NEEDS_RESEARCH'));
  });

  it('research now puts the old node at the front of the queue with its points', () => {
    const s = founded();
    pick(s, 'X1');
    queue(s, 'X2');
    queue(s, 'P1');
    points(s, 120);
    expect(pick(s, 'P1')).toEqual(ok);
    expect(lab(s)).toMatchObject({ active: 'P1', queue: ['X1', 'X2'], progress: { X1: 120 } });
    for (const id of ['L1', 'L2', 'S1'] as const) queue(s, id);
    expect(pick(s, 'S2')).toEqual(no('QUEUE_FULL'));
    // Picking one of the five makes its own room.
    expect(pick(s, 'S1')).toEqual(ok);
    expect(lab(s)).toMatchObject({ active: 'S1', queue: ['P1', 'X1', 'X2', 'L1', 'L2'] });
  });

  it('a node taken off the list keeps its points, and what stood on it leaves too', () => {
    const s = founded();
    for (const id of ['X1', 'X4', 'X6', 'P1'] as const) queue(s, id);
    points(s, 90);
    expect(drop(s, 'X1')).toEqual(ok);
    expect(lab(s)).toMatchObject({ active: 'P1', queue: [], progress: { X1: 90 } });
    expect(drop(s, 'X1')).toEqual(no('UNKNOWN_ID'));
    expect(pick(s, 'X1')).toEqual(ok);
    points(s, 210);
    expect(lab(s).done).toEqual(['X1']);
  });

  it('a node whose needs are gone leaves the queue', () => {
    const s = founded();
    research(s, ['X1']);
    s.licences = [
      { nodeId: 'X4', companyId: PLAYER, upfrontCents: 1, royaltyCents: 1, boughtTick: 0 },
    ];
    pick(s, 'X6');
    queue(s, 'X8');
    queue(s, 'P1');
    points(s, 200);
    s.licences = [];
    settleQueue(s, PLAYER);
    expect(lab(s)).toMatchObject({ active: 'P1', queue: [], progress: { X6: 200 } });
  });

  it('a finished branch opens its repeatable: 6,000 points, then 8,400', () => {
    const s = founded();
    const branch = NODE_IDS.filter((id) => NODES[id].branch === 'finance');
    research(s, branch.slice(1));
    expect(pick(s, 'F+')).toEqual(no('NEEDS_RESEARCH'));
    research(s, ['F1']);
    const before = modifiersOf(s, PLAYER).research;
    expect([nodeStatus(s, PLAYER, 'F+'), researchCost(s, PLAYER, 'F+')]).toEqual([
      'available',
      6000,
    ]);
    expect(pick(s, 'F+')).toEqual(ok);
    // Never patentable: patent points count once.
    points(s, 0, 6000);
    expect(lab(s).repeats).toEqual({ 'F+': 1 });
    expect(modifiersOf(s, PLAYER).research).toBeCloseTo(before * 1.02, 9);
    expect(researchCost(s, PLAYER, 'F+')).toBe(8400);
    expect(pick(s, 'F+')).toEqual(ok);
    points(s, 8400);
    expect(lab(s).repeats).toEqual({ 'F+': 2 });
    expect(s.patents).toEqual([]);
  });

  it('two runs of the same commands give the same hash', () => {
    const play = () => {
      const s = withLab();
      pick(s, 'X1');
      queue(s, 'X4');
      run(s, 36, 'coarse');
      expect(checkInvariants(s)).toEqual([]);
      return hashState(s);
    };
    expect(play()).toBe(play());
  });
});

describe('what research opens', () => {
  it('F1 opens the patent lab, S5 the arcology', () => {
    const s = founded();
    const free = worldOf(s).plots.find(
      (p) =>
        p.sectionId === HOME && p.kind === 'build' && !s.buildings.some((b) => b.plotId === p.id),
    )!;
    const build = (type: BuildingTypeId): Command => ({ t: 'build', plotId: free.id, type });
    Object.assign(sectionState(s, HOME)!.depot, {
      electronics: 4_000,
      prefabStructures: 400_000,
      glass: 90_000,
      steel: 90_000,
    });
    openBooks(s, PLAYER);
    expect(applyCommand(s, build('arcology'))).toEqual(no('NEEDS_RESEARCH'));
    expect(applyCommand(s, build('patentLab'))).toEqual(no('NEEDS_RESEARCH'));
    // The Codex keeps quiet about what nobody can build yet.
    unlockFromState(s);
    expect(s.story.codex).toContain('building.clinic');
    expect(s.story.codex).not.toContain('building.patentLab');
    research(s, ['F1']);
    unlockFromState(s);
    expect(s.story.codex).toContain('building.patentLab');
    expect(applyCommand(s, build('patentLab'))).toEqual(ok);
  });
});

describe('what the player hears and sees', () => {
  it('a finished node and idle labs raise alerts; a rival raises none', () => {
    const s = founded();
    pick(s, 'X1');
    s.pendingEvents = points(s, 310);
    s.pendingEvents.push({ t: 'nodeDone', companyId: 3, nodeId: 'P1' });
    run(s, 1);
    const names = { building: () => null, belt: () => null };
    expect(s.alerts.map((a) => alertText(a, names))).toEqual([
      'Your labs have nothing to work on. Pick a node to research.',
      'Research done: Hardened drill bits.',
    ]);
  });

  it('the snapshot carries every node, the rate and the hours left', () => {
    const s = withLab();
    pick(s, 'X1');
    queue(s, 'X4');
    points(s, 100);
    s.people.morale.fill(50);
    const view = buildUiSnapshot(s).research!;
    expect(view.nodes).toHaveLength(56);
    expect(view.nodes[0]).toMatchObject({ id: 'X1', status: 'active', cost: 300, spent: 100 });
    expect(view.nodes.find((n) => n.id === 'X4')).toMatchObject({ status: 'queued', spent: 0 });
    expect(view.nodes.find((n) => n.id === 'X+')).toMatchObject({
      status: 'locked',
      cost: 6000,
      level: 0,
    });
    expect(view).toMatchObject({ active: 'X1', queue: ['X4'], points: 0, patentPoints: 0 });
    expect(view.rpPerHour).toEqual(rpPerHour(s, PLAYER));
    expect(view.rpPerHour.plain).toBeGreaterThan(2.7);
    expect(view.hoursLeft).toBeCloseTo(200 / view.rpPerHour.plain, 6);
    expect(buildUiSnapshot(founded()).research!.hoursLeft).toBeNull();
  });
});
