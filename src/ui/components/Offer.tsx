import { useState } from 'preact/hooks';
import { ui } from '../../client/store';
import type { BuildingDef } from '../../data/buildings';
import { GOOD_IDS, GOODS } from '../../data/goods';
import { researchName, type NodeId } from '../../data/research';
import type { Inventory } from '../../sim/inventory';
import { formatGameDuration, formatMass, formatMoney } from '../format';
import { activeTab } from '../shell/tabs';
import { owned } from '../tabs/researchText';

/** What the player can spend: the depot that gives the materials, and the bank. */
export interface Means {
  stock: Inventory;
  cash: number;
}

export const readyIn = (hours: number): string => `Ready in ${formatGameDuration(hours * 60)}.`;

/** Cash and materials, each marked when the depot or the bank falls short. */
function Needs({ cost, means }: { cost: BuildingDef['cost']; means: Means }) {
  const { stock, cash } = means;
  const short = <span class="visually-hidden"> (not enough)</span>;
  return (
    <p class="needs">
      <span class={cash < cost.cents ? 'num short' : 'num'}>
        {formatMoney(cost.cents)}
        {cash < cost.cents && short}
      </span>
      {GOOD_IDS.filter((g) => cost.materials[g]).map((g) => {
        const kg = Math.round(cost.materials[g]! * 1000);
        const low = (stock[g] ?? 0) < kg;
        return (
          <span key={g} class={low ? 'short' : undefined}>
            {GOODS[g].name} {formatMass(kg)}
            {low && short}
          </span>
        );
      })}
    </p>
  );
}

/** One thing to buy: its name and button, what it is for and what it takes. */
export function Offer(props: {
  title: string;
  /** The word on the button, and its full name where the word alone does not tell. */
  verb: string;
  label?: string;
  /** The research that opens it; until then the way to the Research tab stands in for the button. */
  node?: NodeId | undefined;
  purpose?: string | null;
  cost: BuildingDef['cost'];
  means: Means;
  note: string;
  onTake: () => void;
}) {
  const { node } = props;
  const research = ui.value?.research;
  const locked = node !== undefined && !(research && owned(research, node));
  return (
    <>
      <div class="option-head">
        <h4>{props.title}</h4>
        {locked ? (
          <button
            type="button"
            class="action small quiet"
            onClick={() => (activeTab.value = 'research')}
          >
            Open Research
          </button>
        ) : (
          <button
            type="button"
            class="action small"
            aria-label={props.label}
            onClick={props.onTake}
          >
            {props.verb}
          </button>
        )}
      </div>
      {locked && <p>Research {researchName(node)} first.</p>}
      {props.purpose && <p>{props.purpose}</p>}
      <Needs cost={props.cost} means={props.means} />
      <p class="meta">{props.note}</p>
    </>
  );
}

/** A button for what cannot be undone: it asks before it acts. */
export function Confirm(props: {
  verb: string;
  question: string;
  /** True in a list row. */
  small?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const size = props.small ? 'action small' : 'action';
  if (!asking) {
    return (
      <button type="button" class={`${size} quiet`} onClick={() => setAsking(true)}>
        {props.verb}
      </button>
    );
  }
  return (
    <div class="confirm" role="group" aria-label={props.verb}>
      <p>{props.question}</p>
      <button type="button" class={`${size} danger`} onClick={props.onConfirm}>
        {props.verb}
      </button>
      <button type="button" class={`${size} quiet`} onClick={() => setAsking(false)}>
        Keep it
      </button>
    </div>
  );
}
