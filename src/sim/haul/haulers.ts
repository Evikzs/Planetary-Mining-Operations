import type { GoodId } from '../../data/goods';
import type { CompanyId } from '../companies';

export type HaulerKind = 'rover' | 'drone';

/** A road between the hubs of two neighbouring sections; a and b are section ids, a < b. */
export interface HaulRoad {
  id: number;
  a: number;
  b: number;
  /** Construction progress, 0..1. */
  progress: number;
  workHours: number;
}

/** Keep so much at the target, or move everything above so much at the source. */
export interface HaulRule {
  kind: 'keep' | 'above';
  kg: number;
}

export interface HaulRoute {
  id: number;
  companyId: CompanyId;
  goodId: GoodId;
  /** Section ids of the source and the target depot. */
  from: number;
  to: number;
  rule: HaulRule;
  /** Delivered since the route was set. */
  movedKg: number;
}

/** One trip between two depots, loaded or empty. */
export interface HaulRun {
  /** The sections it passes, first and last included. */
  hops: number[];
  departTick: number;
  arriveTick: number;
  goodId: GoodId | null;
  kg: number;
}

export interface Hauler {
  id: number;
  kind: HaulerKind;
  garageId: number;
  routeId: number | null;
  /** The section whose hub it stands at, or left last. */
  at: number;
  run: HaulRun | null;
}
