import { describe, expect, it } from 'vitest';
import { createSimClient } from '../../src/client/simClient';
import type { DigPlan } from '../../src/sim/build/digTool';
import type { FromWorker, ToWorker } from '../../src/worker/protocol';

/** A worker that answers at once with what `reply` makes of a message. */
function stub(reply: (msg: ToWorker) => FromWorker | null) {
  const sent: ToWorker[] = [];
  const worker = {
    onmessage: null as ((e: { data: FromWorker }) => void) | null,
    postMessage(msg: ToWorker) {
      sent.push(msg);
      const data = reply(msg);
      if (data) worker.onmessage?.({ data });
    },
  };
  return { client: createSimClient(worker as unknown as Worker), sent };
}

describe('the client asks the worker about roads', () => {
  it('passes a plan or its refusal on', async () => {
    const plan = { points: [], cells: 4, cents: 30_000 };
    const { client, sent } = stub((msg) =>
      msg.t !== 'planRoad'
        ? null
        : msg.sectionId === 5
          ? { t: 'roadPlan', id: msg.id, plan }
          : { t: 'roadPlan', id: msg.id, plan: 'NOT_OWNED' },
    );
    expect(await client.planRoad(5, [1, 0, 0], [0, 1, 0])).toEqual(plan);
    expect(sent).toEqual([{ t: 'planRoad', id: 1, sectionId: 5, from: [1, 0, 0], to: [0, 1, 0] }]);
    expect(await client.planRoad(6, [1, 0, 0], [0, 1, 0])).toBe('NOT_OWNED');
  });

  it('and about a trench', async () => {
    const plan: DigPlan = {
      points: [],
      closed: true,
      length: 6,
      middle: null,
      noPlot: 'small',
      cents: 240_000,
      kg: 60_000,
      minutes: 60,
      error: null,
      bad: [],
    };
    const { client, sent } = stub((msg) =>
      msg.t !== 'planDig'
        ? null
        : { t: 'digPlan', id: msg.id, plan: msg.sectionId === 5 ? plan : 'NOT_OWNED' },
    );
    expect(await client.planDig(5, [[1, 0, 0]])).toEqual(plan);
    expect(sent).toEqual([{ t: 'planDig', id: 1, sectionId: 5, points: [[1, 0, 0]] }]);
    expect(await client.planDig(6, [])).toBe('NOT_OWNED');
  });

  it('and the stretch under a click, or none', async () => {
    const { client } = stub((msg) =>
      msg.t === 'stretchAt'
        ? { t: 'stretch', id: msg.id, points: msg.sectionId === 5 ? [[1, 0, 0]] : null }
        : null,
    );
    expect(await client.stretchAt(5, [1, 0, 0])).toEqual([[1, 0, 0]]);
    expect(await client.stretchAt(6, [1, 0, 0])).toBeNull();
  });
});
