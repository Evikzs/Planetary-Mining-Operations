import type { Skill } from '../../data/buildings';
import type { CompanyId } from '../companies';

/** A worker's place in the training queue, or in a training centre. */
export interface Course {
  workerId: number;
  companyId: CompanyId;
  /** One level more, or a new skill. */
  to: 'level' | Skill;
  /** The centre teaching it; null while it waits for a seat. */
  centreId: number | null;
  hoursLeft: number;
  /** The fee is due once, when the course first starts. */
  paid: boolean;
}
