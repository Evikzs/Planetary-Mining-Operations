import { beltTool } from '../../client/mapTool';
import { directBeltCost } from '../../data/balance';
import { BUILDINGS, RECIPES, type RecipeId } from '../../data/buildings';
import { GOODS, type GoodId } from '../../data/goods';
import { angleBetween } from '../../shared/vec3';
import type { Command } from '../../sim/commands';
import type { UiSnapshot, WorldView } from '../../sim/views';
import { groundDistance } from '../shell/DepthGauge';
import { pointsText, startTool } from '../shell/ToolBar';
import { listed } from '../tabs/researchText';
import { Confirm, Offer, type Means } from './Offer';

/** What a belt takes straight from one building to another. */
export function beltGoods(
  from: Pick<UiSnapshot['buildings'][number], 'outputTph'>,
  to: { recipeId: RecipeId | null },
): GoodId[] {
  const takes = to.recipeId ? RECIPES[to.recipeId].inputs : {};
  return (Object.keys(from.outputTph) as GoodId[]).filter((g) => g in takes);
}

/** What a belt carries, null for the depot's, and how it runs. */
export function beltText(goods: string | null, waypoints: number): string {
  const load = goods === null ? '' : `Carries ${goods || 'nothing now'}. `;
  return load + (waypoints ? `Passes ${pointsText(waypoints)}.` : 'Runs straight.');
}

interface BeltEnd {
  id: number;
  name: string;
  goods: string;
  /** Map units between the two buildings. */
  length: number;
}

/** Buildings at the far end of a belt; one that the map or the snapshot does not hold is left out. */
export function beltEnds(
  buildingId: number,
  ids: number[],
  snap: UiSnapshot,
  w: WorldView,
  names: Map<number, string>,
): BeltEnd[] {
  const find = (id: number) => {
    const b = snap.buildings.find((x) => x.id === id);
    const plotId = w.buildings.find((x) => x.id === id)?.plotId;
    const plot = w.plots.find((p) => p.id === plotId);
    return b && plot && { b, plot };
  };
  const from = find(buildingId);
  if (!from) return [];
  return ids.flatMap((id) => {
    const to = find(id);
    if (!to) return [];
    return {
      id,
      name: `${BUILDINGS[to.b.type].name}, ${names.get(to.plot.id)}`,
      goods: listed(beltGoods(from.b, to.b).map((g) => GOODS[g].name)),
      length: angleBetween(from.plot.dir, to.plot.dir) * w.radius,
    };
  });
}

/** A building's belts: the way each runs, and new ones straight to those that take its goods. */
export function BeltTools(props: {
  b: { id: number; plotId: number };
  snap: UiSnapshot;
  w: WorldView;
  /** What the plots of the section are called. */
  names: Map<number, string>;
  means: Means;
  run: (cmd: Command) => Promise<boolean>;
}) {
  const { b, snap, w, names, means, run } = props;
  const live = snap.buildings.find((x) => x.id === b.id);
  const sectionId = w.plots.find((p) => p.id === b.plotId)?.sectionId;
  if (!live?.belts.length || sectionId === undefined) return null;
  const ends = (ids: number[]) => beltEnds(b.id, ids, snap, w, names);
  const targets = ends(live.beltTargets);
  return (
    <>
      <h3>Belts</h3>
      <ul class="orders routes" aria-label="Belts">
        {live.belts.map(({ id, targetId, waypoints }) => {
          const to = targetId === null ? null : ends([targetId])[0];
          if (to === undefined) return null;
          const name = to?.name ?? 'the depot';
          return (
            <li key={id}>
              <span>
                To {name}
                <span class="meta">{beltText(to && to.goods, waypoints)}</span>
              </span>
              <span class="route-tools">
                <button
                  type="button"
                  class="action small quiet"
                  aria-label={`Re-route belt to ${name}`}
                  onClick={() => startTool(beltTool(id, sectionId, waypoints > 0))}
                >
                  Re-route belt
                </button>
              </span>
              {to && (
                <Confirm
                  small
                  verb="Remove"
                  question="Remove this belt? What it carries goes to the depot."
                  onConfirm={() => void run({ t: 'removeDirectBelt', beltId: id })}
                />
              )}
            </li>
          );
        })}
      </ul>
      {targets.length > 0 && (
        <details class="fold">
          <summary>Belt to…</summary>
          <ul class="options" aria-label="Belts to build">
            {targets.map(({ id, name, goods, length }) => (
              <li key={id} class="option">
                <Offer
                  title={name}
                  verb="Build"
                  label={`Build belt to ${name}`}
                  purpose={`Takes ${goods} straight there. The rest goes to the depot.`}
                  cost={directBeltCost(length)}
                  means={means}
                  note={`${groundDistance(length)} long.`}
                  onTake={() => void run({ t: 'buildDirectBelt', buildingId: b.id, targetId: id })}
                />
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
