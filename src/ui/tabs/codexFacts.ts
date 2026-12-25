import { AUCTION } from '../../data/auctions';
import {
  CARE,
  HAUL,
  LAB_RP_PER_HOUR,
  LEVEL_PRODUCTIVITY,
  TRAINING,
  WAGE_CENTS_PER_DAY,
} from '../../data/balance';
import {
  BUILDINGS,
  RECIPES,
  SKILLS,
  type BuildingDef,
  type BuildingTypeId,
} from '../../data/buildings';
import { HAULER_NAMES, SKILL_NAME, SKILL_NAMES } from '../../data/copy';
import { GOODS, type GoodId } from '../../data/goods';
import { NODE_IDS, NODES, RESEARCH, TIER_RP } from '../../data/research';
import { loanRate, RATINGS } from '../../sim/finance/credit';
import { formatGameDuration, formatMoney, formatNumber } from '../format';

export interface Fact {
  label: string;
  value: string;
}

const BUILDABLE: BuildingTypeId[] = (Object.keys(BUILDINGS) as BuildingTypeId[]).filter(
  (id) => id !== 'depot' && id !== 'contractSite',
);
const names = (ids: BuildingTypeId[]): string[] => ids.map((id) => BUILDINGS[id].name);
const tonnes = (t: number): string => `${formatNumber(t, 0)} t`;
const price = ({ cents, materials }: BuildingDef['cost']): string =>
  [
    formatMoney(cents),
    ...(Object.keys(materials) as GoodId[]).map(
      (g) => `${tonnes(materials[g] ?? 0)} ${GOODS[g].name}`,
    ),
  ].join(', ');

function goodFacts(g: GoodId): Fact[] {
  const makers = BUILDABLE.filter(
    (id) =>
      (BUILDINGS[id].depositGoods as readonly GoodId[]).includes(g) ||
      BUILDINGS[id].recipes.some((r) => RECIPES[r]?.outputs[g]),
  );
  const users = names(
    BUILDABLE.filter((id) => BUILDINGS[id].recipes.some((r) => RECIPES[r]?.inputs[g])),
  );
  if (BUILDABLE.some((id) => BUILDINGS[id].cost.materials[g])) users.push('Construction');
  if (GOODS[g].necessity) users.push('Residents');
  return [
    { label: 'Base price', value: `${formatMoney(GOODS[g].basePriceCents)}/t` },
    { label: 'Made by', value: names(makers).join(', ') || 'Bought on the market' },
    { label: 'Used by', value: users.join(', ') || 'Sold on the market' },
  ];
}

function buildingFacts(id: BuildingTypeId): Fact[] {
  const b = BUILDINGS[id];
  const jobs = SKILLS.flatMap((s) => {
    const n = b.jobs[s];
    return n ? [`${n} ${(n === 1 ? SKILL_NAME[s] : SKILL_NAMES[s]).toLowerCase()}`] : [];
  });
  const facts: Fact[] = [{ label: 'Cost', value: price(b.cost) }];
  if (jobs.length) facts.push({ label: 'Jobs per shift', value: jobs.join(', ') });
  facts.push({ label: 'Power', value: `${b.powerKw > 0 ? '+' : '−'}${Math.abs(b.powerKw)} kW` });
  if (b.depositGoods.length) {
    facts.push({ label: 'Extracts', value: b.depositGoods.map((g) => GOODS[g].name).join(', ') });
  }
  if (b.recipes.length) {
    facts.push({ label: 'Recipes', value: b.recipes.map((r) => RECIPES[r]?.name).join(', ') });
  }
  if (b.housing) facts.push({ label: 'Houses', value: `${b.housing.capacity} people` });
  if (b.storageT) facts.push({ label: 'Storage', value: tonnes(b.storageT) });
  return facts;
}

const pointsADay = (lab: 'researchLab' | 'patentLab'): string =>
  `${formatNumber((LAB_RP_PER_HOUR[lab] ?? 0) * 24, 0)} points a day`;
const percent = (share: number): string => `${Math.round(share * 100)}%`;
const days = (n: number): string => formatGameDuration(n * 24 * 60);

/** Numbers a mechanic or concept runs on, read from the data so the text cannot drift from them. */
const RULE_FACTS: Record<string, () => Fact[]> = {
  'mech.auctions': () => [
    { label: 'Listing fee', value: formatMoney(AUCTION.listingFeeCents) },
    { label: 'Reserve', value: formatMoney(AUCTION.reserveCents) },
    { label: 'Runs for', value: formatGameDuration(AUCTION.durationTicks) },
  ],
  'mech.research': () => [
    {
      label: 'Points for a node',
      value: Object.entries(TIER_RP)
        .map(([tier, rp]) => `${tier === '1' ? 'Tier' : 'tier'} ${tier}: ${formatNumber(rp, 0)}`)
        .join(', '),
    },
    { label: 'Research lab', value: pointsADay('researchLab') },
    { label: 'Patent lab', value: pointsADay('patentLab') },
  ],
  'mech.patents': () => [
    {
      label: 'Can be patented',
      value: `${NODE_IDS.filter((id) => NODES[id].patentable).length} of ${NODE_IDS.length} nodes`,
    },
    { label: 'Runs for', value: days(RESEARCH.patentDays) },
  ],
  'mech.licences': () => [
    {
      label: 'Price',
      value: `${formatMoney(RESEARCH.licenceCentsPerRp)} for each point the node costs`,
    },
    { label: 'Royalty', value: `${percent(RESEARCH.royaltyShare)} of the price a month` },
    {
      label: 'Points for the holder',
      value: `1 for each ${formatMoney(RESEARCH.centsPerLicenceRp)}`,
    },
  ],
  'mech.haulers': () => [
    ...(['rover', 'drone'] as const).map((kind) => ({
      label: HAULER_NAMES[kind],
      value: `${price(HAUL[kind])}. Carries ${tonnes(HAUL[kind].kg / 1000)}.`,
    })),
    { label: 'Room in a garage', value: `${HAUL.perGarage}, and 1 more for each level` },
  ],
  'mech.skills': () => [
    {
      label: 'Wage a day',
      value: SKILLS.map((s, i) => {
        const name = i ? SKILL_NAME[s].toLowerCase() : SKILL_NAME[s];
        return `${name} ${formatMoney(WAGE_CENTS_PER_DAY[s])}`;
      }).join(', '),
    },
    { label: 'Levels', value: `1 to ${TRAINING.maxLevel}` },
    { label: 'Output', value: `+${percent(LEVEL_PRODUCTIVITY)} for each level above 1` },
  ],
  'mech.training': () => [
    {
      label: 'Next level',
      value: `${formatMoney(TRAINING.levelCents)} and ${days(TRAINING.levelDays)} for each level reached`,
    },
    {
      label: 'Another skill',
      value: `${formatMoney(TRAINING.retrainCents)}, ${days(TRAINING.retrainDays)}`,
    },
    { label: 'Seats in a centre', value: String(TRAINING.seats) },
  ],
  'mech.care': () => [
    { label: 'Needed past', value: `${CARE.freeResidents} people` },
    { label: 'A clinic serves', value: `${CARE.medical.serves} people` },
    { label: 'A recreation centre serves', value: `${CARE.recreation.serves} people` },
    {
      label: 'Morale at stake',
      value: `Medical care ${CARE.medical.morale}, recreation ${CARE.recreation.morale}`,
    },
  ],
  'concept.interest': () => [
    {
      label: 'Rate a month',
      value: RATINGS.flatMap((r) => {
        const rate = loanRate(r);
        return rate === null ? [] : [`${r} ${+(rate * 100).toFixed(1)}%`];
      }).join(', '),
    },
  ],
};

/**
 * The data table under a Codex entry: prices and trade for goods; cost, crew and work for
 * buildings; the numbers behind a rule.
 */
export function codexFacts(entryId: string): Fact[] {
  const [kind, id] = entryId.split('.');
  if (kind === 'good' && id && id in GOODS) return goodFacts(id as GoodId);
  if (kind === 'building' && id && BUILDABLE.includes(id as BuildingTypeId)) {
    return buildingFacts(id as BuildingTypeId);
  }
  return RULE_FACTS[entryId]?.() ?? [];
}
