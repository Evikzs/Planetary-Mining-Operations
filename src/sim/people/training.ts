import { levelOutput, TRAINING } from '../../data/balance';
import type { Skill } from '../../data/buildings';
import { sectionState } from '../build/sections';
import { fail, OK, type Command, type CommandError, type CommandResult } from '../commands';
import { activeCompany, ownersByBuilding, type CompanyId } from '../companies';
import type { System } from '../engine';
import { cashOut } from '../finance/books';
import { modifiersOf } from '../research/modifiers';
import { busy, type Building, type GameState } from '../state';
import { staffing } from './jobs';
import { indexOfId, SKILL_CODE, SKILL_OF } from './store';

/** A worker's place in the training queue, or in a training centre. */
export interface Course {
  workerId: number;
  companyId: CompanyId;
  /** One level more, or a new skill. */
  to: 'level' | Skill;
  /** The centre teaching it; null while it waits for a seat. */
  centreId: number | null;
  hoursLeft: number;
  /** The fee is due once, when the course first starts. */
  paid: boolean;
}

/** The fee of a course for a worker of this level, and its hours at a full staff. */
export function courseTerms(
  state: GameState,
  co: CompanyId,
  level: number,
  to: Course['to'],
): { cents: number; hours: number } {
  const { training } = modifiersOf(state, co);
  const [cents, days] =
    to === 'level'
      ? [TRAINING.levelCents * level, TRAINING.levelDays * level]
      : [TRAINING.retrainCents, TRAINING.retrainDays];
  return { cents: Math.round(cents * training), hours: 24 * days * training };
}

/** Trainees a centre has room for at its level. */
export const trainingSeats = (b: Building): number =>
  Math.floor(TRAINING.seats * levelOutput(b.level));

/** Puts workers in the queue. Of a selection, those who can learn go; the rest stay. */
export function train(
  state: GameState,
  workerIds: number[],
  to: Course['to'],
  actor: CompanyId,
): CommandResult {
  if (!activeCompany(state, actor)) return fail('NOT_FOUNDED');
  const p = state.people;
  const owners = ownersByBuilding(state);
  const open = state.buildings.some(
    (b) => b.type === 'trainingCentre' && b.status !== 'constructing' && owners.get(b.id) === actor,
  );
  if (!open) return fail('NO_TRAINING_CENTRE');
  const chosen = [...new Set(workerIds)].map((id) => indexOfId(p, id));
  if (!chosen.length || chosen.includes(-1)) return fail('UNKNOWN_ID');
  if (chosen.some((i) => owners.get(p.home[i]!) !== actor)) return fail('NOT_OWNED');
  const enrolled = new Set(state.training.map((c) => c.workerId));
  const refusal = (i: number): CommandError | null => {
    if (enrolled.has(p.id[i]!)) return 'IN_TRAINING';
    const known = to === 'level' ? p.level[i]! >= TRAINING.maxLevel : p.skill[i] === SKILL_CODE[to];
    return known ? 'MAX_SKILL' : null;
  };
  const learners = chosen.filter((i) => !refusal(i));
  if (!learners.length) return fail(refusal(chosen[0]!)!);
  for (const i of learners) {
    state.training.push({
      workerId: p.id[i]!,
      companyId: actor,
      to,
      centreId: null,
      hoursLeft: courseTerms(state, actor, p.level[i]!, to).hours,
      paid: false,
    });
  }
  return OK;
}

/** Retrains a number of workers of one skill: idle hands first, then the lowest level. */
export function retrain(
  state: GameState,
  { from, to, count }: Extract<Command, { t: 'retrain' }>,
  actor: CompanyId,
): CommandResult {
  if (!Number.isSafeInteger(count) || count < 1) return fail('INVALID_ORDER');
  const p = state.people;
  const owners = ownersByBuilding(state);
  const enrolled = new Set(state.training.map((c) => c.workerId));
  const able: number[] = [];
  for (let i = 0; i < p.count; i++) {
    if (p.skill[i] !== SKILL_CODE[from] || owners.get(p.home[i]!) !== actor) continue;
    if (!enrolled.has(p.id[i]!)) able.push(i);
  }
  if (!able.length) return fail('IN_TRAINING');
  const atWork = (i: number) => (p.job[i]! >= 0 ? 1 : 0);
  able.sort((a, b) => atWork(a) - atWork(b) || p.level[a]! - p.level[b]! || p.id[a]! - p.id[b]!);
  const ids = able.slice(0, count).map((i) => p.id[i]!);
  return train(state, ids, to, actor);
}

/** A trainee is free to be placed again; a worker who still waits never left its job. */
function leaveCentre(state: GameState, c: Course): void {
  const i = indexOfId(state.people, c.workerId);
  if (c.centreId !== null && i >= 0) {
    state.people.locked[i] = 0;
    state.jobsDirty = true;
  }
  c.centreId = null;
}

/** Takes a worker off its course or out of the queue. A fee already paid is gone. */
export function cancelTraining(
  state: GameState,
  workerId: number,
  actor: CompanyId,
): CommandResult {
  const course = state.training.find((c) => c.workerId === workerId);
  if (!course) return fail('UNKNOWN_ID');
  if (course.companyId !== actor) return fail('NOT_OWNED');
  leaveCentre(state, course);
  state.training = state.training.filter((c) => c !== course);
  return OK;
}

/** Seats a worker, who leaves its job for the course. False while the fee cannot be paid. */
function start(state: GameState, c: Course, centreId: number): boolean {
  const p = state.people;
  const i = indexOfId(p, c.workerId);
  if (!c.paid) {
    const { cents, hours } = courseTerms(state, c.companyId, p.level[i]!, c.to);
    const fee = { to: 'expense', line: 'fees' } as const;
    if (!cashOut(state, c.companyId, cents, fee, 'operating')) return false;
    c.paid = true;
    c.hoursLeft = hours;
  }
  c.centreId = centreId;
  p.job[i] = -1;
  p.locked[i] = 1;
  p.present[i] = 0;
  state.jobsDirty = true;
  return true;
}

/** Courses go on while their centre has a crew and power; a free seat goes to the first in line. */
export const trainingSystem: System = {
  id: 'training',
  step(state, ctx) {
    if (!state.training.length) return;
    const p = state.people;
    const owners = ownersByBuilding(state);
    const centres = state.buildings.filter(
      (b) => b.type === 'trainingCentre' && b.status !== 'constructing',
    );
    const pace = new Map(
      centres.map((b) => {
        const power = sectionState(state, b.sectionId)?.power.factor ?? 1;
        return [b.id, busy(b) ? 0 : staffing(state, b) * power];
      }),
    );
    const free = new Map(centres.map((b) => [b.id, trainingSeats(b)]));
    state.training = state.training.filter((c) => {
      const i = indexOfId(p, c.workerId);
      if (i < 0 || owners.get(p.home[i]!) !== c.companyId) {
        leaveCentre(state, c);
        return false;
      }
      if (c.centreId === null) return true;
      if (owners.get(c.centreId) !== c.companyId) {
        leaveCentre(state, c);
        return true;
      }
      c.hoursLeft -= (ctx.dtMinutes / 60) * pace.get(c.centreId)!;
      if (c.hoursLeft > 1e-6) {
        free.set(c.centreId, free.get(c.centreId)! - 1);
        return true;
      }
      if (c.to === 'level') p.level[i]!++;
      else {
        p.skill[i] = SKILL_CODE[c.to];
        p.level[i] = Math.max(1, p.level[i]! - 1);
      }
      leaveCentre(state, c);
      ctx.events.push({
        t: 'trained',
        workerId: c.workerId,
        skill: SKILL_OF[p.skill[i]!]!,
        level: p.level[i]!,
        companyId: c.companyId,
      });
      return false;
    });
    for (const c of state.training) {
      if (c.centreId !== null) continue;
      const centre = centres.find(
        (b) => owners.get(b.id) === c.companyId && free.get(b.id)! > 0 && pace.get(b.id)! > 0,
      );
      if (centre && start(state, c, centre.id)) free.set(centre.id, free.get(centre.id)! - 1);
    }
  },
};
