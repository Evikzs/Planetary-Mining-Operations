import type { ComponentChildren } from 'preact';
import { roadTool } from '../../client/mapTool';
import { gameRenderer, motion, selection, ui, world } from '../../client/store';
import { CARE } from '../../data/balance';
import { BUILDINGS, RECIPES, SKILLS, type BuildingTypeId } from '../../data/buildings';
import {
  BUILDING_ROLE,
  BUILDING_STATUS,
  ERROR_COPY,
  HAULER_NAMES,
  PLOT_KIND_NAMES,
  PRIORITY_NAMES,
  SKILL_NAMES,
} from '../../data/copy';
import { GOOD_IDS, GOODS } from '../../data/goods';
import { MINERALS, type Mineral } from '../../data/minerals';
import type { MapPick } from '../../render/renderer';
import { airWord, SOL, starsByDay } from '../../render/system/sol';
import { busLoad } from '../../shared/trips';
import { PLAYER } from '../../sim/companies';
import type { Inventory } from '../../sim/inventory';
import type { MotionView, UiSnapshot, WorldView } from '../../sim/views';
import { AuctionPanel, OpenAuction } from '../components/AuctionPanel';
import { formatGameDuration, formatMass, formatNumber } from '../format';
import { Icon } from '../icons';
import { activeTab, type TabId } from './tabs';
import { startTool } from './ToolBar';

interface Fact {
  label: string;
  value: string;
  num?: boolean;
}

interface View {
  title: string;
  /** One line on what it is for, under the title. */
  role?: string;
  /** The mineral of a deposit, as a specimen label. */
  specimen?: Mineral;
  facts: Fact[];
  extra?: ComponentChildren;
}

const PLOT_ROLE: Record<string, string> = {
  hub: 'The ground the depot stands on.',
  build: 'Level ground for one building.',
  deposit: 'A seam close to the surface. A mine, a drill or a scoop can work it.',
  public: 'Ground the Lunar Authority keeps for public works.',
};

interface Service {
  label: string;
  decimals: number;
  /** The tab where the player puts it to use. */
  use?: { tab: TabId; label: string };
}

const LAB: Service = {
  label: 'Points an hour',
  decimals: 1,
  use: { tab: 'research', label: 'Open Research' },
};
const HALL: Service = { label: 'People served', decimals: 0 };
const SERVICE: Partial<Record<BuildingTypeId, Service>> = {
  researchLab: LAB,
  patentLab: LAB,
  clinic: HALL,
  recreationCentre: HALL,
  trainingCentre: { label: 'Seats', decimals: 0, use: { tab: 'people', label: 'Train people' } },
};

const percent = (share: number): string => `${Math.round(share * 100)}%`;

/** 'Ilmenite 2.40 t, Steel 800 kg'; null when empty. */
function contents(inv: Inventory): string | null {
  const held = GOOD_IDS.filter((g) => (inv[g] ?? 0) > 0);
  return held.length ? held.map((g) => `${GOODS[g].name} ${formatMass(inv[g]!)}`).join(', ') : null;
}

function plotView(id: number, w: WorldView, snap: UiSnapshot | null): View | null {
  const p = w.plots.find((x) => x.id === id);
  if (!p) return null;
  const facts: Fact[] = [];
  if (p.deposit) {
    facts.push(
      { label: 'Resource', value: GOODS[p.deposit.goodId].name },
      { label: 'Richness', value: p.deposit.richness.toFixed(2), num: true },
    );
  }
  facts.push({ label: 'Section', value: String(p.sectionId), num: true });
  const owned = snap?.sections.some((s) => s.id === p.sectionId) ?? false;
  const buildable = p.kind === 'build' || p.kind === 'deposit';
  return {
    title: PLOT_KIND_NAMES[p.kind],
    role: PLOT_ROLE[p.kind],
    specimen: p.deposit ? MINERALS[p.deposit.goodId] : undefined,
    facts,
    extra:
      buildable &&
      (owned ? (
        <button type="button" class="action" onClick={() => (activeTab.value = 'build')}>
          Build here
        </button>
      ) : (
        <p class="note">{ERROR_COPY.NOT_OWNED}</p>
      )),
  };
}

function buildingView(id: number, w: WorldView, snap: UiSnapshot | null): View | null {
  const b = w.buildings.find((x) => x.id === id);
  if (!b) return null;
  const live = snap?.buildings.find((x) => x.id === id);
  const status = live?.status ?? b.status;
  const busy = status === 'constructing' || status === 'upgrading';
  const progress = Math.floor((live?.progress ?? b.progress) * 100);
  const service = SERVICE[b.type];
  const facts: Fact[] = [
    {
      label: 'Status',
      value: busy ? `${BUILDING_STATUS[status]}, ${progress}%` : BUILDING_STATUS[status],
    },
    { label: 'Level', value: String(b.level), num: true },
  ];
  if (live) {
    for (const skill of SKILLS) {
      const job = live.jobs[skill];
      if (job) {
        facts.push({ label: SKILL_NAMES[skill], value: `${job.filled}/${job.slots}`, num: true });
      }
    }
    if (live.avgMorale > 0) {
      facts.push({ label: 'Morale', value: String(Math.round(live.avgMorale)), num: true });
    }
    facts.push({ label: 'Power', value: percent(live.powerFactor), num: true });
    if (live.service !== null && service) {
      const value = formatNumber(live.service, service.decimals);
      facts.push({ label: service.label, value, num: true });
    }
    if (live.recipeId) facts.push({ label: 'Recipe', value: RECIPES[live.recipeId].name });
    for (const g of GOOD_IDS) {
      const tph = live.outputTph[g];
      if (tph) facts.push({ label: GOODS[g].name, value: `${tph.toFixed(2)} t/h`, num: true });
    }
    const input = contents(live.input);
    if (input) facts.push({ label: 'Input', value: input });
    const output = contents(live.output);
    if (output) facts.push({ label: 'Output', value: output });
    facts.push({ label: 'Priority', value: PRIORITY_NAMES[live.priority] });
  }
  const deposit = w.plots.find((p) => p.id === b.plotId)?.deposit;
  return {
    title: BUILDINGS[b.type].name,
    role: BUILDING_ROLE[b.type],
    specimen: deposit ? MINERALS[deposit.goodId] : undefined,
    facts,
    extra: live && service?.use && (
      <button type="button" class="action" onClick={() => (activeTab.value = service.use!.tab)}>
        {service.use.label}
      </button>
    ),
  };
}

function roverView(
  id: number,
  w: WorldView,
  snap: UiSnapshot | null,
  moving: MotionView | undefined,
): View | null {
  const trip = moving?.trips.find((t) => t.id === id);
  if (!trip || !snap) return null;
  const load = busLoad(trip, snap.tick);
  const facts: Fact[] = [{ label: 'Riders', value: String(load.aboard), num: true }];
  if (load.next !== null && load.nextAt !== null) {
    const stopId = trip.stops[load.next]!.buildingId;
    const stop = w.buildings.find((b) => b.id === stopId);
    facts.push(
      { label: 'Next stop', value: stop ? BUILDINGS[stop.type].name : 'Unknown' },
      {
        label: 'Arrives in',
        value: formatGameDuration(Math.ceil(load.nextAt - snap.tick)),
        num: true,
      },
    );
  } else {
    facts.push({ label: 'Next stop', value: 'Back to the garage' });
  }
  return {
    title: trip.kind === 'toWork' ? 'Bus to work' : 'Bus home',
    role:
      trip.kind === 'toWork'
        ? 'Takes the next shift from the homes to the work.'
        : 'Takes a shift home from the work.',
    facts,
  };
}

const ownerName = (w: WorldView, sectionId: number): string => {
  const owner = w.sections.find((s) => s.id === sectionId)?.owner ?? null;
  if (owner === PLAYER) return 'You';
  if (owner === null) return 'Lunar Authority';
  return w.companies.find((c) => c.id === owner)?.name ?? 'A rival';
};

function haulerView(
  id: number,
  w: WorldView,
  snap: UiSnapshot | null,
  moving: MotionView | undefined,
): View | null {
  const haul = moving?.hauls.find((h) => h.id === id);
  if (!haul || !snap) return null;
  const { kind, hops, goodId, kg, arriveTick } = haul;
  return {
    title: HAULER_NAMES[kind],
    role: 'Carries goods between two depots.',
    facts: [
      { label: 'Owner', value: ownerName(w, hops[0]!) },
      { label: 'Load', value: goodId ? `${GOODS[goodId].name} ${formatMass(kg)}` : 'Empty' },
      { label: 'From', value: `Section ${hops[0]}` },
      { label: 'To', value: `Section ${hops.at(-1)}` },
      { label: 'Arrives in', value: formatGameDuration(arriveTick - snap.tick), num: true },
    ],
  };
}

function sectionView(id: number, w: WorldView, snap: UiSnapshot | null): View | null {
  const s = w.sections.find((x) => x.id === id);
  if (!s) return null;
  const facts: Fact[] = [{ label: 'Owner', value: ownerName(w, id) }];
  const mine = snap?.sections.find((x) => x.id === id);
  if (mine) {
    facts.push(
      { label: 'Residents', value: `${mine.residents}/${mine.housingCap}`, num: true },
      ...(mine.residents > CARE.freeResidents
        ? [
            { label: 'Medical care', value: percent(mine.needsMet.medical), num: true },
            { label: 'Recreation', value: percent(mine.needsMet.recreation), num: true },
          ]
        : []),
      { label: 'Power supply', value: `${Math.round(mine.powerSupplyKw)} kW`, num: true },
      { label: 'Power demand', value: `${Math.round(mine.powerDemandKw)} kW`, num: true },
      {
        label: 'Storage',
        value: `${formatMass(mine.storageUsedKg)} of ${formatMass(mine.storageCapKg)}`,
        num: true,
      },
    );
  }
  const lot = snap?.auctions.find((a) => a.status === 'open' && a.sectionId === id);
  return {
    title: `Section ${s.id}`,
    facts,
    extra: (
      <>
        {lot ? (
          <AuctionPanel key={lot.id} auctionId={lot.id} />
        ) : (
          snap?.company && s.owner === null && <OpenAuction key={s.id} sectionId={s.id} />
        )}
        {mine && (
          <button type="button" class="action" onClick={() => startTool(roadTool(id))}>
            Edit roads
          </button>
        )}
      </>
    ),
  };
}

/** '24 h', '58.6 d'; a world that turns backwards says so. */
function dayLength(days: number): string {
  const abs = Math.abs(days);
  const text = abs < 2 ? `${(abs * 24).toFixed(1)} h` : `${abs} d`;
  return days < 0 ? `${text}, backwards` : text;
}

/** A world of Sol, read from the system view. */
function bodyView(index: number): View | null {
  const b = SOL[index];
  if (!b) return null;
  return {
    title: b.name,
    role: b.blurb,
    specimen: b.ore ? MINERALS[b.ore] : undefined,
    facts: [
      // Luna keeps one face to Earth; its sun day is one game day.
      { label: 'Day', value: b.day === null ? '24.0 h' : dayLength(b.day) },
      { label: 'Air', value: airWord(b) },
      { label: 'Stars by day', value: starsByDay(b) ? 'Yes' : 'No' },
      { label: 'Status', value: b.status },
    ],
    extra: b.landable && (
      <button type="button" class="action" onClick={() => gameRenderer.value?.dive()}>
        Go down to {b.name}
      </button>
    ),
  };
}

function describe(
  pick: MapPick,
  w: WorldView,
  snap: UiSnapshot | null,
  moving: MotionView | undefined,
): View | null {
  switch (pick.kind) {
    case 'plot': {
      // A plot with a building on it shows the building, as a click on the map would.
      const built = w.buildings.find((b) => b.plotId === pick.id);
      return built ? buildingView(built.id, w, snap) : plotView(pick.id, w, snap);
    }
    case 'building':
      return buildingView(pick.id, w, snap);
    case 'rover':
      return roverView(pick.id, w, snap, moving);
    case 'hauler':
      return haulerView(pick.id, w, snap, moving);
    case 'section':
      return sectionView(pick.id, w, snap);
    case 'body':
      return bodyView(pick.id);
  }
}

/** Details of the map selection, with what the player can do there. */
export function ContextPanel() {
  const pick = selection.value;
  const w = world.value;
  const view = pick && w ? describe(pick, w, ui.value, motion.value?.view) : null;
  if (!view) return null;
  return (
    <aside class="context-panel card" data-testid="context-panel" aria-label={view.title}>
      <header>
        <h2>{view.title}</h2>
        <button
          type="button"
          class="icon-button"
          aria-label="Close details"
          onClick={() => (selection.value = null)}
        >
          <Icon name="close" />
        </button>
      </header>
      <div class="body">
        {view.role && <p class="role">{view.role}</p>}
        {view.specimen && (
          <div class="specimen" style={{ '--ore': view.specimen.color }}>
            <i aria-hidden="true" />
            <div>
              <b>
                {view.specimen.name}, {view.specimen.formula}
              </b>
              <span>{view.specimen.note}</span>
            </div>
          </div>
        )}
        <dl class="facts">
          {view.facts.map((f) => (
            <div key={f.label}>
              <dt>{f.label}</dt>
              <dd class={f.num ? 'num' : undefined}>{f.value}</dd>
            </div>
          ))}
        </dl>
        {view.extra}
      </div>
    </aside>
  );
}
