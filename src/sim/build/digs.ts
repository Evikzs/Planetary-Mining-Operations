import type { Flat, Stroke } from '../../shared/dig';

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
