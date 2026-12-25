import { describe, expect, it } from 'vitest';
import {
  BRANCHES,
  isRepeat,
  NODE_IDS,
  NODES,
  REPEATS,
  RESEARCH_IDS,
  researchName,
  type Effect,
  type NodeId,
} from '../../src/data/research';
import { PLAYER, type CompanyId } from '../../src/sim/companies';
import { queueResearch, unqueueResearch } from '../../src/sim/research/research';
import { researchView, type NodeView } from '../../src/sim/research/view';
import {
  CHART_ROW,
  effectText,
  linksOf,
  queueable,
  stateText,
} from '../../src/ui/tabs/researchText';
import { founded, research } from '../helpers/game';

const effectsOf = (id: (typeof RESEARCH_IDS)[number]): Effect[] =>
  isRepeat(id) ? REPEATS[id].effects : NODES[id].effects;

describe('what a node does, in words', () => {
  it.each<[(typeof RESEARCH_IDS)[number], string]>([
    ['X1', 'Mine output +5%'],
    ['X4', 'All extraction +5%'],
    ['X9', 'Ice drill and He-3 harvester output +20%'],
    ['P1', 'Smelter power use −10%'],
    ['P2', 'All processing +5%'],
    ['P4', 'Chemical refinery and electrolysis plant output +10%'],
    ['P5', 'Recipe inputs −5%'],
    ['P9', 'Hydroponics farm, water plant and air plant output +20%'],
    ['L1', 'Belt capacity +15%'],
    ['L2', 'Bus and hauler speed +10%'],
    ['L3', 'Hauler loads +25%'],
    ['L4', 'Depot storage +20%'],
    ['L5', 'Opens hauler drones'],
    ['L8', 'Hauler loads +30%, bus and hauler speed +15%'],
    ['S1', 'Morale +3'],
    ['S2', 'People each care building serves +20%'],
    ['S3', 'Training cost and time −25%'],
    ['S4', 'Air, water and food use −10%'],
    ['S5', 'Opens the arcology'],
    ['F1', 'Opens the patent lab'],
    ['F2', 'Credit line +20%'],
    ['F3', 'Loan rate −0.25 points a month'],
    ['F4', 'Contract rewards +5%'],
    ['F6', 'Research points +10%'],
    ['E1', 'Auction fee −50%'],
    ['E2', 'Your bids count 3% higher'],
    ['E4', 'Building cost and time −20%'],
    ['L+', 'Belt capacity +2%, hauler loads +2%'],
  ])('%s: %s', (id, text) => {
    expect(effectText(effectsOf(id))).toBe(text);
  });

  it('stays short, and no two entries share a name', () => {
    for (const id of RESEARCH_IDS) {
      expect(effectText(effectsOf(id)).length, id).toBeLessThanOrEqual(60);
      expect(researchName(id).length, id).toBeLessThanOrEqual(60);
    }
    expect(new Set(RESEARCH_IDS.map(researchName)).size).toBe(RESEARCH_IDS.length);
  });
});

describe('the state of a node, in words', () => {
  const nameOf = (id: CompanyId) => (id === PLAYER ? 'You' : 'Kestrel');
  const node = (over: Partial<NodeView>): NodeView => ({
    id: 'X4',
    status: 'available',
    cost: 700,
    spent: 0,
    ...over,
  });
  // 2093-03-01, two years of 360 days after the start.
  const patent = (holder: CompanyId | null) => ({ holder, expiresTick: 720 * 1440 });

  it.each<[string, Partial<NodeView>]>([
    ['Ready', {}],
    ['Locked', { status: 'locked' }],
    ['In work', { status: 'active' }],
    ['Queued', { status: 'queued' }],
    ['Done', { status: 'done' }],
    ['Done', { status: 'done', patent: patent(2) }],
    ['Done, your patent until 2093-02-19', { status: 'done', patent: patent(PLAYER) }],
    ['Patented by Kestrel until 2093-02-19', { status: 'patented', patent: patent(2) }],
    ['Its patent is at auction', { status: 'patented', patent: patent(null) }],
    ['Licensed from Kestrel', { status: 'licensed', patent: patent(2) }],
    ['Licensed', { status: 'licensed', patent: patent(null) }],
    ['Ready for level 1', { id: 'X+', level: 0 }],
    ['Level 3 in work', { id: 'X+', status: 'active', level: 2 }],
    ['Level 2 queued', { id: 'X+', status: 'queued', level: 1 }],
    ['Locked', { id: 'X+', status: 'locked', level: 0 }],
  ])('%s', (text, over) => {
    expect(stateText(node(over), nameOf)).toBe(text);
  });
});

describe('what the queue offers', () => {
  it('is what the rules take: nodes whose needs are done or stand ahead', () => {
    const s = founded();
    research(s, ['X1', 'P2']);
    queueResearch(s, 'X4', PLAYER);
    queueResearch(s, 'X6', PLAYER);
    research(s, ['E1', 'E2', 'E3', 'E4', 'E5']);
    const offered = queueable(researchView(s, PLAYER));
    expect(offered.has('X8')).toBe(true);
    expect(offered.has('E+')).toBe(true);
    for (const { id, status } of researchView(s, PLAYER).nodes) {
      const listed = status === 'active' || status === 'queued';
      const taken = !listed && queueResearch(s, id, PLAYER).ok;
      if (taken) unqueueResearch(s, id, PLAYER);
      expect(offered.has(id), id).toBe(taken);
    }
  });
});

describe('the chart of the branches', () => {
  it('starts every tier on the same row and keeps the table order down each column', () => {
    const starts = new Map<number, Set<number>>();
    for (const b of BRANCHES) {
      const ids = NODE_IDS.filter((id) => NODES[id].branch === b);
      const rows = ids.map((id) => CHART_ROW[id]);
      expect(rows, b).toEqual([...new Set(rows)].sort((x, y) => x - y));
      for (const tier of new Set(ids.map((id) => NODES[id].tier))) {
        const first = CHART_ROW[ids.find((id) => NODES[id].tier === tier)!];
        starts.set(tier, (starts.get(tier) ?? new Set()).add(first));
      }
    }
    expect([...starts.values()].map((rows) => rows.size)).toEqual([1, 1, 1, 1, 1]);
    const last = Math.max(...RESEARCH_IDS.map((id) => CHART_ROW[id]));
    expect(RESEARCH_IDS.filter((id) => CHART_ROW[id] === last)).toEqual([
      'X+',
      'P+',
      'L+',
      'S+',
      'F+',
      'E+',
    ]);
  });

  it.each(BRANCHES)(
    'joins each node of %s to its needs, and lines never run on each other',
    (b) => {
      const ids = NODE_IDS.filter((id) => NODES[id].branch === b);
      const links = linksOf(b);
      const pairs = (list: { need: NodeId; node: NodeId }[]) =>
        list.map((l) => `${l.need} ${l.node}`).sort();
      expect(pairs(links)).toEqual(
        pairs(ids.flatMap((node) => NODES[node].needs.map((need) => ({ need, node })))),
      );
      for (const x of links) {
        expect(x.lane).toBeLessThan(4);
        for (const y of links) {
          if (x.need === y.need) {
            expect(x.lane).toBe(y.lane);
            continue;
          }
          const apart =
            CHART_ROW[x.node] <= CHART_ROW[y.need] || CHART_ROW[y.node] <= CHART_ROW[x.need];
          expect(x.lane !== y.lane || apart, `${x.need}-${x.node} and ${y.need}-${y.node}`).toBe(
            true,
          );
        }
      }
    },
  );
});
