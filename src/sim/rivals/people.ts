import { CARE } from '../../data/balance';
import { CARE_NEEDS } from '../people/care';
import { buildOrBuy, plotFor, type OptionSource } from './options';

/** Care is worth little to production: it waits for homes, and goes ahead of an average build. */
const CARE_UTILITY = 3e5;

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
