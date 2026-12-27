import { useEffect, useRef, useState } from 'preact/hooks';
import { motion, selection, ui, world } from '../../client/store';
import {
  CARE,
  LAB_RP_PER_HOUR,
  MAX_LEVEL,
  scaledCost,
  TRAINING,
  upgradeCost,
  upgradeHours,
} from '../../data/balance';
import { BUILDINGS, RECIPES, SKILLS, type BuildingDef } from '../../data/buildings';
import {
  BUILDING_STATUS,
  ERROR_COPY,
  PLOT_KIND_NAMES,
  PRIORITY_NAMES,
  SKILL_NAMES,
} from '../../data/copy';
import { GOODS } from '../../data/goods';
import { UNLOCKED_BY } from '../../data/research';
import type { MapPick } from '../../render/renderer';
import type { Command } from '../../sim/commands';
import type { Priority } from '../../sim/state';
import type { UiSnapshot, WorldView } from '../../sim/views';
import {
  AuctionPanel,
  leaderOf,
  LOT_KIND,
  lotName,
  OpenAuction,
  timeLeft,
} from '../components/AuctionPanel';
import { BeltTools } from '../components/BeltTools';
import { ErrorText, useCommand } from '../components/command';
import { GarageHaulers, Haulage } from '../components/Haulage';
import { Confirm, Offer, readyIn, type Means } from '../components/Offer';
import { formatMass, formatMoney } from '../format';
import { sectionOfPick } from '../shell/sectionOf';
import { nameOf } from './FinanceTab';

type Plot = WorldView['plots'][number];
type Built = WorldView['buildings'][number];
type Run = (cmd: Command) => Promise<boolean>;

/** The depot and contract sites are placed by the game; everything else is the player's to build. */
const BUILDABLE = Object.values(BUILDINGS).filter(
  (d) => d.plot === 'deposit' || d.plot === 'build',
);
const PLOT_ORDER = { hub: 0, deposit: 1, build: 2, city: 3, public: 4 } as const;
const PRIORITIES: Priority[] = ['high', 'normal', 'low'];

/** Names that tell a section's plots apart: deposits by their good, the rest numbered by kind. */
function namePlots(plots: Plot[]): Map<number, string> {
  const counts = { hub: 0, deposit: 0, build: 0, city: 0, public: 0 };
  return new Map(
    plots.map((p) => {
      if (p.deposit) return [p.id, `${GOODS[p.deposit.goodId].name} deposit`];
      counts[p.kind] += 1;
      return [p.id, p.kind === 'hub' ? 'Hub' : `${PLOT_KIND_NAMES[p.kind]} ${counts[p.kind]}`];
    }),
  );
}

function jobsText(jobs: BuildingDef['jobs']): string {
  const crew = SKILLS.flatMap((s) => {
    const n = jobs[s];
    return n ? [`${n} ${n === 1 ? s : SKILL_NAMES[s].toLowerCase()}`] : [];
  });
  return crew.length ? `Needs ${crew.join(', ')} per shift.` : 'Needs no staff.';
}

function powerText(kw: number): string {
  return kw > 0 ? `Supplies ${kw} kW.` : kw < 0 ? `Uses ${-kw} kW.` : 'Uses no power.';
}

export function purposeText(def: BuildingDef, plot: Plot): string | null {
  if (def.extractTph > 0 && plot.deposit) {
    const { goodId, richness } = plot.deposit;
    const tph = def.extractTph * (def.yieldFactor[goodId] ?? 1) * richness;
    return `Extracts ${tph.toFixed(1)} t/h of ${GOODS[goodId].name} with a full crew.`;
  }
  if (def.recipes.length) return `Makes ${def.recipes.map((r) => RECIPES[r].name).join(', ')}.`;
  if (def.housing) return `Houses ${def.housing.capacity} people.`;
  if (def.storageT) return `Stores ${formatMass(def.storageT * 1000)}.`;
  if (def.buses) return `Runs ${def.buses} buses.`;
  const points = LAB_RP_PER_HOUR[def.id];
  const need = `A section needs it above ${CARE.freeResidents}.`;
  switch (def.id) {
    case 'researchLab':
      return `Makes ${points} research points an hour with a full crew.`;
    case 'patentLab':
      return `Makes ${points} research points an hour with a full crew. They count double toward a patent.`;
    case CARE.medical.building:
      return `Looks after ${CARE.medical.serves} people. ${need}`;
    case CARE.recreation.building:
      return `Has room for ${CARE.recreation.serves} people. ${need}`;
    case 'trainingCentre':
      return `Teaches ${TRAINING.seats} people at a time.`;
    default:
      return null;
  }
}

function PlotList({ plots, w, pick }: { plots: Plot[]; w: WorldView; pick: MapPick | null }) {
  const names = namePlots(plots);
  const on = new Map(w.buildings.map((b) => [b.plotId, b]));
  return (
    <>
      <h3>Plots in this section</h3>
      <ul class="plot-list">
        {plots.map((p) => {
          const b = on.get(p.id);
          const chosen =
            (pick?.kind === 'plot' && pick.id === p.id) ||
            (pick?.kind === 'building' && pick.id === b?.id);
          return (
            <li key={p.id}>
              <button
                type="button"
                aria-pressed={chosen}
                onClick={() =>
                  (selection.value = b
                    ? { kind: 'building', id: b.id }
                    : { kind: 'plot', id: p.id })
                }
              >
                {b ? BUILDINGS[b.type].name : names.get(p.id)}
                {!b && p.deposit && <span class="num"> {p.deposit.richness.toFixed(2)}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function PlotOptions(props: { plot: Plot; name: string; means: Means; run: Run }) {
  const { plot, means, run } = props;
  const k = ui.value?.buildFactor ?? 1;
  const types = BUILDABLE.filter(
    (d) => d.plot === plot.kind && (!plot.deposit || d.depositGoods.includes(plot.deposit.goodId)),
  );
  return (
    <section aria-label={props.name}>
      <h3>{props.name}</h3>
      {types.length === 0 ? (
        <p>
          {plot.kind === 'public'
            ? 'Contracts use public plots for their work.'
            : 'Nothing can be built here.'}
        </p>
      ) : (
        <ul class="options">
          {types.map((d) => (
            <li key={d.id} class="option">
              <Offer
                title={d.name}
                verb="Build"
                label={`Build ${d.name}`}
                node={UNLOCKED_BY[d.id]}
                purpose={purposeText(d, plot)}
                cost={scaledCost(d.cost, k)}
                means={means}
                note={`${powerText(d.powerKw)} ${jobsText(d.jobs)} ${readyIn(d.buildHours * k)}`}
                onTake={() => void run({ t: 'build', plotId: plot.id, type: d.id })}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function BuildingManager(props: {
  b: Built;
  snap: UiSnapshot;
  w: WorldView;
  names: Map<number, string>;
  means: Means;
  run: Run;
}) {
  const { b, snap, means, run } = props;
  const live = snap.buildings.find((x) => x.id === b.id);
  const k = snap.buildFactor;
  const def = BUILDINGS[b.type];
  const status = live?.status ?? b.status;
  const busy = status === 'constructing' || status === 'upgrading';
  const progress = Math.floor((live?.progress ?? b.progress) * 100);
  const upgradable = def.buildHours > 0 && b.level < MAX_LEVEL;
  return (
    <section aria-label={def.name}>
      <h3>
        {def.name}, level {b.level}
      </h3>
      <p>{busy ? `${BUILDING_STATUS[status]}, ${progress}%` : BUILDING_STATUS[status]}</p>
      {upgradable && !busy && (
        <div class="option">
          <Offer
            title={`Upgrade to level ${b.level + 1}`}
            verb="Upgrade"
            cost={scaledCost(upgradeCost(def, b.level), k)}
            means={means}
            note={`${readyIn(upgradeHours(def, b.level) * k)} It stops working until then.`}
            onTake={() => void run({ t: 'upgrade', buildingId: b.id })}
          />
        </div>
      )}
      {b.level >= MAX_LEVEL && <p>{ERROR_COPY.MAX_LEVEL}</p>}
      {live && def.recipes.length > 1 && (
        <label class="field">
          Recipe
          <select
            value={live.recipeId ?? ''}
            onChange={(e) => {
              const recipeId = def.recipes.find((r) => r === e.currentTarget.value);
              if (recipeId) void run({ t: 'setRecipe', buildingId: b.id, recipeId });
            }}
          >
            {def.recipes.map((r) => (
              <option key={r} value={r}>
                {RECIPES[r].name}
              </option>
            ))}
          </select>
        </label>
      )}
      {live && SKILLS.some((s) => def.jobs[s]) && (
        <label class="field">
          Priority for workers
          <select
            value={live.priority}
            onChange={(e) => {
              const priority = PRIORITIES.find((p) => p === e.currentTarget.value);
              if (priority) void run({ t: 'setPriority', buildingId: b.id, priority });
            }}
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_NAMES[p]}
              </option>
            ))}
          </select>
        </label>
      )}
      <BeltTools key={b.id} {...props} />
      {b.type === 'roverGarage' && status !== 'constructing' && (
        <GarageHaulers garage={b} snap={snap} means={means} run={run} />
      )}
      {b.type !== 'depot' && (
        <Confirm
          key={b.id}
          verb="Demolish"
          question="Demolish this building? You get 25% of its cost back."
          onConfirm={() =>
            void run({ t: 'demolish', buildingId: b.id }).then((ok) => {
              if (ok) selection.value = { kind: 'plot', id: b.plotId };
            })
          }
        />
      )}
    </section>
  );
}

/** What the selection points at: a plot, and the building on it if any. */
function focusOf(
  pick: MapPick | null,
  w: WorldView,
): { plot: Plot | null; building: Built | null } {
  if (pick?.kind === 'building') {
    const building = w.buildings.find((b) => b.id === pick.id) ?? null;
    return { plot: w.plots.find((p) => p.id === building?.plotId) ?? null, building };
  }
  if (pick?.kind === 'plot') {
    const building = w.buildings.find((b) => b.plotId === pick.id) ?? null;
    return { plot: w.plots.find((p) => p.id === pick.id) ?? null, building };
  }
  return { plot: null, building: null };
}

/** The selected section's lot, or a way to open one; then every open lot. */
function LandAndAuctions(props: { snap: UiSnapshot; sectionId: number; owned: boolean }) {
  const { snap, sectionId, owned } = props;
  // A patent has no place on the map: its lot opens here, in the list.
  const [patentLot, setPatentLot] = useState<number | null>(null);
  const open = snap.auctions.filter((a) => a.status === 'open');
  const here = open.find((a) => a.sectionId === sectionId);
  return (
    <section aria-labelledby="build-land">
      <h3 id="build-land">Land and auctions</h3>
      {here ? (
        <AuctionPanel key={here.id} auctionId={here.id} />
      ) : (
        !owned && <OpenAuction key={sectionId} sectionId={sectionId} />
      )}
      <ul class="orders" aria-label="Open lots">
        {open.length === 0 && <li class="empty">No open lots.</li>}
        {open.map((a) => (
          <li key={a.id}>
            <span>
              <button
                type="button"
                class="action small quiet"
                aria-expanded={a.sectionId === null ? patentLot === a.id : undefined}
                onClick={() => {
                  if (a.sectionId === null) setPatentLot(patentLot === a.id ? null : a.id);
                  else selection.value = { kind: 'section', id: a.sectionId };
                }}
              >
                {lotName(a)}
              </button>{' '}
              {LOT_KIND[a.lot.kind]}
              <span class="meta">
                {leaderOf(snap, a)}
                {a.myProxyCents !== null && `, your proxy ${formatMoney(a.myProxyCents)}`}
              </span>
            </span>
            <span class="num">{timeLeft(snap, a)}</span>
            {patentLot === a.id && <AuctionPanel auctionId={a.id} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Build on the plots of the selected section (or the founding one); bid for land. */
export function BuildTab() {
  const { error, clear, run } = useCommand();
  const pick = selection.value;
  const focusRef = useRef<HTMLDivElement>(null);
  // A new pick starts clean and brings its options into view, below the plot list.
  useEffect(() => {
    clear();
    if (!pick) return;
    const reduced = document.documentElement.dataset.motion === 'reduced';
    focusRef.current?.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
  }, [pick]);
  const snap = ui.value;
  const w = world.value;
  const founding = snap?.sections[0];
  if (!snap?.company || !w || !founding) return <p>{ERROR_COPY.NOT_FOUNDED}</p>;
  const sectionId = (pick && sectionOfPick(pick, w, motion.value?.view)) ?? founding.id;
  const mine = snap.sections.find((s) => s.id === sectionId);
  const means = mine ? { stock: mine.stockKg, cash: snap.cashCents } : null;
  const section = w.sections.find((s) => s.id === sectionId);
  const plots = w.plots
    .filter((p) => p.sectionId === sectionId)
    .sort((a, b) => PLOT_ORDER[a.kind] - PLOT_ORDER[b.kind] || a.id - b.id);
  const names = namePlots(plots);
  const { plot, building } = focusOf(pick, w);
  let focus = <p>Pick a plot to see what you can build there.</p>;
  if (means && building) {
    focus = (
      <BuildingManager b={building} snap={snap} w={w} names={names} means={means} run={run} />
    );
  } else if (means && plot) {
    focus = (
      <PlotOptions
        key={plot.id}
        plot={plot}
        name={names.get(plot.id) ?? PLOT_KIND_NAMES[plot.kind]}
        means={means}
        run={run}
      />
    );
  }
  return (
    <div class="build-tab">
      <p class="where">
        Section {sectionId}
        {section?.owner == null ? ', Lunar Authority' : ''}
      </p>
      {mine ? (
        <>
          <PlotList plots={plots} w={w} pick={pick} />
          <div class="focus" ref={focusRef}>
            {focus}
          </div>
        </>
      ) : (
        section?.owner != null && <p>{nameOf(snap)(section.owner)} owns this section.</p>
      )}
      <Haulage snap={snap} sectionId={sectionId} means={means} run={run} />
      <ErrorText error={error} />
      <LandAndAuctions snap={snap} sectionId={sectionId} owned={section?.owner != null} />
    </div>
  );
}
