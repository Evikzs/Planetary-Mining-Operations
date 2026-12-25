import { describe, expect, it } from 'vitest';
import { courseTerms } from '../../../src/data/balance';
import type { Skill } from '../../../src/data/buildings';
import { ownSection, sectionState } from '../../../src/sim/build/sections';
import type { Command } from '../../../src/sim/commands';
import { cashAccount, companyOf, PLAYER } from '../../../src/sim/companies';
import { applyCommand, createGame } from '../../../src/sim/engine';
import { cashIn, cashOut, openBooks } from '../../../src/sim/finance/books';
import { checkInvariants } from '../../../src/sim/invariants';
import { balance } from '../../../src/sim/ledger';
import { staffing } from '../../../src/sim/people/jobs';
import { payrollCentsPerHour } from '../../../src/sim/people/payroll';
import { addWorker, indexOfId, SKILL_CODE, SKILL_OF } from '../../../src/sim/people/store';
import { trainingSeats } from '../../../src/sim/people/training';
import { view } from '../../../src/sim/rivals/options';
import { training } from '../../../src/sim/rivals/people';
import type { Building, GameState } from '../../../src/sim/state';
import { buildUiSnapshot, queryPeople } from '../../../src/sim/views';
import { worldOf } from '../../../src/sim/world/luna';
import { addTestCompany } from '../../helpers/companies';
import { founded, HOME, place, research, run, staff } from '../../helpers/game';

/** A company with a staffed training centre on a grid with power to spare. */
function school(): { s: GameState; centre: Building } {
  const s = founded();
  for (let i = 0; i < 2; i++) staff(s, place(s, 'solarArray'));
  const centre = place(s, 'trainingCentre');
  staff(s, centre);
  openBooks(s, PLAYER);
  return { s, centre };
}

const quartersOf = (s: GameState) => s.buildings.find((b) => b.type === 'crewQuarters')!;

/** An idle worker in the first crew quarters; returns the id. */
const hire = (s: GameState, skill: Skill, level = 1): number =>
  addWorker(s.people, {
    first: 0,
    last: 0,
    skill: SKILL_CODE[skill],
    level,
    home: quartersOf(s).id,
    morale: 90,
  });

/** An employed worker of a skill, not at the centre. */
function employed(s: GameState, skill: Skill, centre: Building): number {
  const p = s.people;
  for (let i = 0; i < p.count; i++) {
    if (p.job[i]! >= 0 && p.job[i] !== centre.id && p.skill[i] === SKILL_CODE[skill])
      return p.id[i]!;
  }
  throw new Error(`no ${skill} at work`);
}

function worker(s: GameState, id: number) {
  const p = s.people;
  const i = indexOfId(p, id);
  return {
    skill: SKILL_OF[p.skill[i]!],
    level: p.level[i],
    home: p.home[i],
    job: p.job[i],
    locked: p.locked[i],
    present: p.present[i],
  };
}

/** A strike that holds while its crew's morale is low; at 90 they go back to work. */
function walkOut(s: GameState, b: Building, morale = 30): void {
  b.strike = true;
  for (let i = 0; i < s.people.count; i++)
    if (s.people.job[i] === b.id) s.people.morale[i] = morale;
}

const course = (s: GameState, id: number) => s.training.find((c) => c.workerId === id);
const feesPaid = (s: GameState) => companyOf(s, PLAYER)!.books.period.expense.fees;
const train = (s: GameState, workerIds: number[], to: 'level' | Skill = 'level') =>
  applyCommand(s, { t: 'train', workerIds, to });

describe('the terms of a course', () => {
  it('a level costs LM 1,000 and a day for each level already held', () => {
    expect(courseTerms(1, 'level', 1)).toEqual({ cents: 100_000, hours: 24 });
    expect(courseTerms(3, 'level', 1)).toEqual({ cents: 300_000, hours: 72 });
  });

  it('retraining costs LM 2,500 and two days at any level', () => {
    expect(courseTerms(4, 'scientist', 1)).toEqual({ cents: 250_000, hours: 48 });
  });

  it('S3 and S6 cut the fee and the time', () => {
    const s = founded();
    research(s, ['S3', 'S6']);
    const { factor } = buildUiSnapshot(s).training;
    const { cents, hours } = courseTerms(2, 'level', factor);
    expect(cents).toBe(105_000);
    expect(hours).toBeCloseTo(48 * 0.75 * 0.7, 9);
  });

  it('a centre holds six, and 35% more a level', () => {
    const s = founded();
    expect(trainingSeats(place(s, 'trainingCentre'))).toBe(6);
    expect(trainingSeats(place(s, 'trainingCentre', { level: 2 }))).toBe(8);
  });
});

describe('a course', () => {
  it('raises a level after its hours', () => {
    const { s } = school();
    const id = hire(s, 'miner', 3);
    const fees = feesPaid(s);
    expect(train(s, [id])).toEqual({ ok: true });
    expect(feesPaid(s)).toBe(fees);
    const events = run(s, 72, 'coarse');
    expect(feesPaid(s) - fees).toBe(300_000);
    expect(worker(s, id).level).toBe(3);
    events.push(...run(s, 6, 'coarse'));
    expect(worker(s, id)).toMatchObject({ skill: 'miner', level: 4, locked: 0 });
    expect(events.filter((e) => e.t === 'trained')).toEqual([
      { t: 'trained', workerId: id, skill: 'miner', level: 4, companyId: PLAYER },
    ]);
    expect(s.training).toEqual([]);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('teaches a new skill at one level less, never under 1', () => {
    const { s } = school();
    const old = hire(s, 'miner', 4);
    const green = hire(s, 'technician', 1);
    expect(train(s, [old, green], 'scientist')).toEqual({ ok: true });
    run(s, 54, 'coarse');
    expect(worker(s, old)).toMatchObject({ skill: 'scientist', level: 3 });
    expect(worker(s, green)).toMatchObject({ skill: 'scientist', level: 1 });
  });

  it('a trainee leaves its job, keeps its home and wage and rides no bus', () => {
    const { s, centre } = school();
    const id = employed(s, 'technician', centre);
    const before = worker(s, id);
    const wages = payrollCentsPerHour(s, PLAYER);
    train(s, [id]);
    run(s, 1);
    expect(worker(s, id)).toEqual({ ...before, job: -1, locked: 1, present: 0 });
    expect(payrollCentsPerHour(s, PLAYER)).toBe(wages);
    let rides = 0;
    for (let t = 0; t < 1200; t++) {
      run(s, 1);
      for (const trip of s.trips) {
        if (trip.stops.some((stop) => stop.workerIds.includes(id))) rides++;
      }
    }
    expect(rides).toBe(0);
    expect(worker(s, id)).toMatchObject({ job: -1, present: 0 });
  });

  it('a worker at the bench leaves it when the course starts', () => {
    const { s, centre } = school();
    run(s, 3, 'coarse');
    const p = s.people;
    const i = [...Array(p.count).keys()].find(
      (k) => p.present[k] === 1 && p.job[k] !== centre.id && p.level[k] === 1,
    )!;
    train(s, [p.id[i]!]);
    run(s, 1);
    expect(worker(s, p.id[i]!)).toMatchObject({ job: -1, present: 0 });
  });

  it('the seventh trainee waits at work until a seat is free', () => {
    const { s, centre } = school();
    const ids = Array.from({ length: 6 }, () => hire(s, 'miner'));
    const last = employed(s, 'technician', centre);
    const fees = feesPaid(s);
    expect(train(s, [...ids, last])).toEqual({ ok: true });
    run(s, 1);
    expect(s.training.map((c) => c.centreId)).toEqual([...ids.map(() => centre.id), null]);
    expect(worker(s, last).job).toBeGreaterThanOrEqual(0);
    expect(feesPaid(s) - fees).toBe(6 * 100_000);
    while (course(s, ids[0]!)) run(s, 1);
    expect(course(s, last)).toMatchObject({ centreId: centre.id, paid: true });
    expect(feesPaid(s) - fees).toBe(7 * 100_000);
  });

  it('its fee and hours are those of the day it starts', () => {
    const { s, centre } = school();
    walkOut(s, centre);
    const id = hire(s, 'miner');
    train(s, [id]);
    expect(course(s, id)!.hoursLeft).toBe(24);
    research(s, ['S3']);
    walkOut(s, centre, 90);
    const fees = feesPaid(s);
    run(s, 2);
    expect(course(s, id)!.hoursLeft).toBeCloseTo(18, 1);
    expect(feesPaid(s) - fees).toBe(75_000);
  });

  it('waits while cash is short', () => {
    const { s } = school();
    const id = hire(s, 'miner');
    train(s, [id]);
    const cash = balance(s.ledger, cashAccount(PLAYER));
    cashOut(s, PLAYER, cash - 99_999, { to: 'expense', line: 'other' }, 'operating');
    run(s, 1);
    expect(course(s, id)).toMatchObject({ centreId: null, paid: false });
    cashIn(s, PLAYER, 1, { to: 'revenue', line: 'other' }, 'operating');
    run(s, 1);
    expect(course(s, id)).toMatchObject({ paid: true });
    expect(balance(s.ledger, cashAccount(PLAYER))).toBe(0);
  });

  it('stops while its centre has no crew or no power', () => {
    const { s, centre } = school();
    const id = hire(s, 'miner', 5);
    train(s, [id], 'pilot');
    run(s, 2);
    const left = () => course(s, id)!.hoursLeft;
    const taught = (steps: number) => {
      const before = left();
      run(s, steps);
      return before - left();
    };
    expect(taught(10)).toBeCloseTo(10 / 60, 6);
    walkOut(s, centre);
    expect(taught(10)).toBe(0);
    walkOut(s, centre, 90);
    run(s, 1);
    expect(taught(10)).toBeCloseTo(10 / 60, 6);
    // An upgrade closes it for a while too.
    Object.assign(centre, { status: 'upgrading', progress: 0, workHours: 100 });
    expect(taught(10)).toBe(0);
    centre.status = 'active';
    for (const b of s.buildings) if (b.type === 'solarArray') walkOut(s, b);
    run(s, 1);
    expect(sectionState(s, HOME)!.power.factor).toBe(0);
    expect(taught(10)).toBe(0);
  });

  it('nobody leaves work for a centre that teaches nothing', () => {
    const { s, centre } = school();
    walkOut(s, centre);
    const id = employed(s, 'technician', centre);
    train(s, [id]);
    run(s, 5);
    expect(course(s, id)).toMatchObject({ centreId: null, paid: false });
    expect(worker(s, id).job).toBeGreaterThanOrEqual(0);
  });

  it('a demolished centre sends its trainees back to the queue with their hours', () => {
    const { s, centre } = school();
    const id = hire(s, 'miner', 2);
    train(s, [id]);
    run(s, 10, 'coarse');
    const { hoursLeft } = course(s, id)!;
    expect(hoursLeft).toBeLessThan(40);
    expect(applyCommand(s, { t: 'demolish', buildingId: centre.id })).toEqual({ ok: true });
    expect(checkInvariants(s)).toEqual([]);
    run(s, 1);
    expect(course(s, id)).toMatchObject({ centreId: null, hoursLeft, paid: true });
    expect(worker(s, id).locked).toBe(0);
    // A new centre takes it on where it stopped, for no second fee.
    const fees = feesPaid(s);
    const next = place(s, 'trainingCentre');
    staff(s, next);
    run(s, 1);
    expect(course(s, id)).toMatchObject({ centreId: next.id, hoursLeft });
    expect(feesPaid(s)).toBe(fees);
  });

  it('a centre that is sold sends them back too', () => {
    const { s } = school();
    const id = hire(s, 'miner');
    train(s, [id]);
    run(s, 1);
    // The worker lives next door, in a section the player keeps.
    const next = worldOf(s).sections.find((x) => x.id !== HOME)!.id;
    ownSection(s, next, PLAYER);
    s.people.home[indexOfId(s.people, id)] = place(s, 'crewQuarters', { sectionId: next }).id;
    addTestCompany(s, 1, worldOf(s).sections.find((x) => x.id !== HOME && x.id !== next)!.id);
    sectionState(s, HOME)!.owner = 1;
    run(s, 1);
    expect(course(s, id)).toMatchObject({ centreId: null, paid: true });
    expect(worker(s, id).locked).toBe(0);
  });

  it('a worker who loses the home and leaves takes the course along', () => {
    const { s } = school();
    const ids = [hire(s, 'miner'), hire(s, 'miner')];
    train(s, ids);
    run(s, 1);
    expect(s.training).toHaveLength(2);
    for (const b of s.buildings.filter((x) => x.type === 'crewQuarters')) {
      applyCommand(s, { t: 'demolish', buildingId: b.id });
    }
    expect(indexOfId(s.people, ids[0]!)).toBe(-1);
    run(s, 1);
    expect(s.training).toEqual([]);
    expect(checkInvariants(s)).toEqual([]);
  });

  it('a section that changes owner takes its trainees out of the course', () => {
    const { s } = school();
    const id = hire(s, 'miner');
    train(s, [id]);
    run(s, 1);
    expect(worker(s, id).locked).toBe(1);
    const other = worldOf(s).sections.find((x) => x.id !== HOME)!.id;
    addTestCompany(s, 1, other);
    sectionState(s, HOME)!.owner = 1;
    run(s, 1);
    expect(s.training).toEqual([]);
    expect(worker(s, id).locked).toBe(0);
  });

  it('coarse hours teach as fine ticks do', () => {
    for (const mode of ['fine', 'coarse'] as const) {
      const { s, centre } = school();
      const id = hire(s, 'miner', 5);
      train(s, [id], 'pilot');
      run(s, 60);
      const start = course(s, id)!.hoursLeft;
      let due = 0;
      for (let h = 0; h < 40; h += mode === 'fine' ? 1 / 60 : 1) {
        run(s, 1, mode);
        const hours = mode === 'fine' ? 1 / 60 : 1;
        due += hours * staffing(s, centre) * sectionState(s, HOME)!.power.factor;
      }
      expect(due).toBeGreaterThan(30);
      expect(start - course(s, id)!.hoursLeft).toBeCloseTo(due, 6);
    }
  });
});

describe('commands', () => {
  it('assigning a trainee is refused; cancelling frees it without the fee', () => {
    const { s, centre } = school();
    const id = employed(s, 'technician', centre);
    const job = worker(s, id).job!;
    train(s, [id]);
    // Until the course starts it works on, and can be moved.
    expect(
      applyCommand(s, { t: 'assignWorker', workerId: id, buildingId: null, lock: false }),
    ).toEqual({ ok: true });
    run(s, 1);
    const assign: Command = { t: 'assignWorker', workerId: id, buildingId: job, lock: false };
    expect(applyCommand(s, assign)).toEqual({ ok: false, error: 'IN_TRAINING' });
    expect(train(s, [id])).toEqual({ ok: false, error: 'IN_TRAINING' });
    const fees = feesPaid(s);
    expect(applyCommand(s, { t: 'cancelTraining', workerId: id })).toEqual({ ok: true });
    expect(s.training).toEqual([]);
    expect(feesPaid(s)).toBe(fees);
    expect(worker(s, id).locked).toBe(0);
    run(s, 1);
    expect(worker(s, id).job).toBeGreaterThanOrEqual(0);
    expect(applyCommand(s, { t: 'cancelTraining', workerId: id })).toEqual({
      ok: false,
      error: 'UNKNOWN_ID',
    });
  });

  it('a worker who only waited keeps its job and its lock', () => {
    const { s, centre } = school();
    walkOut(s, centre);
    const id = employed(s, 'technician', centre);
    const { job } = worker(s, id);
    s.people.locked[indexOfId(s.people, id)] = 1;
    train(s, [id]);
    run(s, 1);
    expect(applyCommand(s, { t: 'cancelTraining', workerId: id })).toEqual({ ok: true });
    expect(worker(s, id)).toMatchObject({ job, locked: 1 });
  });

  it('level 5 is the top, and nobody retrains to what they are', () => {
    const { s } = school();
    const top = hire(s, 'miner', 5);
    const next = hire(s, 'miner', 4);
    expect(train(s, [top])).toEqual({ ok: false, error: 'MAX_SKILL' });
    expect(train(s, [top], 'miner')).toEqual({ ok: false, error: 'MAX_SKILL' });
    // A selection goes ahead with those who can.
    expect(train(s, [top, next])).toEqual({ ok: true });
    expect(s.training.map((c) => c.workerId)).toEqual([next]);
  });

  it('needs a finished centre, and workers of its own', () => {
    const s = founded();
    const id = s.people.id[0]!;
    expect(train(s, [id])).toEqual({ ok: false, error: 'NO_TRAINING_CENTRE' });
    const centre = place(s, 'trainingCentre');
    centre.status = 'constructing';
    expect(train(s, [id])).toEqual({ ok: false, error: 'NO_TRAINING_CENTRE' });
    centre.status = 'active';
    expect(train(s, [])).toEqual({ ok: false, error: 'UNKNOWN_ID' });
    expect(train(s, [id, 999_999])).toEqual({ ok: false, error: 'UNKNOWN_ID' });
    const other = worldOf(s).sections.find((x) => x.id !== HOME)!.id;
    addTestCompany(s, 1, other);
    const barracks = place(s, 'crewQuarters', { sectionId: other });
    const stranger = addWorker(s.people, {
      first: 0,
      last: 0,
      skill: 0,
      level: 1,
      home: barracks.id,
    });
    expect(train(s, [id, stranger])).toEqual({ ok: false, error: 'NOT_OWNED' });
    expect(s.training).toEqual([]);
    expect(train(s, [id, id])).toEqual({ ok: true });
    expect(s.training).toHaveLength(1);
    expect(applyCommand(s, { t: 'cancelTraining', workerId: id }, 1)).toEqual({
      ok: false,
      error: 'NOT_OWNED',
    });
  });

  it('the bulk course takes idle hands first, then the lowest level', () => {
    const { s } = school();
    const p = s.people;
    for (let i = 0; i < p.count; i++) p.level[i] = 3;
    const idle = [hire(s, 'miner', 2), hire(s, 'miner', 4)];
    const atWork = [...Array(p.count).keys()].filter(
      (i) => p.job[i]! >= 0 && p.skill[i] === SKILL_CODE.miner,
    );
    // Founding miners have no work before the first mine: give one a job at the garage's side.
    const garage = s.buildings.find((b) => b.type === 'roverGarage')!;
    const crew = [...Array(p.count).keys()].filter(
      (i) => p.skill[i] === SKILL_CODE.miner && !idle.includes(p.id[i]!),
    );
    expect(atWork.length + crew.length).toBeGreaterThan(3);
    for (const i of crew) p.job[i] = garage.id;
    p.level[crew[2]!] = 1;
    const retrain = (count: number) =>
      applyCommand(s, { t: 'retrain', from: 'miner', to: 'pilot', count });
    expect(retrain(4)).toEqual({ ok: true });
    expect(s.training.map((c) => c.workerId)).toEqual([
      idle[0],
      idle[1],
      p.id[crew[2]!],
      p.id[crew[0]!],
    ]);
    expect(s.training.every((c) => c.to === 'pilot')).toBe(true);
    // The next one is somebody who is still free.
    expect(retrain(1)).toEqual({ ok: true });
    expect(s.training).toHaveLength(5);
    for (const count of [0, -1, 1.5, NaN]) {
      expect(retrain(count)).toEqual({ ok: false, error: 'INVALID_ORDER' });
    }
    // More than there are: all that are left. None left: refused.
    expect(retrain(1000)).toEqual({ ok: true });
    expect(retrain(1)).toEqual({ ok: false, error: 'IN_TRAINING' });
    expect(
      applyCommand(s, { t: 'retrain', from: 'technician', to: 'technician', count: 1 }),
    ).toEqual({
      ok: false,
      error: 'MAX_SKILL',
    });
  });
});

describe('views', () => {
  it('the page sees who is in training, who waits, and the seats', () => {
    const { s } = school();
    expect(buildUiSnapshot(s).training).toEqual({ seats: 6, taken: 0, waiting: 0, factor: 1 });
    const ids = Array.from({ length: 7 }, () => hire(s, 'miner'));
    train(s, ids);
    run(s, 1);
    expect(buildUiSnapshot(s).training).toMatchObject({ seats: 6, taken: 6, waiting: 1 });
    const row = (workerId: number) => queryPeople(s, { workerId }, 0, 1).rows[0]!;
    expect(row(ids[0]!).course).toEqual({ to: 'level', hoursLeft: 24, waiting: false });
    expect(row(ids[6]!).course).toEqual({ to: 'level', hoursLeft: 24, waiting: true });
    expect(row(s.people.id[0]!).course).toBeNull();
    // The queue on its own, in its order; a rival's trainees stay out of it.
    s.training.push({ ...s.training[0]!, companyId: 1 });
    const queue = queryPeople(s, { training: true }, 1, 3);
    expect(queue.total).toBe(7);
    expect(queue.rows.map((r) => r.id)).toEqual(ids.slice(1, 4));
  });
});

describe('rivals', () => {
  it('rivals train their lowest scientists with spare cash', () => {
    const s = createGame(42);
    applyCommand(s, { t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
    const co = companyOf(s, 1)!;
    const home = co.charterSectionId;
    for (const g of ['prefabStructures', 'machinery'] as const) {
      sectionState(s, home)!.depot[g] = 500_000;
    }
    openBooks(s, 1);
    const due = () => training(view(s, co)).map((o) => ({ ...o.cmd, cents: o.costCents }));
    // Without a lab there are no scientists to teach.
    expect(due()).toEqual([]);
    const lab = place(s, 'researchLab', { sectionId: home });
    staff(s, lab, 2);
    expect(due()).toMatchObject([{ t: 'build', type: 'trainingCentre' }]);
    const centre = place(s, 'trainingCentre', { sectionId: home });
    centre.status = 'constructing';
    expect(due()).toEqual([]);
    centre.status = 'active';
    const p = s.people;
    const scientists = [...Array(p.count).keys()].filter(
      (i) => p.skill[i] === SKILL_CODE.scientist && p.job[i] === lab.id,
    );
    p.level[scientists[1]!] = 1;
    const id = p.id[scientists[1]!]!;
    expect(due()).toEqual([{ t: 'train', workerIds: [id], to: 'level', cents: 100_000 }]);
    // One at a time: the lab goes on.
    expect(applyCommand(s, { t: 'train', workerIds: [id], to: 'level' }, 1)).toEqual({ ok: true });
    expect(due()).toEqual([]);
    s.training = [];
    for (const i of scientists) p.level[i] = 5;
    expect(due()).toEqual([]);
  });
});
