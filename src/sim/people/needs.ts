import { NEEDS_KG_PER_DAY } from '../../data/balance';
import type { GoodId } from '../../data/goods';
import type { System } from '../engine';
import { take } from '../inventory';
import { residentsBySection } from './housing';
import { releaseGoods } from '../finance/books';
import { modifiersOf } from '../research/modifiers';

export type Need = 'air' | 'water' | 'food';

export const NEEDS: { need: Need; good: GoodId; kgPerDay: number }[] = [
  { need: 'air', good: 'oxygen', kgPerDay: NEEDS_KG_PER_DAY.oxygen },
  { need: 'water', good: 'potableWater', kgPerDay: NEEDS_KG_PER_DAY.potableWater },
  { need: 'food', good: 'hydroponicProduce', kgPerDay: NEEDS_KG_PER_DAY.hydroponicProduce },
];

export interface NeedsMet {
  air: number;
  water: number;
  food: number;
  power: number;
  /** Share of the residents a clinic serves, and a recreation centre. */
  medical: number;
  recreation: number;
}

export const ALL_MET: NeedsMet = {
  air: 1,
  water: 1,
  food: 1,
  power: 1,
  medical: 1,
  recreation: 1,
};

export const needsSystem: System = {
  id: 'needs',
  step(state, ctx) {
    const residents = residentsBySection(state);
    for (const section of state.sections) {
      const r = residents.get(section.id) ?? 0;
      const met: NeedsMet = { ...ALL_MET, power: section.power.factor };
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
