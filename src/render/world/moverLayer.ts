import { Vector3 } from 'three';

/** A layer of things that move: it knows where it drew each last, for clicks and corner marks. */
export abstract class MoverLayer {
  /** The id and world position of each thing drawn last frame, by instance. */
  private readonly drawn: { id: number; at: Vector3 }[] = [];
  shown = 0;

  /** The place of instance `k`, for the layer to set. */
  protected place(k: number, id: number): Vector3 {
    const item = (this.drawn[k] ??= { id, at: new Vector3() });
    item.id = id;
    return item.at;
  }

  /** Where a thing was drawn last frame; null when it is not on its way or not shown. */
  positionOf(id: number): Vector3 | null {
    for (let k = 0; k < this.shown; k++) if (this.drawn[k]!.id === id) return this.drawn[k]!.at;
    return null;
  }

  /** The drawn thing nearest a click, when one lies within reach. */
  nearest(distance: (at: Vector3) => number, within: number): number | null {
    let best: number | null = null;
    let reach = within;
    for (let k = 0; k < this.shown; k++) {
      const item = this.drawn[k]!;
      const d = distance(item.at);
      if (d < reach) {
        reach = d;
        best = item.id;
      }
    }
    return best;
  }
}
