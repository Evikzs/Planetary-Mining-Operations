import { DIG } from '../../data/balance';
import type { Flat, Stroke } from '../../shared/dig';
import { companyOf, PLAYER } from '../companies';
import type { System } from '../engine';
import { receiveGoods } from '../finance/books';
import { add } from '../inventory';
import type { GameState } from '../state';
import { sectionState } from './sections';

/** A trench on a section's ground, flat round its hub. It stays until somebody fills it in. */
export interface Dig extends Stroke {
  id: number;
  sectionId: number;
  /** The middle of the plot inside; null for a plain trench. */
  middle: Flat | null;
  /** Game minutes worked and needed: the trench first, then the plot. */
  minutes: number;
  workMinutes: number;
  /** Regolith of the whole trench, and what of it the depot has. */
  kg: number;
  givenKg: number;
  /** What it keeps on its owner's books as land, and the price of the regolith still in it. */
  landCents: number;
  soilCents: number;
}

export const digDone = (d: Dig): boolean => d.minutes >= d.workMinutes;

/** How much of its trench is open, 0..1. */
export const trenchShare = (d: Dig): number =>
  Math.min(1, d.minutes / (d.workMinutes - (d.middle ? DIG.plotMinutes : 0)));

/** Hands the regolith that came out to the depot, whatever its cap, and its price to the goods. */
function unload(state: GameState, d: Dig): void {
  const section = sectionState(state, d.sectionId)!;
  const kg = Math.round(d.kg * trenchShare(d)) - d.givenKg;
  if (kg === 0) return;
  const cents = Math.round((d.soilCents * kg) / (d.kg - d.givenKg));
  d.givenKg += kg;
  d.soilCents -= cents;
  section.landCents -= cents;
  companyOf(state, section.owner)!.books.landCents -= cents;
  add(section.depot, 'regolith', kg);
  receiveGoods(state, section.owner, 'regolith', kg, cents);
  if (section.owner !== PLAYER) return;
  state.stats.producedKg.regolith = (state.stats.producedKg.regolith ?? 0) + kg;
}

export const digSystem: System = {
  id: 'dig',
  step(state, ctx) {
    for (const d of state.digs) {
      // On ground without an owner the work waits for the next one.
      const section = digDone(d) ? undefined : sectionState(state, d.sectionId);
      if (!section) continue;
      d.minutes = Math.min(d.workMinutes, d.minutes + ctx.dtMinutes);
      unload(state, d);
      if (digDone(d)) ctx.events.push({ t: 'digDone', digId: d.id, companyId: section.owner });
    }
  },
};
