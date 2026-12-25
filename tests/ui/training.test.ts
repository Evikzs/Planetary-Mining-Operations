import { describe, expect, it } from 'vitest';
import type { Skill } from '../../src/data/buildings';
import { aimText, seatText, termsText } from '../../src/ui/components/Training';

const worker = (level: number, skill: Skill = 'engineer') => ({ level, skill, course: null });
const course = { to: 'level', hoursLeft: 27.4, waiting: false } as const;

describe('the price of a course', () => {
  it('for one worker: the fee and the time', () => {
    expect(termsText([worker(2)], 'level', 1)).toBe('LM 2,000.00 and 2 d with a full staff.');
  });

  it('for a selection: the fee of all, and the time of each', () => {
    expect(termsText([worker(1), worker(1)], 'level', 1)).toBe(
      'LM 2,000.00 in all, 1 d each with a full staff.',
    );
    expect(termsText([worker(1), worker(3)], 'level', 1)).toBe(
      'LM 4,000.00 in all, 1 d to 3 d each with a full staff.',
    );
  });

  it('counts only those who can take it', () => {
    const three = [worker(5), worker(1), { ...worker(2), course }];
    expect(termsText(three, 'level', 1)).toBe(
      '1 of 3 can take it: LM 1,000.00 and 1 d with a full staff.',
    );
    expect(termsText([worker(5)], 'level', 1)).toBe('Nobody here can take this course now.');
    expect(termsText([worker(1, 'pilot')], 'pilot', 1)).toBe(
      'Nobody here can take this course now.',
    );
  });

  it('retraining tells of the level that goes', () => {
    expect(termsText([worker(1)], 'scientist', 1)).toBe('LM 2,500.00 and 2 d with a full staff.');
    expect(termsText([worker(3)], 'scientist', 1)).toBe(
      'LM 2,500.00 and 2 d with a full staff. Retraining takes a level away.',
    );
  });

  it('research makes it cheaper and shorter', () => {
    expect(termsText([worker(1)], 'level', 0.75)).toBe('LM 750.00 and 18 h with a full staff.');
  });
});

describe('the training queue', () => {
  it('says what each worker learns', () => {
    expect(aimText(worker(1, 'miner'), 'level')).toBe('Miner to level 2');
    expect(aimText(worker(4, 'miner'), 'scientist')).toBe('Miner to scientist');
  });

  it('says how long is left, or that the worker waits', () => {
    expect(seatText(course)).toBe('1 d 3 h left');
    expect(seatText({ ...course, waiting: true })).toBe('Waits for a seat');
  });
});
