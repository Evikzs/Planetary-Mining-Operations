import { SKILLS, type Skill } from '../../data/buildings';
import { migrationPerDay, MORALE } from '../../data/balance';
import type { StepContext, System } from '../engine';
import type { GameState } from '../state';
import { housingCapacity, residentsByHome } from './housing';
import { labourBySection, type Labour } from './jobs';
import { addWorker, removeWorkerAt, SKILL_CODE } from './store';
import { ownersByBuilding, PLAYER, type CompanyId } from '../companies';

const isHour = (state: GameState) => state.tick % 60 === 0;

/** The least filled skill; ties go to the first in SKILLS. */
function neediest({ jobs, people }: Labour): Skill {
  let best: Skill = 'miner';
  let bestRatio = -Infinity;
  for (const skill of SKILLS) {
    const ratio = jobs[skill] === 0 ? -1 : (jobs[skill] - people[skill]) / jobs[skill];
    if (ratio > bestRatio) {
      bestRatio = ratio;
      best = skill;
    }
  }
  return best;
}

/** The skill whose job slots in a section are least filled by the people who live there. */
export const arrivalSkill = (state: GameState, sectionId: number): Skill =>
  neediest(labourBySection(state).get(sectionId)!);

function emigrate(state: GameState, ctx: StepContext): void {
  const p = state.people;
  const owners = ownersByBuilding(state);
  const left = new Map<CompanyId, number>();
  for (let i = p.count - 1; i >= 0; i--) {
    if (p.morale[i]! < MORALE.emigrateBelow && ctx.rng.next() < MORALE.emigrateChancePerHour) {
      const co = owners.get(p.home[i]!) ?? PLAYER;
      removeWorkerAt(p, i);
      left.set(co, (left.get(co) ?? 0) + 1);
    }
  }
  if (!left.size) return;
  for (const [companyId, count] of [...left].sort((a, b) => a[0] - b[0])) {
    ctx.events.push({ t: 'emigration', companyId, count });
  }
  state.jobsDirty = true;
}

function arrive(state: GameState, ctx: StepContext): void {
  const p = state.people;
  const byHome = residentsByHome(state);
  // Residents' morale per section, summed in people order, in one pass.
  const housingSection = new Map(
    state.buildings.filter((b) => housingCapacity(b) > 0).map((b) => [b.id, b.sectionId]),
  );
  const morale = new Map<number, { sum: number; n: number }>();
  for (let i = 0; i < p.count; i++) {
    const sid = housingSection.get(p.home[i]!);
    if (sid === undefined) continue;
    const m = morale.get(sid) ?? { sum: 0, n: 0 };
    m.sum += p.morale[i]!;
    m.n++;
    morale.set(sid, m);
  }
  // Read once somebody comes, and kept up to date as arrivals take their skills.
  let labour: Map<number, Labour> | undefined;
  for (const section of state.sections) {
    const homes = state.buildings.filter(
      (b) => b.sectionId === section.id && housingCapacity(b) > 0,
    );
    let free = homes.reduce((n, b) => n + housingCapacity(b) - (byHome.get(b.id) ?? 0), 0);
    if (free <= 0) continue;
    const { sum, n } = morale.get(section.id) ?? { sum: 0, n: 0 };
    if ((n ? sum / n : 60) < MORALE.migrateMinMorale) continue;
    let arrivals = Math.min(free, Math.floor(migrationPerDay(n) / 24 + ctx.rng.next()));
    const count = arrivals;
    while (arrivals-- > 0 && free-- > 0) {
      const home = homes.find((b) => housingCapacity(b) > (byHome.get(b.id) ?? 0))!;
      byHome.set(home.id, (byHome.get(home.id) ?? 0) + 1);
      const here = (labour ??= labourBySection(state)).get(section.id)!;
      const skill = neediest(here);
      here.people[skill]++;
      addWorker(p, {
        first: ctx.rng.int(0, 159),
        last: ctx.rng.int(0, 159),
        skill: SKILL_CODE[skill],
        level: 1,
        home: home.id,
      });
    }
    if (count === 0) continue;
    ctx.events.push({ t: 'arrivals', sectionId: section.id, count, companyId: section.owner });
    state.jobsDirty = true;
  }
}

export const migrationSystem: System = {
  id: 'migration',
  step(state, ctx) {
    if (!isHour(state)) return;
    emigrate(state, ctx);
    arrive(state, ctx);
  },
};
