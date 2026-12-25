import { CARE, courseTerms, LAB_RP_PER_HOUR, TRAINING } from '../../data/balance';
import { CARE_NEEDS } from '../people/care';
import { SKILL_CODE } from '../people/store';
import { modifiersOf } from '../research/modifiers';
import { buildOrBuy, plotFor, type OptionSource } from './options';

/** Care is worth little to production: it waits for homes, and goes ahead of an average build. */
const CARE_UTILITY = 3e5;
/** Better scientists pay slowly: with cash to spare. */
const TRAINING_UTILITY = 2e5;

/** A clinic, then a recreation centre, where more people live than do without. */
export const care: OptionSource = (v) =>
  v.sections.flatMap((sec) => {
    const missing = CARE_NEEDS.map((need) => CARE[need].building).find(
      (type) => !v.buildings.some((b) => b.type === type && b.sectionId === sec.id),
    );
    const plot = plotFor(v, sec.id, 'build');
    if (!missing || !plot || (v.residents.get(sec.id) ?? 0) <= CARE.freeResidents) return [];
    const o = buildOrBuy(v, plot, missing, null, CARE_UTILITY, missing);
    return o ? [o] : [];
  });

/** One scientist at a time, so that the labs go on: the lowest level first. */
export const training: OptionSource = (v) => {
  const { state, company } = v;
  const p = state.people;
  const labs = new Set(
    v.buildings.filter((b) => LAB_RP_PER_HOUR[b.type] !== undefined).map((b) => b.id),
  );
  if (!labs.size || state.training.some((c) => c.companyId === company.id)) return [];
  let lowest = -1;
  for (let i = 0; i < p.count; i++) {
    if (!labs.has(p.job[i]!) || p.skill[i] !== SKILL_CODE.scientist) continue;
    if (p.level[i]! >= TRAINING.maxLevel) continue;
    if (lowest < 0 || p.level[i]! < p.level[lowest]!) lowest = i;
  }
  if (lowest < 0) return [];
  const centre = v.buildings.find((b) => b.type === 'trainingCentre');
  if (!centre) {
    const plot = plotFor(v, null, 'build');
    const o =
      plot && buildOrBuy(v, plot, 'trainingCentre', null, TRAINING_UTILITY, 'trainingCentre');
    return o ? [o] : [];
  }
  if (centre.status === 'constructing') return [];
  return [
    {
      cmd: { t: 'train', workerIds: [p.id[lowest]!], to: 'level' },
      utility: TRAINING_UTILITY,
      why: 'train a scientist',
      costCents: courseTerms(p.level[lowest]!, 'level', modifiersOf(state, company.id).training)
        .cents,
    },
  ];
};
