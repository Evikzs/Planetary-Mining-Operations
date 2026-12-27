import type { Flat } from '../../shared/dig';
import type { Vec3 } from '../../shared/vec3';
import type { GameState } from '../state';
import { worldOf } from '../world/luna';
import type { Plot } from '../world/types';
import { digDone, type Dig } from './digs';
import { groundOf, toDir } from './sections';

/** The plot inside a ring has this number plus the id of its dig: no world has so many plots. */
export const CITY_PLOTS = 1_000_000;

function cityPlot(state: GameState, dig: Dig): Plot[] {
  if (!dig.middle || !digDone(dig)) return [];
  const dir = toDir(groundOf(state, dig.sectionId), dig.middle);
  const { sectionId } = dig;
  return [{ id: CITY_PLOTS + dig.id, sectionId, kind: 'city', dir, slope: 0, deposit: null }];
}

/** The plots that players made: the level ground inside finished rings. */
export const cityPlots = (state: GameState): Plot[] =>
  state.digs.flatMap((d) => cityPlot(state, d));

/** A plot of the world, or one inside a ring. */
export function plotOf(state: GameState, id: number): Plot | undefined {
  if (id < CITY_PLOTS) return worldOf(state).plots[id];
  const dig = state.digs.find((d) => d.id === id - CITY_PLOTS);
  return dig && cityPlot(state, dig)[0];
}

/** A ring with a plot: its dig, the middle of the plot, and how far from it the trench runs. */
export interface Ring {
  id: number;
  middle: Flat;
  dir: Vec3;
  reach: number;
}

/** The rings with a plot in a section, those in work too: they keep their place from the start. */
export const ringsIn = (state: GameState, sectionId: number): Ring[] =>
  state.digs.flatMap(({ id, sectionId: at, middle, line }) => {
    if (at !== sectionId || !middle) return [];
    const reach = Math.max(...line.map(([x, y]) => Math.hypot(x - middle[0], y - middle[1])));
    return [{ id, middle, dir: toDir(groundOf(state, sectionId), middle), reach }];
  });
