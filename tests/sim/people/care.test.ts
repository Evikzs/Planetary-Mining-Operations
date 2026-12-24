import { describe, expect, it } from 'vitest';
import { ownSection, sectionState } from '../../../src/sim/build/sections';
import { companyOf } from '../../../src/sim/companies';
import { applyCommand, createGame } from '../../../src/sim/engine';
import { careMet } from '../../../src/sim/people/care';
import { residentsBySection } from '../../../src/sim/people/housing';
import { forgetCrews } from '../../../src/sim/people/jobs';
import { targetMorale } from '../../../src/sim/people/morale';
import { ALL_MET, type NeedsMet } from '../../../src/sim/people/needs';
import { addWorker } from '../../../src/sim/people/store';
import { view } from '../../../src/sim/rivals/options';
import { care } from '../../../src/sim/rivals/people';
import type { GameState } from '../../../src/sim/state';
import { worldOf } from '../../../src/sim/world/luna';
import { founded, HOME, place, research, run, staff } from '../../helpers/game';

/** Fills a section with idle miners until this many people live there. */
function settle(s: GameState, count: number, sectionId = HOME): void {
  const home = s.buildings.find((b) => b.type === 'crewQuarters' && b.sectionId === sectionId)!.id;
  let n = residentsBySection(s).get(sectionId) ?? 0;
  for (; n < count; n++) {
    addWorker(s.people, { first: 0, last: 0, skill: 0, level: 1, home, morale: 90 });
  }
}

const target = (met: Partial<NeedsMet>) =>
  targetMorale({
    housingQuality: 10,
    met: { ...ALL_MET, ...met },
    wage: 'standard',
    unpaid: false,
    commuteMin: 10,
  });

describe('clinics and recreation', () => {
  it('sixty people need no clinic', () => {
    const s = founded();
    expect(careMet(s, HOME, 60)).toEqual({ medical: 1, recreation: 1 });
    expect(careMet(s, HOME, 61)).toEqual({ medical: 0, recreation: 0 });
    settle(s, 60);
    run(s, 1);
    expect(sectionState(s, HOME)!.needsMet).toMatchObject({ medical: 1, recreation: 1 });
    settle(s, 61);
    run(s, 1);
    expect(sectionState(s, HOME)!.needsMet).toMatchObject({ medical: 0, recreation: 0 });
  });

  it('a level-1 clinic with both technicians serves 120, half staffed 60', () => {
    const s = founded();
    const clinic = place(s, 'clinic');
    expect(careMet(s, HOME, 120).medical).toBe(0);
    staff(s, clinic);
    expect(careMet(s, HOME, 120)).toEqual({ medical: 1, recreation: 0 });
    expect(careMet(s, HOME, 240).medical).toBe(0.5);
    expect(careMet(s, HOME + 1, 120).medical).toBe(0);
    const p = s.people;
    const onDuty = [...Array(p.count).keys()].find(
      (i) => p.job[i] === clinic.id && p.present[i] === 1,
    )!;
    p.present[onDuty] = 0;
    forgetCrews(s);
    expect(careMet(s, HOME, 120).medical).toBe(0.5);
    // Nobody is treated on a building site.
    for (const status of ['constructing', 'upgrading'] as const) {
      clinic.status = status;
      expect(careMet(s, HOME, 120).medical).toBe(0);
    }
  });

  it('a level-1 recreation centre serves 160, and a level more serves 35% more', () => {
    const s = founded();
    const hall = place(s, 'recreationCentre');
    staff(s, hall);
    expect(careMet(s, HOME, 320)).toEqual({ medical: 0, recreation: 0.5 });
    const upper = place(s, 'recreationCentre', { level: 2 });
    staff(s, upper);
    expect(careMet(s, HOME, 1600).recreation).toBeCloseTo((160 + 160 * 1.35) / 1600, 9);
  });

  it('S2 widens the cover by a fifth', () => {
    const s = founded();
    staff(s, place(s, 'clinic'));
    research(s, ['S2']);
    expect(careMet(s, HOME, 288).medical).toBeCloseTo(0.5, 9);
  });

  it('residents without cover lose 8 and 6 points of target morale; half cover loses half', () => {
    const full = target({});
    expect(full).toBeLessThan(100);
    expect(target({ medical: 0 })).toBe(full - 8);
    expect(target({ recreation: 0 })).toBe(full - 6);
    expect(target({ medical: 0, recreation: 0 })).toBe(full - 14);
    expect(target({ medical: 0.5, recreation: 0.5 })).toBe(full - 7);
  });

  it('a short section is mentioned once a day, never as an alert', () => {
    const s = founded();
    settle(s, 70);
    const mentions = (steps: number, mode: 'fine' | 'coarse') =>
      run(s, steps, mode).flatMap((e) =>
        e.t === 'careShort' ? [[e.need, e.sectionId, e.companyId, s.tick]] : [],
      );
    // The day begins at 05:00; the mention comes at 08:00.
    expect(mentions(179, 'fine')).toEqual([]);
    const at8 = mentions(1, 'fine');
    expect(at8.map((m) => m.slice(0, 3))).toEqual([
      ['medical', HOME, 0],
      ['recreation', HOME, 0],
    ]);
    expect(s.story.queue.filter((b) => b === 'ev.careShort')).toHaveLength(1);
    expect(mentions(23, 'coarse')).toEqual([]);
    expect(mentions(24, 'coarse')).toHaveLength(2);
    expect(s.alerts.map((a) => a.t)).not.toContain('careShort');
    expect(s.news.map((n) => n.t)).not.toContain('careShort');
  });

  it('the companion says it once in a game day, whatever is short', () => {
    const s = founded();
    settle(s, 70);
    run(s, 180);
    applyCommand(s, { t: 'storyAck', beatId: 'ev.careShort' });
    const said = s.story.lastAt['ev.careShort'];
    expect(said).toBe(s.tick);
    run(s, 23, 'coarse');
    expect(s.story.queue).not.toContain('ev.careShort');
    run(s, 1, 'coarse');
    expect(s.story.queue).toContain('ev.careShort');
  });
});

describe('rivals', () => {
  it('a rival builds a clinic when more than 60 people live in a section, then a hall', () => {
    const s = createGame(42);
    applyCommand(s, { t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
    const home = companyOf(s, 1)!.charterSectionId;
    for (const g of ['prefabStructures', 'machinery', 'glass'] as const) {
      sectionState(s, home)!.depot[g] = 500_000;
    }
    const due = () =>
      care(view(s, companyOf(s, 1)!)).map(({ cmd }) =>
        cmd.t === 'build' ? [cmd.type, worldOf(s).plots[cmd.plotId]!.sectionId] : [cmd.t],
      );
    settle(s, 60, home);
    expect(due()).toEqual([]);
    // A clinic next door treats nobody here.
    const next = worldOf(s).sections.find((x) => !sectionState(s, x.id))!.id;
    ownSection(s, next, 1);
    place(s, 'clinic', { sectionId: next });
    settle(s, 61, home);
    expect(due()).toEqual([['clinic', home]]);
    // One of each: a section has few plots.
    place(s, 'clinic', { sectionId: home });
    expect(due()).toEqual([['recreationCentre', home]]);
    place(s, 'recreationCentre', { sectionId: home });
    expect(due()).toEqual([]);
  });
});
