import type { MapPick } from '../../render/renderer';

interface Places {
  plots: readonly { id: number; sectionId: number }[];
  buildings: readonly { id: number; plotId: number }[];
}

/** What is under way on the map. */
interface Moving {
  trips: readonly { id: number; sectionId: number }[];
  hauls: readonly { id: number; hops: readonly number[] }[];
}

/** The section a map selection lies in; null when it no longer exists. */
export function sectionOfPick(pick: MapPick, w: Places, moving: Moving | undefined): number | null {
  const plotSection = (plotId: number | undefined) =>
    w.plots.find((p) => p.id === plotId)?.sectionId ?? null;
  switch (pick.kind) {
    case 'section':
      return pick.id;
    case 'plot':
      return plotSection(pick.id);
    case 'building':
      return plotSection(w.buildings.find((b) => b.id === pick.id)?.plotId);
    case 'rover':
      return moving?.trips.find((t) => t.id === pick.id)?.sectionId ?? null;
    case 'hauler':
      // The section it left.
      return moving?.hauls.find((h) => h.id === pick.id)?.hops[0] ?? null;
    case 'body':
      return null;
  }
}
