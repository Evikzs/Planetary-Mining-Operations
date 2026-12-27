import { NARRATOR_LINES } from '../data/companions/narrator';
import { VETERAN_LINES } from '../data/companions/veteran';
import type { WageLevel } from '../data/balance';
import {
  BUILDINGS,
  perSkill,
  SKILLS,
  type BuildingTypeId,
  type RecipeId,
  type Skill,
} from '../data/buildings';
import { GOOD_IDS, type GoodId } from '../data/goods';
import { strokeLength } from '../shared/dig';
import type { Trip } from '../shared/trips';
import type { Vec3 } from '../shared/vec3';
import type { Alert } from './alerts';
import { directTargets, takers, type Belt } from './build/belts';
import { productionRateTph } from './build/production';
import { digDone } from './build/digs';
import { cityPlots } from './build/plots';
import { groundOf, sectionState, storageCapKg, toDir } from './build/sections';
import { formatGameDate, shiftAt } from './clock';
import { contractCents, type Contract } from './contracts/contracts';
import { totalKg, type Inventory } from './inventory';
import { balance } from './ledger';
import type { Order } from './market/orders';
import { housingCapacity } from './people/housing';
import type { HaulerKind, HaulRun } from './haul/haulers';
import { haulPoints } from './haul/roads';
import { haulageView, type HaulageView } from './haul/view';
import { presentCrew, slotsPerShift, staffing } from './people/jobs';
import { residentsServed } from './people/care';
import type { NeedsMet } from './people/needs';
import { trainingSeats, type Course } from './people/training';
import { indexOfId, SKILL_CODE, SKILL_OF, workerName } from './people/store';
import type { Building, BuildingStatus, Company, GameState, Priority } from './state';
import type { CompanyColour } from '../data/companies';
import {
  leadingBid,
  listingFeeCents,
  lotSection,
  minBidCents,
  type Auction,
  type Lot,
} from './auctions';
import {
  activeCompany,
  cashAccount,
  ownersByBuilding,
  PLAYER,
  playerCompany,
  type Archetype,
  type CompanyId,
  type CompanyState,
} from './companies';
import { assets, liabilities } from './finance/books';
import {
  borrowingRoomCents,
  creditLimitCents,
  loanRateFor,
  type Loan,
  type Rating,
} from './finance/credit';
import { listingOf, type Holding, type Listing, type ShareOrder } from './finance/shares';
import {
  balanceSheet,
  cashFlowStatement,
  incomeStatement,
  ratios,
  type BalanceSheet,
  type CashFlowStatement,
  type ClosedMonth,
  type IncomeStatement,
  type Ratios,
} from './finance/statements';
import type { NewsItem } from './news';
import { modifiersOf } from './research/modifiers';
import { labPoints } from './research/research';
import { researchView, type ResearchView } from './research/view';
import type { BeatId, HintCategory } from './story/beats';
import { currentLine } from './story/story';
import { worldOf } from './world/luna';
import type { PlotKind, RawGoodId } from './world/types';

/** What the renderer draws that changes only when the player builds or expands. */
export interface WorldView {
  version: number;
  seed: number;
  radius: number;
  sections: {
    id: number;
    center: Vec3;
    polygon: Vec3[];
    /** Null: the Lunar Authority's. */
    owner: CompanyId | null;
    onAuction: boolean;
  }[];
  plots: {
    id: number;
    sectionId: number;
    kind: PlotKind;
    dir: Vec3;
    deposit: { goodId: RawGoodId; richness: number } | null;
  }[];
  buildings: {
    id: number;
    plotId: number;
    type: BuildingTypeId;
    level: number;
    status: BuildingStatus;
    progress: number;
    owner: CompanyId | null;
  }[];
  roads: { id: number; sectionId: number; points: Vec3[] }[];
  /** Every company's roads between sections; a and b are the sections they join. */
  haulRoads: { id: number; a: number; b: number; points: Vec3[]; built: boolean }[];
  belts: { id: number; buildingId: number; points: Vec3[]; length: number }[];
  /** Every trench, on whoever's ground. `workMinutes` ends with those of the plot inside. */
  digs: {
    id: number;
    sectionId: number;
    points: Vec3[];
    closed: boolean;
    /** The middle of the plot it makes; null for a plain trench. */
    middle: Vec3 | null;
    length: number;
    kg: number;
    workMinutes: number;
    done: boolean;
  }[];
  clientAssets: { plotId: number; asset: string }[];
  contractSites: { contractId: number; plotId: number }[];
  companies: {
    id: CompanyId;
    name: string;
    colour: CompanyColour;
    status: CompanyState['status'];
  }[];
}

export interface CompanySummary {
  id: CompanyId;
  name: string;
  kind: CompanyState['kind'];
  archetype: Archetype | null;
  colour: CompanyColour;
  status: CompanyState['status'];
  sections: number;
  equityCents: number;
  rating: Rating;
}

/** The player's books, debts and dividend policy. */
export interface FinanceView {
  period: IncomeStatement;
  cashFlow: CashFlowStatement;
  balance: BalanceSheet;
  closed: ClosedMonth[];
  ratios: Ratios;
  rating: Rating;
  /** The monthly rate a new loan gets; null when nobody lends. */
  loanRate: number | null;
  loans: Loan[];
  creditDrawnCents: number;
  creditLimitCents: number;
  borrowingRoomCents: number;
  inDefault: boolean;
  dividendRatio: number;
}

export interface ListingView {
  companyId: CompanyId;
  priceCents: number;
  change24h: number;
  /** Hourly prices, latest 168 (a game week). */
  history: number[];
  outstanding: number;
  treasury: number;
  marketCapCents: number;
  pe: number | null;
}

export interface AuctionView {
  id: number;
  lot: Lot;
  /** The section the lot sells; null for a patent. */
  sectionId: number | null;
  status: Auction['status'];
  endTick: number;
  reserveCents: number;
  leader: CompanyId | null;
  leaderAmountCents: number | null;
  bids: number;
  myProxyCents: number | null;
  myMinBidCents: number | null;
  winner: CompanyId | null;
  priceCents: number | null;
}

/** Everything that moves: buses and the crates on each belt lane. */
export interface MotionView {
  tick: number;
  trips: Trip[];
  lanes: {
    beltId: number;
    lane: 'out' | 'in';
    transitTicks: number;
    batches: { enterTick: number; goodId: GoodId }[];
    jammed: boolean;
  }[];
  /** Haulers under way, everyone's. */
  hauls: ({ id: number; kind: HaulerKind } & HaulRun)[];
  /** Digs not finished; nobody works on one whose section has no owner. */
  digs: { id: number; minutes: number; working: boolean }[];
}

export interface UiSnapshot {
  tick: number;
  date: string;
  company: Company | null;
  cashCents: number;
  reputation: { group: number; luna: number };
  sections: {
    id: number;
    owned: boolean;
    powerSupplyKw: number;
    powerDemandKw: number;
    residents: number;
    housingCap: number;
    stockKg: Inventory;
    storageUsedKg: number;
    storageCapKg: number;
    needsMet: NeedsMet;
  }[];
  workforce: {
    total: number;
    employed: number;
    bySkill: Record<Skill, { total: number; employed: number }>;
  };
  buildings: {
    id: number;
    type: BuildingTypeId;
    level: number;
    status: BuildingStatus;
    progress: number;
    staffing: number;
    powerFactor: number;
    /** Workers' average morale; for housing, the residents'. */
    avgMorale: number;
    /** Per skill: workers on the current shift, slots per shift, and free slots over all three. */
    jobs: Partial<Record<Skill, { filled: number; slots: number; open: number }>>;
    input: Inventory;
    output: Inventory;
    outputTph: Partial<Record<GoodId, number>>;
    recipeId: RecipeId | null;
    priority: Priority;
    /** What a lab makes in points an hour, how many people a clinic or a recreation centre can
     * look after now, or the seats of a training centre; null for the rest. */
    service: number | null;
    /** Its belt to the depot, and those straight to other buildings. */
    belts: { id: number; targetId: number | null; waypoints: number }[];
    /** Buildings a new direct belt could feed. */
    beltTargets: number[];
  }[];
  market: {
    goodId: GoodId;
    lastCents: number;
    change24h: number;
    history: number[];
    volume24hKg: number;
  }[];
  orders: Order[];
  contracts: Contract[];
  /** Work sites of active contracts: per skill, slots per shift, workers assigned to each
   * shift, and those at work now. */
  sites: {
    contractId: number;
    /** The site's building, which workers are assigned to, and its section. */
    buildingId: number;
    sectionId: number;
    crew: Partial<
      Record<Skill, { slots: number; shifts: [number, number, number]; present: number }>
    >;
  }[];
  story: {
    line: { beatId: BeatId; speaker: string; lines: string[] } | null;
    codex: string[];
    muted: HintCategory[];
  };
  alerts: Alert[];
  wageLevel: CompanyState['wageLevel'];
  /** Seats in the player's training centres, the workers who have or want one, and the factor
   * on the fee and the time of a course. */
  training: { seats: number; taken: number; waiting: number; factor: number };
  haulage: HaulageView;
  companies: CompanySummary[];
  /** Null before founding. */
  finance: FinanceView | null;
  listings: ListingView[];
  /** The player's holdings, and every holder of more than 1% of the player's shares. */
  holdings: Holding[];
  shareOrders: ShareOrder[];
  /** Open lots, then the latest 10 closed. */
  auctions: AuctionView[];
  /** What the player pays to put a section up for auction. */
  listingFeeCents: number;
  /** Factor on the cost and time of the player's builds and upgrades. */
  buildFactor: number;
  news: NewsItem[];
  /** The player's labs and tree; null before founding. */
  research: ResearchView | null;
}

export type MoraleBand = 'lt25' | '25to50' | '50to75' | 'ge75';

export interface PeopleFilter {
  /** The home's section. */
  sectionId?: number;
  skill?: Skill;
  morale?: MoraleBand;
  workerId?: number;
  /** Only those with a course, in the order of the queue; no other filter goes with it. */
  training?: true;
}

export interface PeopleRow {
  id: number;
  name: string;
  skill: Skill;
  level: number;
  home: string;
  /** Section of the home; null for the homeless. */
  sectionId: number | null;
  job: string | null;
  jobId: number | null;
  shift: number;
  morale: number;
  locked: boolean;
  course: { to: Course['to']; hoursLeft: number; waiting: boolean } | null;
}

const isSite = (b: Building) => b.type === 'contractSite';

function serviceOf(state: GameState, b: Building): number | null {
  switch (b.type) {
    case 'researchLab':
    case 'patentLab':
      return labPoints(state, b);
    case 'clinic':
    case 'recreationCentre':
      return residentsServed(state, b);
    case 'trainingCentre':
      return trainingSeats(b);
    default:
      return null;
  }
}

/** Everything the world view shows except construction progress, as a comparable string. */
export function worldSignature(state: GameState): string {
  return JSON.stringify([
    state.sections.map((s) => [
      s.id,
      s.owner,
      s.roadNet?.polylines.length ?? 0,
      s.roadNet?.roadCells.length ?? 0,
    ]),
    state.auctions.filter((a) => a.status === 'open').map((a) => lotSection(a.lot)),
    state.companies.map((c) => c.status),
    state.buildings.map((b) => [
      b.id,
      b.type,
      b.level,
      b.status === 'constructing' || b.status === 'upgrading' ? b.status : 'built',
    ]),
    // A direct belt has a new id; a belt with a new line keeps its own.
    state.belts.length,
    state.belts.at(-1)?.id,
    state.belts.flatMap((b) => (b.waypoints ? [b.id, b.waypoints] : [])),
    state.haulRoads.map((r) => [r.id, r.progress === 1]),
    state.clientAssets.length,
    state.digs.map((d) => [d.id, digDone(d)]),
  ]);
}

export function buildWorldView(state: GameState, version: number): WorldView {
  const world = worldOf(state);
  const ownerOf = new Map(state.sections.map((s) => [s.id, s.owner]));
  const onAuction = new Set(
    state.auctions.filter((a) => a.status === 'open').map((a) => lotSection(a.lot)),
  );
  return {
    version,
    seed: state.seed,
    radius: world.radius,
    sections: world.sections.map((s) => ({
      id: s.id,
      center: s.center,
      polygon: s.polygon,
      owner: ownerOf.get(s.id) ?? null,
      onAuction: onAuction.has(s.id),
    })),
    plots: [...world.plots, ...cityPlots(state)].map((p) => ({
      id: p.id,
      sectionId: p.sectionId,
      kind: p.kind,
      dir: p.dir,
      deposit: p.deposit,
    })),
    buildings: state.buildings
      .filter((b) => !isSite(b))
      .map((b) => ({
        id: b.id,
        plotId: b.plotId,
        type: b.type,
        level: b.level,
        status: b.status,
        progress: b.progress,
        owner: ownerOf.get(b.sectionId) ?? null,
      })),
    roads: state.sections.flatMap(
      (s) =>
        s.roadNet?.polylines.map((l) => ({ id: l.id, sectionId: s.id, points: l.points })) ?? [],
    ),
    haulRoads: state.haulRoads.map(({ id, a, b, progress }) => ({
      id,
      a,
      b,
      points: haulPoints(state, a, b, id).points,
      built: progress === 1,
    })),
    belts: state.belts.map((b) => ({
      id: b.id,
      buildingId: b.buildingId,
      points: b.points,
      length: b.length,
    })),
    digs: state.digs.map((d) => {
      const ground = groundOf(state, d.sectionId);
      return {
        id: d.id,
        sectionId: d.sectionId,
        points: d.line.map((p) => toDir(ground, p)),
        closed: d.closed,
        middle: d.middle && toDir(ground, d.middle),
        length: strokeLength(d),
        kg: d.kg,
        workMinutes: d.workMinutes,
        done: digDone(d),
      };
    }),
    clientAssets: state.clientAssets.map((a) => ({ ...a })),
    contractSites: state.contracts
      .filter((c) => c.status === 'active' && c.plotId !== null)
      .map((c) => ({ contractId: c.id, plotId: c.plotId! })),
    companies: state.companies.map((c) => ({
      id: c.id,
      name: c.name,
      colour: c.colour,
      status: c.status,
    })),
  };
}

export function buildMotionView(state: GameState): MotionView {
  return {
    tick: state.tick,
    trips: state.trips.map((t) => ({
      ...structuredClone(t),
      stops: t.stops.map((stop) => ({
        ...structuredClone(stop),
        skills: stop.workerIds.map((id) => state.people.skill[indexOfId(state.people, id)] ?? 0),
      })),
    })),
    lanes: state.belts.flatMap((b) =>
      (['out', 'in'] as const).map((lane) => ({
        beltId: b.id,
        lane,
        transitTicks: b.transitTicks,
        batches: b[lane].batches.map((x) => ({ enterTick: x.enterTick, goodId: x.goodId })),
        jammed: b[lane].jammed,
      })),
    ),
    hauls: state.haulers.flatMap(({ id, kind, run }) =>
      run ? [{ id, kind, ...run, hops: [...run.hops] }] : [],
    ),
    digs: state.digs.flatMap((d) =>
      digDone(d)
        ? []
        : [{ id: d.id, minutes: d.minutes, working: !!sectionState(state, d.sectionId) }],
    ),
  };
}

const CHART_HOURS = 168;

function financeView(state: GameState, c: CompanyState): FinanceView {
  return {
    period: incomeStatement(c.books.period),
    cashFlow: cashFlowStatement(c.books.period),
    balance: balanceSheet(state, c.id),
    closed: structuredClone(c.books.closed),
    ratios: ratios(state, c.id),
    rating: c.credit.rating,
    loanRate: loanRateFor(state, c.id),
    loans: state.loans.filter((l) => l.companyId === c.id).map((l) => ({ ...l })),
    creditDrawnCents: c.credit.creditDrawnCents,
    creditLimitCents: creditLimitCents(state, c.id),
    borrowingRoomCents: borrowingRoomCents(state, c.id),
    inDefault: c.credit.default !== null,
    dividendRatio: listingOf(state, c.id)?.dividendRatio ?? 0,
  };
}

function listingView(state: GameState, l: Listing): ListingView {
  const h = l.history;
  return {
    companyId: l.companyId,
    priceCents: l.priceCents,
    change24h: h.length > 24 ? h[h.length - 1]! / h[h.length - 25]! - 1 : 0,
    history: h.slice(-CHART_HOURS),
    outstanding: l.outstanding,
    treasury: l.treasury,
    marketCapCents: l.priceCents * (l.outstanding - l.treasury),
    pe: ratios(state, l.companyId).pe,
  };
}

function auctionViews(state: GameState): AuctionView[] {
  const bidding = activeCompany(state, PLAYER) !== undefined;
  const open = state.auctions.filter((a) => a.status === 'open');
  const closed = state.auctions.filter((a) => a.status !== 'open').slice(-10);
  return [...open, ...closed].map((a) => {
    const lead = leadingBid(a);
    return {
      id: a.id,
      lot: { ...a.lot },
      sectionId: lotSection(a.lot),
      status: a.status,
      endTick: a.endTick,
      reserveCents: a.reserveCents,
      leader: lead?.companyId ?? null,
      leaderAmountCents: lead?.amountCents ?? null,
      bids: a.bids.length,
      myProxyCents: a.proxies.find((p) => p.companyId === PLAYER)?.ceilingCents ?? null,
      // A leader cannot bid against itself.
      myMinBidCents:
        a.status === 'open' && bidding && lead?.companyId !== PLAYER
          ? minBidCents(state, a, PLAYER)
          : null,
      winner: a.winner,
      priceCents: a.priceCents,
    };
  });
}

/** A contract the player holds, or an offer open to it. */
const seenByPlayer = (c: Contract) =>
  c.holder === PLAYER || (c.status === 'offered' && (c.tenderTo ?? PLAYER) === PLAYER);

export function buildUiSnapshot(state: GameState): UiSnapshot {
  const player = playerCompany(state);
  const p = state.people;
  const bySkill = perSkill(() => ({ total: 0, employed: 0 }));
  // Morale summed by workplace, and by home for housing; a home's count is its residents.
  const moraleSum = new Float64Array(state.nextId);
  const heads = new Uint32Array(state.nextId);
  // Workers by workplace, shift and skill.
  const shift = shiftAt(state.tick);
  const skills = SKILLS.length;
  const tally = new Uint32Array(state.nextId * 3 * skills);
  const slotOf = (buildingId: number, onShift: number, skillCode: number) =>
    (buildingId * 3 + onShift) * skills + skillCode;
  let employed = 0;
  let total = 0;
  // The player sees its own people, buildings, orders and contracts; rivals reach it as news.
  const owners = ownersByBuilding(state);
  for (let i = 0; i < p.count; i++) {
    if (owners.get(p.home[i]!) !== PLAYER) continue;
    total++;
    const skill = bySkill[SKILL_OF[p.skill[i]!]!];
    skill.total++;
    const morale = p.morale[i]!;
    const home = p.home[i]!;
    if (home >= 0) {
      moraleSum[home]! += morale;
      heads[home]!++;
    }
    const job = p.job[i]!;
    if (job < 0) continue;
    employed++;
    skill.employed++;
    moraleSum[job]! += morale;
    heads[job]!++;
    tally[slotOf(job, p.shift[i]!, p.skill[i]!)]!++;
  }
  const residents = new Map<number, number>();
  const housingCap = new Map<number, number>();
  for (const b of state.buildings) {
    const cap = housingCapacity(b);
    if (cap === 0) continue;
    housingCap.set(b.sectionId, (housingCap.get(b.sectionId) ?? 0) + cap);
    residents.set(b.sectionId, (residents.get(b.sectionId) ?? 0) + heads[b.id]!);
  }
  const factor = new Map(state.sections.map((s) => [s.id, s.power.factor]));
  const beltsOf = new Map(state.buildings.map((b): [number, Belt[]] => [b.id, []]));
  for (const belt of state.belts) beltsOf.get(belt.buildingId)!.push(belt);
  const by = takers(state);
  const crewOf = (b: Building): UiSnapshot['buildings'][number]['jobs'] => {
    const slots = slotsPerShift(state, b);
    const jobs: UiSnapshot['buildings'][number]['jobs'] = {};
    for (const skill of SKILLS) {
      const n = slots[skill];
      if (!n) continue;
      const on = (s: number) => tally[slotOf(b.id, s, SKILL_CODE[skill])]!;
      const open = Math.max(0, n - on(0)) + Math.max(0, n - on(1)) + Math.max(0, n - on(2));
      jobs[skill] = { filled: on(shift), slots: n, open };
    }
    return jobs;
  };
  return {
    tick: state.tick,
    date: formatGameDate(state.tick),
    company: player ? { name: player.name, companionId: player.companionId ?? 'veteran' } : null,
    cashCents: balance(state.ledger, cashAccount(PLAYER)),
    reputation: { ...(player?.reputation ?? { group: 0, luna: 0 }) },
    sections: state.sections
      .filter((s) => s.owner === PLAYER)
      .map((s) => ({
        id: s.id,
        owned: true,
        powerSupplyKw: s.power.supplyKw,
        powerDemandKw: s.power.demandKw,
        residents: residents.get(s.id) ?? 0,
        housingCap: housingCap.get(s.id) ?? 0,
        stockKg: { ...s.depot },
        storageUsedKg: totalKg(s.depot),
        storageCapKg: storageCapKg(state, s.id),
        needsMet: { ...s.needsMet },
      })),
    workforce: { total, employed, bySkill },
    buildings: state.buildings
      .filter((b) => !isSite(b) && owners.get(b.id) === PLAYER)
      .map((b) => {
        const belts = beltsOf.get(b.id)!;
        const outputTph = productionRateTph(state, b);
        return {
          id: b.id,
          type: b.type,
          level: b.level,
          status: b.status,
          progress: b.progress,
          staffing: staffing(state, b),
          powerFactor: factor.get(b.sectionId) ?? 1,
          avgMorale: heads[b.id] ? moraleSum[b.id]! / heads[b.id]! : 0,
          jobs: crewOf(b),
          input: { ...b.input },
          output: { ...b.output },
          outputTph,
          recipeId: b.recipeId,
          priority: b.priority,
          service: serviceOf(state, b),
          belts: belts.map(({ id, targetId, waypoints }) => ({
            id,
            targetId: targetId ?? null,
            waypoints: waypoints?.length ?? 0,
          })),
          beltTargets: directTargets(state, b, Object.keys(outputTph), by, belts),
        };
      }),
    market: GOOD_IDS.map((goodId) => {
      const m = state.market[goodId];
      const h = m.history;
      return {
        goodId,
        lastCents: m.lastCents,
        change24h: h.length > 24 ? h[h.length - 1]! / h[h.length - 25]! - 1 : 0,
        history: [...h],
        volume24hKg: Math.round(m.volume24hKg),
      };
    }),
    orders: state.orders.filter((o) => o.companyId === PLAYER).map((o) => ({ ...o })),
    contracts: state.contracts.filter(seenByPlayer).map((c) => ({
      ...structuredClone(c),
      // A finished contract keeps what it paid.
      rewardCents:
        c.status === 'offered' || c.status === 'active'
          ? contractCents(state, c, PLAYER)
          : c.rewardCents,
    })),
    sites: state.contracts
      .filter((c) => c.holder === PLAYER)
      .flatMap((c) => {
        const site =
          c.status === 'active' && state.buildings.find((b) => b.plotId === c.plotId && isSite(b));
        if (!site) return [];
        const at = presentCrew(state, site.id);
        const crew: UiSnapshot['sites'][number]['crew'] = {};
        for (const skill of SKILLS) {
          const n = slotsPerShift(state, site)[skill];
          const on = (s: number) => tally[slotOf(site.id, s, SKILL_CODE[skill])]!;
          if (n) crew[skill] = { slots: n, shifts: [on(0), on(1), on(2)], present: at[skill] };
        }
        return [{ contractId: c.id, buildingId: site.id, sectionId: site.sectionId, crew }];
      }),
    story: {
      line: currentLine(state, VETERAN_LINES, NARRATOR_LINES),
      codex: [...state.story.codex],
      muted: [...state.story.muted],
    },
    alerts: structuredClone(state.alerts),
    training: trainingView(state, owners),
    haulage: haulageView(state, PLAYER),
    wageLevel: {
      ...(player?.wageLevel ?? perSkill<WageLevel>(() => 'standard')),
    },
    companies: state.companies.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      archetype: c.archetype,
      colour: c.colour,
      status: c.status,
      sections: state.sections.filter((s) => s.owner === c.id).length,
      equityCents: assets(state, c.id).total - liabilities(state, c.id),
      rating: c.credit.rating,
    })),
    finance: player ? financeView(state, player) : null,
    listings: state.listings.map((l) => listingView(state, l)),
    holdings: state.holdings
      .filter(
        (h) =>
          h.holder === PLAYER ||
          (h.companyId === PLAYER &&
            h.shares > 0.01 * (listingOf(state, PLAYER)?.outstanding ?? Infinity)),
      )
      .map((h) => ({ ...h })),
    shareOrders: state.shareOrders.filter((o) => o.companyId === PLAYER).map((o) => ({ ...o })),
    auctions: auctionViews(state),
    listingFeeCents: listingFeeCents(state, PLAYER),
    buildFactor: modifiersOf(state, PLAYER).build,
    news: structuredClone(state.news),
    research: player ? researchView(state, PLAYER) : null,
  };
}

const label = (b: Building | undefined) => (b ? `${BUILDINGS[b.type].name} ${b.id}` : null);

const inBand = (morale: number, band: MoraleBand) =>
  band === 'lt25'
    ? morale < 25
    : band === '25to50'
      ? morale >= 25 && morale < 50
      : band === '50to75'
        ? morale >= 50 && morale < 75
        : morale >= 75;

function trainingView(state: GameState, owners: Map<number, CompanyId>): UiSnapshot['training'] {
  let seats = 0;
  for (const b of state.buildings) {
    if (b.type !== 'trainingCentre' || b.status === 'constructing') continue;
    if (owners.get(b.id) === PLAYER) seats += trainingSeats(b);
  }
  const mine = state.training.filter((c) => c.companyId === PLAYER);
  const waiting = mine.filter((c) => c.centreId === null).length;
  const factor = modifiersOf(state, PLAYER).training;
  return { seats, taken: mine.length - waiting, waiting, factor };
}

/** One page of the workforce, filtered by home section, skill, morale band or worker id. */
export function queryPeople(
  state: GameState,
  filter: PeopleFilter,
  offset: number,
  limit: number,
): { total: number; rows: PeopleRow[] } {
  const p = state.people;
  const byId = new Map(state.buildings.map((b) => [b.id, b]));
  const owners = ownersByBuilding(state);
  const matches = filter.training
    ? state.training
        .filter((c) => c.companyId === PLAYER)
        .map((c) => indexOfId(p, c.workerId))
        .filter((i) => i >= 0)
    : [];
  for (let i = 0; i < p.count && !filter.training; i++) {
    if (owners.get(p.home[i]!) !== PLAYER) continue;
    const home = byId.get(p.home[i]!);
    if (filter.sectionId !== undefined && home?.sectionId !== filter.sectionId) continue;
    if (filter.skill !== undefined && SKILL_OF[p.skill[i]!] !== filter.skill) continue;
    if (filter.morale !== undefined && !inBand(p.morale[i]!, filter.morale)) continue;
    if (filter.workerId !== undefined && p.id[i] !== filter.workerId) continue;
    matches.push(i);
  }
  const courses = new Map(
    state.training.map(({ workerId, to, hoursLeft, centreId }) => [
      workerId,
      { to, hoursLeft, waiting: centreId === null },
    ]),
  );
  const rows = matches.slice(offset, offset + limit).map((i) => ({
    id: p.id[i]!,
    name: workerName(p, i),
    skill: SKILL_OF[p.skill[i]!]!,
    level: p.level[i]!,
    home: label(byId.get(p.home[i]!)) ?? 'No home',
    sectionId: byId.get(p.home[i]!)?.sectionId ?? null,
    job: label(byId.get(p.job[i]!)),
    jobId: byId.has(p.job[i]!) ? p.job[i]! : null,
    shift: p.shift[i]!,
    morale: Math.round(p.morale[i]!),
    locked: p.locked[i] === 1,
    course: courses.get(p.id[i]!) ?? null,
  }));
  return { total: matches.length, rows };
}
