import {
  CARE,
  HAUL,
  levelOutput,
  MORALE,
  NEEDS_KG_PER_DAY,
  scaledCost,
  upgradeCost,
} from '../src/data/balance';
import { AUCTION } from '../src/data/auctions';
import {
  BUILDINGS,
  RECIPES,
  type BuildingDef,
  type BuildingTypeId,
  type RecipeId,
} from '../src/data/buildings';
import { MIN_LOAN_CENTS } from '../src/data/finance';
import { GOOD_IDS, GOODS, type GoodId } from '../src/data/goods';
import type { NodeId } from '../src/data/research';
import { lotSection, minBidCents } from '../src/sim/auctions';
import { nominalOutputTph } from '../src/sim/build/buffers';
import { plotOccupied } from '../src/sim/build/construction';
import type { Command } from '../src/sim/commands';
import { cashAccount, PLAYER, playerCompany, type CompanyId } from '../src/sim/companies';
import { maxActive } from '../src/sim/contracts/rewards';
import { applyCommand, createGame, step } from '../src/sim/engine';
import { assets, liabilities } from '../src/sim/finance/books';
import { loansOf } from '../src/sim/finance/credit';
import { haulRoadCost, roadBetween } from '../src/sim/haul/roads';
import { balance } from '../src/sim/ledger';
import { CARE_NEEDS } from '../src/sim/people/care';
import { housingCapacity, residentsBySection } from '../src/sim/people/housing';
import { jobsLacking, labourBySection, staffing } from '../src/sim/people/jobs';
import { targetMorale } from '../src/sim/people/morale';
import { ALL_MET } from '../src/sim/people/needs';
import { SKILL_OF } from '../src/sim/people/store';
import { modifiersOf } from '../src/sim/research/modifiers';
import { nodeStatus } from '../src/sim/research/research';
import { headroomCents, sectionValueCents } from '../src/sim/rivals/valuation';
import { busy, type Building, type GameState, type SectionState } from '../src/sim/state';
import { worldOf } from '../src/sim/world/luna';
import type { Plot, RawGoodId } from '../src/sim/world/types';

interface Plan {
  type: BuildingTypeId;
  deposit?: RawGoodId;
  recipeId?: RecipeId;
}

const BUILD_ORDER: Plan[] = [
  { type: 'mine', deposit: 'ilmenite' },
  { type: 'iceDrill', deposit: 'polarVolatiles' },
  { type: 'waterPlant' },
  { type: 'crewQuarters' },
  { type: 'smelter', recipeId: 'steel' },
  { type: 'researchLab' },
  { type: 'solarArray' },
  { type: 'hydroponicsFarm' },
  { type: 'chemicalRefinery', recipeId: 'fertiliser' },
  { type: 'habitatDome' },
  { type: 'solarArray' },
  { type: 'mine', deposit: 'anorthite' },
];
/** Land waits until this much of the build order stands. */
const BUILT_BEFORE_LAND = 5;
/** The shortest way to a patent, then what helps its own drills and smelter. */
const RESEARCH_ORDER: NodeId[] = ['X1', 'X4', 'P2', 'P1', 'S1', 'P3', 'L2', 'X3', 'P5', 'X6'];

const NEEDS: [GoodId, number][] = [
  ['oxygen', NEEDS_KG_PER_DAY.oxygen],
  ['potableWater', NEEDS_KG_PER_DAY.potableWater],
  ['hydroponicProduce', NEEDS_KG_PER_DAY.hydroponicProduce],
];
/** Raw ore kept to fill delivery contracts, in kg. */
const ORE_RESERVE = 150_000;
const RAW = new Set<GoodId>([
  'regolith',
  'ilmenite',
  'anorthite',
  'helium3',
  'kreep',
  'polarVolatiles',
]);
/** Buys never pay more than this many times the curve centre. */
const BUY_LIMIT = 2;
/** Cash kept back from building for wages, in cents. */
const CASH_FLOOR = 2_000_000;

/** Most sections the bot bids for. */
const MAX_SECTIONS = 4;
/** Cash a land bid leaves for wages and builds, in cents. */
const BID_RESERVE = 2_000_000;
const LOAN_STEP = 1_000_000;
/** Ratings good enough to borrow at, and the most debt per unit of equity. */
const BORROW_RATINGS = new Set(['AAA', 'AA', 'A', 'BBB']);
const MAX_DEBT_TO_EQUITY = 0.5;

const cash = (s: GameState) => balance(s.ledger, cashAccount(PLAYER));
const stock = (sec: SectionState, g: GoodId) => sec.depot[g] ?? 0;
const hasOrder = (s: GameState, g: GoodId, side: 'buy' | 'sell') =>
  s.orders.some((o) => o.companyId === PLAYER && o.goodId === g && o.side === side);
/** The bot sees only what is its own: rivals share the Moon. */
const mySections = (s: GameState) => s.sections.filter((x) => x.owner === PLAYER);
function myBuildings(s: GameState): Building[] {
  const ids = new Set(mySections(s).map((x) => x.id));
  return s.buildings.filter((b) => ids.has(b.sectionId));
}
const equityOf = (s: GameState, co: CompanyId) => assets(s, co).total - liabilities(s, co);
const buy = (s: GameState, g: GoodId, kg: number, sectionId: number): Command => ({
  t: 'placeOrder',
  goodId: g,
  side: 'buy',
  kind: 'limit',
  qtyKg: Math.ceil(kg),
  limitCents: Math.round(BUY_LIMIT * s.market[g].pRefCents),
  sectionId,
});

/** Index in BUILD_ORDER of the first planned building that does not stand yet. */
function planIndex(s: GameState): number {
  const plots = worldOf(s).plots;
  const used = new Set<number>();
  const mine = myBuildings(s);
  return BUILD_ORDER.findIndex((plan) => {
    const match = mine.find(
      (b) =>
        !used.has(b.id) &&
        b.type === plan.type &&
        (!plan.deposit || plots[b.plotId]?.deposit?.goodId === plan.deposit),
    );
    if (match) used.add(match.id);
    return !match;
  });
}

const hasJobs = (type: BuildingTypeId) => Object.keys(BUILDINGS[type].jobs).length > 0;

const freePlot = (s: GameState, sectionId: number, fits: (p: Plot) => boolean) =>
  worldOf(s).plots.find((p) => p.sectionId === sectionId && fits(p) && !plotOccupied(s, p.id));

/** A command once its cost is at hand; until then buys of the goods it lacks, or a loan. */
function pay(
  s: GameState,
  sec: SectionState,
  base: BuildingDef['cost'],
  cmd: Command,
  factor = modifiersOf(s, PLAYER).build,
): Command[] {
  const cost = scaledCost(base, factor);
  const missing = (Object.entries(cost.materials) as [GoodId, number][])
    .map(([g, t]) => [g, t * 1000 - stock(sec, g)] as const)
    .filter(([, kg]) => kg > 0);
  if (missing.length) {
    return missing
      .filter(([g]) => !hasOrder(s, g, 'buy'))
      .map(([g, kg]) => buy(s, g, Math.ceil(kg / 1000) * 1000, sec.id));
  }
  const short = cost.cents + CASH_FLOOR - cash(s);
  return short > 0 ? borrow(s, short) : [cmd];
}

/** One more building of a type in a section, or, with no free plot, its smallest one upgraded. */
function more(s: GameState, sec: SectionState, type: BuildingTypeId): Command[] {
  const def = BUILDINGS[type];
  const plot = freePlot(s, sec.id, (p) => p.kind === 'build');
  if (plot) return pay(s, sec, def.cost, { t: 'build', plotId: plot.id, type });
  const smallest = myBuildings(s)
    .filter((b) => b.sectionId === sec.id && b.type === type)
    .sort((a, b) => a.level - b.level || a.id - b.id)[0];
  if (!smallest) return [];
  return pay(s, sec, upgradeCost(def, smallest.level), { t: 'upgrade', buildingId: smallest.id });
}

/**
 * The next building. Homes come first when jobs want skills nobody brought and every bed is taken,
 * then a clinic and a recreation centre where a section has too many residents to do without;
 * otherwise the build order, but no new jobs nobody could take.
 */
function develop(s: GameState): Command[] {
  const mine = myBuildings(s);
  const labour = labourBySection(s);
  const residents = residentsBySection(s);
  let beds = 0;
  let open = 0;
  let worst: { sec: SectionState; lacking: number } | undefined;
  for (const sec of mySections(s)) {
    const lacking = jobsLacking(labour.get(sec.id)!);
    const here = mine.filter((b) => b.sectionId === sec.id);
    const free = here.reduce((n, b) => n + housingCapacity(b), 0) - (residents.get(sec.id) ?? 0);
    beds += free;
    open += lacking;
    // People work only in the section they live in.
    if (free <= 0 && lacking > (worst?.lacking ?? 0)) worst = { sec, lacking };
  }
  if (worst && !mine.some((b) => b.type === 'crewQuarters' && busy(b))) {
    const cmds = more(s, worst.sec, 'crewQuarters');
    if (cmds.length) return cmds;
  }
  for (const sec of mySections(s)) {
    if ((residents.get(sec.id) ?? 0) <= CARE.freeResidents) continue;
    const here = mine.filter((b) => b.sectionId === sec.id);
    const missing = CARE_NEEDS.map((need) => CARE[need].building).find(
      (type) => !here.some((b) => b.type === type),
    );
    const cmds = missing ? more(s, sec, missing) : [];
    if (cmds.length) return cmds;
  }
  const plan = BUILD_ORDER[planIndex(s)];
  if (!plan || (hasJobs(plan.type) && open > Math.max(0, beds))) return [];
  return build(s, plan);
}

function build(s: GameState, plan: Plan): Command[] {
  // Where people live first: the founding section, then the rest.
  const residents = residentsBySection(s);
  const owned = mySections(s).sort(
    (a, b) => (residents.get(b.id) ?? 0) - (residents.get(a.id) ?? 0),
  );
  const fits = (p: Plot) =>
    plan.deposit ? p.deposit?.goodId === plan.deposit : p.kind === 'build';
  for (const sec of owned) {
    const plot = freePlot(s, sec.id, fits);
    if (!plot) continue;
    const { type, recipeId } = plan;
    return pay(s, sec, BUILDINGS[type].cost, { t: 'build', plotId: plot.id, type, recipeId });
  }
  return [];
}

/** What a section keeps of a good it makes: two days of needs and inputs, and ore for contracts. */
function reserveKg(s: GameState, sec: SectionState, g: GoodId, residents: number): number {
  let kg = 0;
  for (const [need, perDay] of NEEDS) if (need === g) kg += 2 * perDay * residents;
  if (RAW.has(g)) kg += g === 'helium3' ? 300 : ORE_RESERVE;
  for (const b of s.buildings) {
    const input = b.sectionId === sec.id && b.recipeId ? RECIPES[b.recipeId].inputs[g] : undefined;
    if (input) kg += input * levelOutput(b.level) * 48 * 1000;
  }
  return kg;
}

/** Kg a day of what its people need and of refinery inputs that nothing makes or hauls there. */
function usedPerDay(s: GameState, sec: SectionState, people: number): Map<GoodId, number> {
  const used = new Map(NEEDS.map(([g, perDay]) => [g, perDay * people]));
  const here = s.buildings.filter((b) => b.sectionId === sec.id && b.status !== 'constructing');
  const made = new Set(here.flatMap((b) => Object.keys(nominalOutputTph(s, b))));
  for (const b of here) {
    const inputs = b.recipeId ? RECIPES[b.recipeId].inputs : {};
    for (const [g, t] of Object.entries(inputs) as [GoodId, number][]) {
      if (made.has(g) || s.haulRoutes.some((r) => r.goodId === g && r.to === sec.id)) continue;
      used.set(g, (used.get(g) ?? 0) + t * levelOutput(b.level) * 24_000);
    }
  }
  return used;
}

/** Keeps two days of what each section uses and sells the surplus of what it makes. */
function trade(s: GameState): Command[] {
  const cmds: Command[] = [];
  const residents = residentsBySection(s);
  for (const sec of mySections(s)) {
    const people = residents.get(sec.id) ?? 0;
    // At market, whatever it costs: a limit can leave a section dry.
    for (const [g, perDay] of usedPerDay(s, sec, people)) {
      const ordered = s.orders.some(
        (o) =>
          o.companyId === PLAYER && o.sectionId === sec.id && o.goodId === g && o.side === 'buy',
      );
      if (stock(sec, g) < 2 * perDay && !ordered) {
        cmds.push({
          t: 'placeOrder',
          goodId: g,
          side: 'buy',
          kind: 'market',
          qtyKg: Math.ceil(3 * perDay - stock(sec, g)),
          sectionId: sec.id,
        });
      }
    }
    for (const g of GOOD_IDS) {
      if (!s.stats.producedKg[g] || hasOrder(s, g, 'sell')) continue; // sells only what it makes
      const excess = stock(sec, g) - reserveKg(s, sec, g, people);
      // A quarter of the colony's hourly volume at most, to keep the price up.
      const most = Math.round(GOODS[g].npc.volumeTph * 250);
      const kg = Math.min(Math.floor(excess), most);
      if (kg >= Math.min(1000, most)) {
        cmds.push({
          t: 'placeOrder',
          goodId: g,
          side: 'sell',
          kind: 'market',
          qtyKg: kg,
          sectionId: sec.id,
        });
      }
    }
  }
  return cmds;
}

/** Takes ore deliveries the depots can fill now and hands the ore over. */
function contracts(s: GameState): Command[] {
  const cmds: Command[] = [];
  let active = s.contracts.filter((c) => c.status === 'active' && c.holder === PLAYER).length;
  for (const c of s.contracts) {
    const stage = c.stages[c.stageIndex];
    if (c.type !== 'oreDelivery' || stage?.kind !== 'deliver') continue;
    if (c.status === 'active' && c.holder !== PLAYER) continue;
    const [g, need] = Object.entries(stage.needKg)[0] as [GoodId, number];
    const left = need - (stage.doneKg[g] ?? 0);
    const source = mySections(s).sort((a, b) => stock(b, g) - stock(a, g))[0];
    if (!source || stock(source, g) <= 0) continue;
    if (c.status === 'offered') {
      if (stock(source, g) < left || active >= maxActive(playerCompany(s)!.reputation.luna))
        continue;
      cmds.push({ t: 'acceptContract', contractId: c.id });
      active++;
    } else if (c.status !== 'active') continue;
    cmds.push({ t: 'deliverContract', contractId: c.id, sectionId: source.id });
  }
  return cmds;
}

/**
 * Land by auction, once the base stands: a lot of its own on the best free neighbour (anorthite
 * first) and a proxy on any open lot next to its land, at most 1.5x ten days of the section's
 * deposits and never the cash it needs to keep going. One proxy at a time.
 */
function expand(s: GameState): Command[] {
  const sections = mySections(s);
  if (sections.length >= MAX_SECTIONS) return [];
  const i = planIndex(s);
  if (i >= 0 && i < BUILT_BEFORE_LAND) return [];
  const world = worldOf(s);
  const owned = new Set(s.sections.map((x) => x.id));
  const near = new Set(
    sections.flatMap((x) => world.sections[x.id]!.neighbors).filter((id) => !owned.has(id)),
  );
  const open = s.auctions.filter((a) => a.status === 'open');
  const cmds: Command[] = [];
  if (!open.some((a) => a.proxies.some((p) => p.companyId === PLAYER))) {
    const lot = open.find((a) => a.lot.kind === 'section' && near.has(a.lot.sectionId));
    if (lot?.lot.kind === 'section') {
      const ceiling = Math.floor(
        Math.min(
          1.5 * sectionValueCents(s, lot.lot.sectionId, AUCTION.valueHorizonDays),
          headroomCents(s, PLAYER) - BID_RESERVE,
        ),
      );
      if (ceiling >= minBidCents(s, lot, PLAYER)) {
        cmds.push({ t: 'setProxy', auctionId: lot.id, ceilingCents: ceiling });
      }
    }
  }
  if (!open.some((a) => a.openedBy === PLAYER)) {
    const free = [...near].filter((id) => !open.some((a) => lotSection(a.lot) === id));
    const anorthite = free.find((id) =>
      world.plots.some((p) => p.sectionId === id && p.deposit?.goodId === 'anorthite'),
    );
    const best = [...free].sort(
      (a, b) =>
        sectionValueCents(s, b, AUCTION.valueHorizonDays) -
          sectionValueCents(s, a, AUCTION.valueHorizonDays) || a - b,
    )[0];
    const sectionId = anorthite ?? best;
    if (sectionId !== undefined) cmds.push({ t: 'openAuction', sectionId });
  }
  return cmds;
}

/** A 6-month loan for a build that lacks cash, at a fair rating and modest debt. */
function borrow(s: GameState, shortCents: number): Command[] {
  const c = playerCompany(s)!;
  const equity = equityOf(s, PLAYER);
  const debt = loansOf(s, PLAYER) + c.credit.creditDrawnCents;
  if (!BORROW_RATINGS.has(c.credit.rating) || debt >= MAX_DEBT_TO_EQUITY * equity) return [];
  const amountCents = Math.max(MIN_LOAN_CENTS, Math.ceil(shortCents / LOAN_STEP) * LOAN_STEP);
  return [{ t: 'takeLoan', amountCents, months: 6 }];
}

/** Loans and the drawn credit line go back once cash is twice what they are. */
function repay(s: GameState): Command[] {
  const drawn = playerCompany(s)!.credit.creditDrawnCents;
  const cmds: Command[] = s.loans
    .filter((l) => l.companyId === PLAYER && cash(s) > 2 * l.principalCents)
    .map((l) => ({ t: 'repayLoan', loanId: l.id, amountCents: l.principalCents }));
  if (drawn > 0 && cash(s) > 2 * drawn) cmds.push({ t: 'repayCredit', amountCents: drawn });
  return cmds;
}

/**
 * Power is per section: one that browns out with all its arrays staffed gets another array there,
 * or, with no free plot, its smallest array upgraded. An array nobody staffs adds nothing.
 */
function power(s: GameState): Command[] {
  const mine = myBuildings(s);
  for (const sec of mySections(s)) {
    if (sec.power.factor >= 1) continue;
    const arrays = mine.filter((b) => b.sectionId === sec.id && b.type === 'solarArray');
    if (arrays.some((b) => b.status !== 'active' || staffing(s, b) < 1)) continue;
    return more(s, sec, 'solarArray');
  }
  return [];
}

/** Power comes first: arrays get their technicians before anything else does. */
function powerFirst(s: GameState): Command[] {
  return myBuildings(s)
    .filter((b) => b.type === 'solarArray' && b.priority !== 'high')
    .map((b) => ({ t: 'setPriority', buildingId: b.id, priority: 'high' }));
}

/** The next node of the research order; one that a rival has patented is left out. */
function research(s: GameState): Command[] {
  if (playerCompany(s)!.research.active !== null) return [];
  const nodeId = RESEARCH_ORDER.find((id) => nodeStatus(s, PLAYER, id) === 'available');
  return nodeId ? [{ t: 'research', nodeId }] : [];
}

/** Ore of its first section for a refinery next door: a haul road, a rover and a route. */
function haul(s: GameState): Command[] {
  const { sections, plots } = worldOf(s);
  const [home, ...others] = mySections(s);
  const next = home && others.find((x) => sections[home.id]!.neighbors.includes(x.id));
  if (!home || !next) return [];
  const mine = myBuildings(s).filter((b) => b.status !== 'constructing');
  const digs = (sec: SectionState, g: GoodId) =>
    mine.some((b) => b.sectionId === sec.id && plots[b.plotId]!.deposit?.goodId === g);
  const goodId = mine
    .filter((b) => b.sectionId === next.id && b.recipeId !== null)
    .flatMap((b) => Object.keys(RECIPES[b.recipeId!].inputs) as GoodId[])
    .find((g) => digs(home, g) && !digs(next, g));
  if (!goodId) return [];
  const road = roadBetween(s, home.id, next.id);
  if (!road) {
    const { cents, concreteKg } = haulRoadCost(s, PLAYER, home.id, next.id);
    const cost = { cents, materials: { sinteredConcrete: concreteKg / 1000 } };
    return pay(s, home, cost, { t: 'buildHaulRoad', from: home.id, to: next.id }, 1);
  }
  const garage = mine.find((b) => b.type === 'roverGarage');
  if (road.progress < 1 || !garage) return [];
  const hauler = s.haulers.find((h) => h.garageId === garage.id);
  if (!hauler) {
    return pay(s, home, HAUL.rover, { t: 'buyHauler', garageId: garage.id, kind: 'rover' }, 1);
  }
  const route = s.haulRoutes.find((r) => r.companyId === PLAYER);
  if (!route) {
    const rule = { kind: 'keep', kg: 2 * HAUL.rover.kg } as const;
    return [{ t: 'setRoute', routeId: null, goodId, from: home.id, to: next.id, rule }];
  }
  if (hauler.routeId !== null) return [];
  return [{ t: 'assignHauler', haulerId: hauler.id, routeId: route.id }];
}

/** One hour's decisions: build, power priority, research, haulage, contracts, trade, land. */
export function botDecide(s: GameState): Command[] {
  return [
    ...power(s),
    ...develop(s),
    ...powerFirst(s),
    ...research(s),
    ...haul(s),
    ...contracts(s),
    ...trade(s),
    ...expand(s),
    ...repay(s),
  ];
}

export interface BotResult {
  sections: number;
  activeSmelters: number;
  population: number;
  contractsCompleted: number;
  cashCents: number;
  /** Longest run of hours any of its sections spent with air or water under 90% met. */
  worstLifeSupportHours: number;
  /** Lots it won that a rival bid on too. */
  auctionsWonAgainstRivals: number;
  /** Equity at the end over equity at founding. */
  equityGrowth: number;
  activeRivals: number;
  rivalsWithoutSection: number;
  /** Each rival still trading: equity at the end over equity at founding. */
  rivalEquityGrowth: number[];
  nodesDone: number;
  patentsWon: number;
  /** Patents the rivals won between them. */
  rivalPatents: number;
  haulsDelivered: number;
  /** Strikes that a clinic and a recreation centre would have kept away. */
  careStrikes: number;
}

/** A crew that walked out would have stayed at work with full care where it lives. */
function careStrike(s: GameState, buildingId: number): boolean {
  const c = playerCompany(s)!;
  const p = s.people;
  let sum = 0;
  let n = 0;
  let short = false;
  for (let i = 0; i < p.count; i++) {
    if (p.job[i] !== buildingId) continue;
    const home = s.buildings.find((b) => b.id === p.home[i]);
    const met = s.sections.find((x) => x.id === home?.sectionId)?.needsMet ?? ALL_MET;
    short ||= met.medical < 1 || met.recreation < 1;
    sum +=
      modifiersOf(s, PLAYER).morale +
      targetMorale({
        housingQuality: (home && BUILDINGS[home.type].housing?.quality) ?? 0,
        met: { ...met, medical: 1, recreation: 1 },
        wage: c.wageLevel[SKILL_OF[p.skill[i]!]!],
        unpaid: c.payrollShortfall,
        commuteMin: p.commuteMin[i]!,
      });
    n++;
  }
  return short && sum / n >= MORALE.strikeBelow;
}

export function runBot(seed: number, hours: number): BotResult {
  const s = createGame(seed);
  applyCommand(s, { t: 'foundCompany', name: 'Selene Rock Co', companionId: 'veteran' });
  const founding = new Map(s.companies.map((c) => [c.id, equityOf(s, c.id)]));
  let completed = 0;
  let won = 0;
  let patentsWon = 0;
  let rivalPatents = 0;
  let hauls = 0;
  let careStrikes = 0;
  let worst = 0;
  const streak = new Map<number, number>();
  for (let h = 0; h < hours; h++) {
    for (const cmd of botDecide(s)) applyCommand(s, cmd);
    for (const e of step(s, { mode: 'coarse' })) {
      if (e.t === 'contractCompleted' && e.companyId === PLAYER) completed++;
      if (e.t === 'auctionWon' && e.companyId === PLAYER) {
        const a = s.auctions.find((x) => x.id === e.auctionId);
        if (a?.bids.some((b) => b.companyId !== PLAYER)) won++;
      }
      if (e.t === 'patentGranted') {
        if (e.companyId === PLAYER) patentsWon++;
        else rivalPatents++;
      }
      if (e.t === 'haulDelivered' && e.companyId === PLAYER) hauls++;
      if (e.t === 'strike' && e.companyId === PLAYER && careStrike(s, e.buildingId)) careStrikes++;
    }
    for (const sec of mySections(s)) {
      const short = sec.needsMet.air < 0.9 || sec.needsMet.water < 0.9;
      const run = short ? (streak.get(sec.id) ?? 0) + 1 : 0;
      streak.set(sec.id, run);
      worst = Math.max(worst, run);
    }
  }
  const homes = new Set(myBuildings(s).map((b) => b.id));
  let population = 0;
  for (let i = 0; i < s.people.count; i++) if (homes.has(s.people.home[i]!)) population++;
  const rivals = s.companies.filter((c) => c.kind === 'rival' && c.status === 'active');
  const growth = (co: CompanyId) => equityOf(s, co) / (founding.get(co) ?? equityOf(s, co));
  return {
    sections: mySections(s).length,
    activeSmelters: myBuildings(s).filter((b) => b.type === 'smelter' && b.status === 'active')
      .length,
    population,
    contractsCompleted: completed,
    cashCents: cash(s),
    worstLifeSupportHours: worst,
    auctionsWonAgainstRivals: won,
    equityGrowth: growth(PLAYER),
    activeRivals: rivals.length,
    rivalsWithoutSection: rivals.filter((c) => !s.sections.some((x) => x.owner === c.id)).length,
    rivalEquityGrowth: rivals.map((c) => growth(c.id)),
    nodesDone: playerCompany(s)!.research.done.length,
    patentsWon,
    rivalPatents,
    haulsDelivered: hauls,
    careStrikes,
  };
}
