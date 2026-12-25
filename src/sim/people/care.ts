import { CARE, levelOutput } from '../../data/balance';
import type { BuildingTypeId } from '../../data/buildings';
import { modifiersAt } from '../research/modifiers';
import { busy, type Building, type GameState } from '../state';
import { staffing } from './jobs';

/** Residents served, or the share of them, by clinics and by recreation centres. */
export interface Care {
  medical: number;
  recreation: number;
}

export const CARE_NEEDS = ['medical', 'recreation'] as const;

const NEED_OF: Partial<Record<BuildingTypeId, keyof Care>> = {
  [CARE.medical.building]: 'medical',
  [CARE.recreation.building]: 'recreation',
};

/** Residents a clinic or a recreation centre can look after with the staff on duty. */
export function residentsServed(state: GameState, b: Building): number {
  const need = NEED_OF[b.type];
  if (!need || busy(b)) return 0;
  return (
    CARE[need].serves *
    levelOutput(b.level) *
    staffing(state, b) *
    modifiersAt(state, b.sectionId).coverage
  );
}

/** How many residents the staff on duty can look after, by section. */
export function careServed(state: GameState): Map<number, Care> {
  const served = new Map<number, Care>();
  for (const b of state.buildings) {
    const need = NEED_OF[b.type];
    if (!need) continue;
    let here = served.get(b.sectionId);
    if (!here) served.set(b.sectionId, (here = { medical: 0, recreation: 0 }));
    here[need] += residentsServed(state, b);
  }
  return served;
}

/** The share of a section's residents with a clinic and a recreation centre to go to. */
export function careMet(
  state: GameState,
  sectionId: number,
  residents: number,
  served = careServed(state),
): Care {
  if (residents <= CARE.freeResidents) return { medical: 1, recreation: 1 };
  const here = served.get(sectionId);
  return {
    medical: Math.min(1, (here?.medical ?? 0) / residents),
    recreation: Math.min(1, (here?.recreation ?? 0) / residents),
  };
}
