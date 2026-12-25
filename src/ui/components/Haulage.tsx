import { useState } from 'preact/hooks';
import { selection } from '../../client/store';
import { HAUL, haulerLimit, scrapCents } from '../../data/balance';
import { ERROR_COPY, HAULER_NAMES, ROUTE_ISSUE } from '../../data/copy';
import { GOOD_IDS, GOODS, type GoodId } from '../../data/goods';
import { UNLOCKED_BY } from '../../data/research';
import type { Command } from '../../sim/commands';
import type { HaulerKind, HaulRule } from '../../sim/haul/haulers';
import type { HaulageView } from '../../sim/haul/view';
import type { UiSnapshot } from '../../sim/views';
import { formatGameDuration, formatMass, formatMoney } from '../format';
import { Choices } from './Choices';
import { Confirm, Offer, readyIn, type Means } from './Offer';

type Run = (cmd: Command) => Promise<boolean>;
type Hauler = HaulageView['haulers'][number];
type Route = HaulageView['routes'][number];

const KINDS: { id: HaulerKind; plural: string }[] = [
  { id: 'rover', plural: 'Rovers' },
  { id: 'drone', plural: 'Drones' },
];
const RULES: { id: HaulRule['kind']; label: string }[] = [
  { id: 'above', label: 'Send all above' },
  { id: 'keep', label: 'Keep there' },
];

/** What a hauler does now. */
export function haulerText({ at, routeId, run }: Hauler): string {
  if (!run) {
    return routeId === null
      ? `Stands at section ${at} without a route.`
      : `Waits at section ${at}.`;
  }
  const load = run.goodId
    ? `Carries ${formatMass(run.kg)} of ${GOODS[run.goodId].name}`
    : 'Goes empty';
  return `${load} to section ${run.to}, ${formatGameDuration(run.minutesLeft)} left.`;
}

export function ruleText({ kind, kg }: HaulRule): string {
  if (kind === 'keep') return `Keeps ${formatMass(kg)} there.`;
  return kg > 0 ? `Sends all above ${formatMass(kg)}.` : 'Sends all of it.';
}

/** The hauler that a route gets next, or gives up first. */
export function nextHauler(
  haulers: Hauler[],
  route: Pick<Route, 'id' | 'from' | 'to'>,
  kind: HaulerKind,
  change: 'more' | 'less',
): number | undefined {
  const all = haulers.filter(
    (h) => h.kind === kind && h.routeId === (change === 'more' ? null : route.id),
  );
  const near = (h: Hauler) => !h.run && (h.at === route.from || h.at === route.to);
  return (all.find(near) ?? all.find((h) => !h.run) ?? all[0])?.id;
}

/** A rover garage's haulers, with what each does, and the shop for more. */
export function GarageHaulers(props: {
  garage: { id: number; level: number };
  snap: UiSnapshot;
  means: Means;
  run: Run;
}) {
  const { garage, snap, means, run } = props;
  const { haulers, loadKg } = snap.haulage;
  const here = haulers.filter((h) => h.garageId === garage.id);
  const limit = haulerLimit(garage.level);
  if (snap.sections.length < 2 && here.length === 0) {
    return <p class="meta">Haulers carry goods between depots. You need a second section first.</p>;
  }
  const carries = (kind: HaulerKind) => `Carries ${formatMass(loadKg[kind])} a trip`;
  const purpose: Record<HaulerKind, string> = {
    rover: `${carries('rover')}, on haul roads only.`,
    drone: `${carries('drone')} over any ground, ${HAUL.drone.speed} times as fast.`,
  };
  return (
    <>
      <h3>Haulers</h3>
      <ul class="orders" aria-label="Haulers">
        {here.length === 0 && <li class="empty">None yet. This garage has room for {limit}.</li>}
        {here.map((h) => (
          <li key={h.id}>
            <span>
              {HAULER_NAMES[h.kind]}
              <span class="meta">{haulerText(h)}</span>
            </span>
            <Confirm
              small
              verb="Scrap"
              question={`Scrap this hauler? You get ${formatMoney(scrapCents(HAUL[h.kind].cents))} back.`}
              onConfirm={() => void run({ t: 'scrapHauler', haulerId: h.id })}
            />
          </li>
        ))}
      </ul>
      {here.length >= limit ? (
        <p class="meta">{ERROR_COPY.GARAGE_FULL}</p>
      ) : (
        <ul class="options" aria-label="Haulers to buy">
          {KINDS.map(({ id: kind }) => (
            <li key={kind} class="option">
              <Offer
                title={HAULER_NAMES[kind]}
                verb="Buy"
                label={`Buy ${HAULER_NAMES[kind]}`}
                node={kind === 'drone' ? UNLOCKED_BY.haulerDrone : undefined}
                purpose={purpose[kind]}
                cost={HAUL[kind]}
                means={means}
                note={`${HAUL[kind].kw ? `Uses ${HAUL[kind].kw} kW. ` : ''}Needs 1 pilot per shift.`}
                onTake={() => void run({ t: 'buyHauler', garageId: garage.id, kind })}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The haul roads that end in a section, and those it could build. */
function Roads(props: { snap: UiSnapshot; sectionId: number; means: Means; run: Run }) {
  const { snap, sectionId, means, run } = props;
  const ends = (r: { a: number; b: number }) => r.a === sectionId || r.b === sectionId;
  const far = (r: { a: number; b: number }) => (r.a === sectionId ? r.b : r.a);
  const roads = snap.haulage.roads.filter(ends);
  const offers = snap.haulage.offers.filter(ends);
  return (
    <>
      <ul class="orders" aria-label="Haul roads">
        {roads.length + offers.length === 0 && (
          <li class="empty">None of your other sections touches this one.</li>
        )}
        {roads.map((r) => (
          <li key={r.id}>
            Haul road to section {far(r)}
            <span class="meta">{r.hoursLeft > 0 ? readyIn(r.hoursLeft) : 'Open'}</span>
          </li>
        ))}
      </ul>
      {offers.length > 0 && (
        <ul class="options" aria-label="Haul roads to build">
          {offers.map((r) => (
            <li key={far(r)} class="option">
              <Offer
                title={`Haul road to section ${far(r)}`}
                verb="Build"
                label={`Build haul road to section ${far(r)}`}
                cost={{ cents: r.cents, materials: { sinteredConcrete: r.concreteKg / 1000 } }}
                means={means}
                note={`${readyIn(r.hours)} The concrete comes from this depot.`}
                onTake={() => void run({ t: 'buildHaulRoad', from: sectionId, to: far(r) })}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Stepper(props: {
  kind: HaulerKind;
  plural: string;
  haulers: Hauler[];
  route: Route;
  run: Run;
}) {
  const { kind, haulers, route, run } = props;
  const button = (change: 'more' | 'less') => {
    const haulerId = nextHauler(haulers, route, kind, change);
    const more = change === 'more';
    return (
      <button
        type="button"
        class="action small quiet"
        aria-label={more ? `Add a ${kind}` : `Take a ${kind} off`}
        disabled={haulerId === undefined}
        onClick={() =>
          haulerId !== undefined &&
          void run({ t: 'assignHauler', haulerId, routeId: more ? route.id : null })
        }
      >
        {more ? '+' : '−'}
      </button>
    );
  };
  return (
    <span class="stepper" role="group" aria-label={props.plural}>
      {props.plural}
      {button('less')}
      <span class="num">
        {haulers.filter((h) => h.kind === kind && h.routeId === route.id).length}
      </span>
      {button('more')}
    </span>
  );
}

/** Sets a new route, or changes the one given. */
function RouteForm(props: {
  snap: UiSnapshot;
  route: Route | null;
  sectionId: number;
  run: Run;
  onDone: () => void;
}) {
  const { snap, route, run, onDone } = props;
  const ids = snap.sections.map((s) => s.id);
  const [from, setFrom] = useState(route?.from ?? props.sectionId);
  const [picked, setTo] = useState(route?.to ?? null);
  const [goodId, setGood] = useState<GoodId>(() => {
    if (route) return route.goodId;
    // What the depot holds the most of is what most needs moving.
    const stock = snap.sections.find((s) => s.id === from)?.stockKg ?? {};
    return GOOD_IDS.reduce((a, b) => ((stock[b] ?? 0) > (stock[a] ?? 0) ? b : a));
  });
  const [kind, setKind] = useState<HaulRule['kind']>(route?.rule.kind ?? 'above');
  const [tonnes, setTonnes] = useState(String((route?.rule.kg ?? 0) / 1000));
  const targets = ids.filter((id) => id !== from);
  const to = targets.find((id) => id === picked) ?? targets[0]!;
  const kg = Math.round(Number(tonnes) * 1000);
  const valid = tonnes !== '' && kg >= (kind === 'keep' ? 1 : 0);
  const sections = (list: number[]) =>
    list.map((id) => (
      <option key={id} value={id}>
        Section {id}
      </option>
    ));
  return (
    <form
      class="order-form"
      aria-label={route ? 'Edit route' : 'New route'}
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        const rule: HaulRule = { kind, kg };
        void run({ t: 'setRoute', routeId: route?.id ?? null, goodId, from, to, rule }).then(
          (ok) => ok && onDone(),
        );
      }}
    >
      <div class="fields">
        <label for="route-good">Good</label>
        <select
          id="route-good"
          value={goodId}
          onChange={(e) => setGood(GOOD_IDS.find((g) => g === e.currentTarget.value) ?? goodId)}
        >
          {GOOD_IDS.map((g) => (
            <option key={g} value={g}>
              {GOODS[g].name}
            </option>
          ))}
        </select>
        <label for="route-from">From</label>
        <select
          id="route-from"
          value={from}
          onChange={(e) => setFrom(Number(e.currentTarget.value))}
        >
          {sections(ids)}
        </select>
        <label for="route-to">To</label>
        <select id="route-to" value={to} onChange={(e) => setTo(Number(e.currentTarget.value))}>
          {sections(targets)}
        </select>
      </div>
      <Choices legend="Rule" name="route-rule" options={RULES} value={kind} onChange={setKind} />
      <div class="fields">
        <label for="route-amount">Amount (t)</label>
        <input
          id="route-amount"
          type="number"
          inputMode="decimal"
          min="0"
          step="0.1"
          value={tonnes}
          onInput={(e) => setTonnes(e.currentTarget.value)}
        />
      </div>
      <p class="meta" aria-live="polite">
        {valid ? ruleText({ kind, kg }) : 'Enter an amount.'}
      </p>
      <button type="submit" class="action" disabled={!valid}>
        Save route
      </button>
      <button type="button" class="action quiet" onClick={onDone}>
        Cancel
      </button>
    </form>
  );
}

function Routes(props: { snap: UiSnapshot; sectionId: number; run: Run }) {
  const { snap, run } = props;
  const { haulers, routes } = snap.haulage;
  /** The route in the form; 'new' for the next one. */
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const form = (route: Route | null) => (
    <RouteForm {...props} route={route} onDone={() => setEditing(null)} />
  );
  const garage = snap.buildings.find((b) => b.type === 'roverGarage');
  const free = haulers.filter((h) => h.routeId === null).length;
  return (
    <>
      <h4>Routes</h4>
      <p class="meta">
        {haulers.length
          ? `Free haulers: ${free} of ${haulers.length}.`
          : 'You have no haulers yet.'}{' '}
        {garage && !haulers.length && (
          <button
            type="button"
            class="action small quiet"
            onClick={() => (selection.value = { kind: 'building', id: garage.id })}
          >
            Open the rover garage
          </button>
        )}
      </p>
      <ul class="orders routes" aria-label="Haul routes">
        {routes.length === 0 && <li class="empty">No routes yet.</li>}
        {routes.map((r) =>
          editing === r.id ? (
            <li key={r.id}>{form(r)}</li>
          ) : (
            <li key={r.id}>
              <span>
                {GOODS[r.goodId].name}, section {r.from} to section {r.to}
                <span class="meta">
                  {ruleText(r.rule)} Moved {formatMass(r.movedKg)}.
                </span>
                {r.issue && (
                  <span class={r.issue === 'NOTHING_TO_MOVE' ? 'meta' : 'meta short'}>
                    {ROUTE_ISSUE[r.issue]}
                  </span>
                )}
              </span>
              <span class="route-tools">
                <button type="button" class="action small quiet" onClick={() => setEditing(r.id)}>
                  Edit
                </button>
                <button
                  type="button"
                  class="action small quiet"
                  onClick={() => void run({ t: 'deleteRoute', routeId: r.id })}
                >
                  Delete
                </button>
              </span>
              <span class="steppers">
                {KINDS.filter((k) => haulers.some((h) => h.kind === k.id)).map((k) => (
                  <Stepper
                    key={k.id}
                    kind={k.id}
                    plural={k.plural}
                    haulers={haulers}
                    route={r}
                    run={run}
                  />
                ))}
              </span>
            </li>
          ),
        )}
      </ul>
      {editing === 'new' ? (
        form(null)
      ) : (
        <button type="button" class="action quiet" onClick={() => setEditing('new')}>
          New route
        </button>
      )}
    </>
  );
}

/** Goods between the player's depots: the roads of the selected section, and every route. */
export function Haulage(props: {
  snap: UiSnapshot;
  sectionId: number;
  /** Null when the selected section is not the player's. */
  means: Means | null;
  run: Run;
}) {
  const { snap, means } = props;
  if (snap.sections.length < 2) return null;
  return (
    <section class="haulage" aria-labelledby="build-haulage">
      <h3 id="build-haulage">Haulage</h3>
      {means && <Roads {...props} means={means} />}
      <Routes {...props} sectionId={means ? props.sectionId : snap.sections[0]!.id} />
    </section>
  );
}
