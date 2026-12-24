import { NEEDS_KG_PER_DAY } from '../../data/balance';
import type { GoodId } from '../../data/goods';
import { minuteOfDay, TICKS_PER_HOUR } from '../clock';
import type { System } from '../engine';
import { take } from '../inventory';
import { CARE_NEEDS, careMet, careServed, type Care } from './care';
import { residentsBySection } from './housing';
import { releaseGoods } from '../finance/books';
import { modifiersOf } from '../research/modifiers';

export type Need = 'air' | 'water' | 'food';

export const NEEDS: { need: Need; good: GoodId; kgPerDay: number }[] = [
  { need: 'air', good: 'oxygen', kgPerDay: NEEDS_KG_PER_DAY.oxygen },
  { need: 'water', good: 'potableWater', kgPerDay: NEEDS_KG_PER_DAY.potableWater },
  { need: 'food', good: 'hydroponicProduce', kgPerDay: NEEDS_KG_PER_DAY.hydroponicProduce },
];

export interface NeedsMet extends Care {
  air: number;
  water: number;
  food: number;
  power: number;
}

export const ALL_MET: NeedsMet = {
  air: 1,
  water: 1,
  food: 1,
  power: 1,
  medical: 1,
  recreation: 1,
};

/** When the day's word on missing care goes out. */
const CARE_MINUTE = 8 * TICKS_PER_HOUR;

export const needsSystem: System = {
  id: 'needs',
  step(state, ctx) {
    const residents = residentsBySection(state);
    const served = careServed(state);
    // Coarse steps end on the hour, so none passes it by.
    const wordDue = minuteOfDay(state.tick) === CARE_MINUTE;
    for (const section of state.sections) {
      const r = residents.get(section.id) ?? 0;
      const care = careMet(state, section.id, r, served);
      const met: NeedsMet = { ...ALL_MET, power: section.power.factor, ...care };
      for (const need of CARE_NEEDS) {
        if (!wordDue || care[need] >= 1) continue;
        ctx.events.push({
          t: 'careShort',
          sectionId: section.id,
          need,
          companyId: section.owner,
        });
      }
      const { needs } = modifiersOf(state, section.owner);
      for (const { need, good, kgPerDay } of NEEDS) {
        if (r === 0) continue;
        const perDay = r * kgPerDay * needs;
        const due = (perDay * ctx.dtMinutes) / 1440 + (section.consumeRemainder[good] ?? 0);
        const stock = section.depot[good] ?? 0;
        met[need] = due > 0 ? Math.min(1, stock / due) : 1;
        if (stock >= due) {
          const whole = Math.floor(due);
          take(section.depot, good, whole);
          releaseGoods(state, section.owner, good, whole, 'lifeSupport');
          section.consumeRemainder[good] = due - whole;
        } else {
          take(section.depot, good, stock);
          releaseGoods(state, section.owner, good, stock, 'lifeSupport');
          section.consumeRemainder[good] = 0;
        }
        const daysLeft = (section.depot[good] ?? 0) / perDay;
        if (daysLeft < 3 && !section.shortageWarned[need]) {
          section.shortageWarned[need] = true;
          ctx.events.push({
            t: 'shortage',
            sectionId: section.id,
            need,
            daysLeft: Math.floor(daysLeft * 10) / 10,
            companyId: section.owner,
          });
        } else if (daysLeft > 5) {
          section.shortageWarned[need] = false;
        }
      }
      section.needsMet = met;
    }
  },
};
