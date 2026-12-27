import type { BuildingTypeId, RecipeId, Skill } from '../data/buildings';
import type { WageLevel } from '../data/balance';
import type { GoodId } from '../data/goods';
import type { NodeId, ResearchId } from '../data/research';
import type { BeatId, HintCategory } from './story/beats';
import type { CompanionId, Priority } from './state';
import type { CompanyId } from './companies';
import type { HaulerKind, HaulRule } from './haul/haulers';
import type { Vec3 } from '../shared/vec3';

// Later tasks add members to these unions.
export type Command =
  | { t: 'foundCompany'; name: string; companionId: CompanionId }
  | { t: 'build'; plotId: number; type: BuildingTypeId; recipeId?: RecipeId }
  | { t: 'upgrade'; buildingId: number }
  | { t: 'demolish'; buildingId: number }
  | { t: 'setRecipe'; buildingId: number; recipeId: RecipeId }
  | { t: 'setPriority'; buildingId: number; priority: Priority }
  | { t: 'setWageLevel'; skill: Skill; level: WageLevel }
  | {
      t: 'assignWorker';
      workerId: number;
      buildingId: number | null;
      shift?: 0 | 1 | 2;
      lock: boolean;
    }
  | {
      t: 'placeOrder';
      goodId: GoodId;
      side: 'buy' | 'sell';
      kind: 'market' | 'limit' | 'standing';
      qtyKg: number;
      limitCents?: number;
      sectionId: number;
    }
  | { t: 'cancelOrder'; orderId: number }
  | { t: 'acceptContract'; contractId: number }
  | { t: 'deliverContract'; contractId: number; sectionId: number }
  | { t: 'abandonContract'; contractId: number }
  | { t: 'storyAck'; beatId: BeatId }
  | { t: 'setHintMute'; category: HintCategory; muted: boolean }
  | { t: 'cameraTaught'; panned?: boolean; zoomed?: boolean }
  | { t: 'takeLoan'; amountCents: number; months: 3 | 6 | 12 }
  | { t: 'repayLoan'; loanId: number; amountCents: number }
  | { t: 'drawCredit'; amountCents: number }
  | { t: 'repayCredit'; amountCents: number }
  | {
      t: 'placeShareOrder';
      target: CompanyId;
      side: 'buy' | 'sell';
      kind: 'market' | 'limit';
      qty: number;
      limitCents?: number;
    }
  | { t: 'cancelShareOrder'; orderId: number }
  | { t: 'issueShares'; qty: number }
  | { t: 'setDividendRatio'; ratio: number }
  | { t: 'openAuction'; sectionId: number }
  | { t: 'placeBid'; auctionId: number; amountCents: number }
  | { t: 'setProxy'; auctionId: number; ceilingCents: number | null }
  | { t: 'research' | 'queueResearch' | 'unqueueResearch'; nodeId: ResearchId }
  | { t: 'buyLicence'; nodeId: NodeId }
  | { t: 'train'; workerIds: number[]; to: 'level' | Skill }
  | { t: 'retrain'; from: Skill; to: Skill; count: number }
  | { t: 'cancelTraining'; workerId: number }
  | { t: 'buildHaulRoad'; from: number; to: number }
  | { t: 'buyHauler'; garageId: number; kind: HaulerKind }
  | { t: 'scrapHauler'; haulerId: number }
  | {
      t: 'setRoute';
      /** Null: a new route. */
      routeId: number | null;
      goodId: GoodId;
      from: number;
      to: number;
      rule: HaulRule;
    }
  | { t: 'deleteRoute'; routeId: number }
  | { t: 'assignHauler'; haulerId: number; routeId: number | null }
  | { t: 'buildRoad'; sectionId: number; from: Vec3; to: Vec3 }
  | { t: 'removeRoad'; sectionId: number; at: Vec3 }
  /** A stroke as the hand drew it: the simulation smooths and closes it. */
  | { t: 'dig'; sectionId: number; points: Vec3[] }
  | { t: 'fillIn'; digId: number }
  /** An empty list leads the belt straight again. */
  | { t: 'rerouteBelt'; beltId: number; waypoints: Vec3[] }
  | { t: 'buildDirectBelt'; buildingId: number; targetId: number }
  | { t: 'removeDirectBelt'; beltId: number };

export type CommandError =
  | 'ALREADY_FOUNDED'
  | 'NOT_FOUNDED'
  | 'INVALID_NAME'
  | 'COMPANION_UNAVAILABLE'
  | 'UNKNOWN_ID'
  | 'NOT_OWNED'
  | 'PLOT_OCCUPIED'
  | 'WRONG_PLOT_KIND'
  | 'NO_DEPOSIT_MATCH'
  | 'INSUFFICIENT_CASH'
  | 'INSUFFICIENT_MATERIALS'
  | 'NO_ROAD_ACCESS'
  | 'MAX_LEVEL'
  | 'INVALID_RECIPE'
  | 'BUSY'
  | 'CANNOT_DEMOLISH'
  | 'NO_OPEN_SLOT'
  | 'INSUFFICIENT_STOCK'
  | 'INVALID_ORDER'
  | 'STORAGE_FULL'
  | 'CONTRACT_LIMIT'
  | 'NOT_ACTIVE'
  | 'CREDIT_LIMIT'
  | 'NO_CREDIT'
  | 'INSUFFICIENT_SHARES'
  | 'ISSUE_LIMIT'
  | 'NOT_FOR_SALE'
  | 'BID_TOO_LOW'
  | 'AUCTION_CLOSED'
  | 'AUCTION_LIMIT'
  | 'LOW_REPUTATION'
  | 'NEEDS_RESEARCH'
  | 'ALREADY_DONE'
  | 'PATENTED'
  | 'QUEUE_FULL'
  | 'NO_LICENCE'
  | 'IN_TRAINING'
  | 'NO_TRAINING_CENTRE'
  | 'MAX_SKILL'
  | 'NOT_ADJACENT'
  | 'ROAD_EXISTS'
  | 'GARAGE_FULL'
  | 'INVALID_ROUTE'
  | 'OUTSIDE_SECTION'
  | 'ROAD_NOT_JOINED'
  | 'ROAD_IN_USE'
  | 'NO_ROAD_HERE'
  | 'NO_BELT_MATCH'
  | 'TOO_MANY_POINTS'
  | 'TOO_SHORT'
  | 'TOO_STEEP'
  | 'ON_ROAD'
  | 'ON_PLOT'
  | 'ON_TRENCH'
  | 'TRENCH_LIMIT'
  | 'DIGGING'
  | 'PLOT_IN_USE';

export type CommandResult = { ok: true } | { ok: false; error: CommandError };

export const OK: CommandResult = { ok: true };
export const fail = (error: CommandError): CommandResult => ({ ok: false, error });

const NAME_RULE = /^[\p{L}\p{N} '.&-]{3,32}$/u;

export function isValidCompanyName(name: string): boolean {
  return NAME_RULE.test(name.trim());
}
