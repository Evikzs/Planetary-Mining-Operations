import { useCallback, useState } from 'preact/hooks';
import { simClient, ui } from '../../client/store';
import { courseTerms, TRAINING } from '../../data/balance';
import { SKILLS, type Skill } from '../../data/buildings';
import { SKILL_NAME, SKILL_NAMES } from '../../data/copy';
import type { Course } from '../../sim/people/training';
import type { PeopleRow, UiSnapshot } from '../../sim/views';
import { formatGameDuration, formatMoney } from '../format';
import { Icon } from '../icons';
import { ErrorText, useCommand } from './command';
import { VirtualList } from './VirtualList';

type Aim = Course['to'];
type Learner = Pick<PeopleRow, 'skill' | 'level' | 'course'>;

const AIMS: Aim[] = ['level', ...SKILLS];
const QUEUE_ROW = 44;
const NO_CENTRE = 'Build a training centre to teach people.';

const span = (hours: number): string => formatGameDuration(hours * 60);

const canLearn = (w: Learner, to: Aim): boolean =>
  !w.course && (to === 'level' ? w.level < TRAINING.maxLevel : w.skill !== to);

/** The fee and the time of a course, for those of a selection who can take it. */
export function termsText(workers: Learner[], to: Aim, factor: number): string {
  const learners = workers.filter((w) => canLearn(w, to));
  if (!learners.length) return 'Nobody here can take this course now.';
  const terms = learners.map((w) => courseTerms(w.level, to, factor));
  const fee = formatMoney(terms.reduce((sum, t) => sum + t.cents, 0));
  const hours = terms.map((t) => t.hours);
  const [min, max] = [span(Math.min(...hours)), span(Math.max(...hours))];
  const some =
    learners.length < workers.length ? `${learners.length} of ${workers.length} can take it: ` : '';
  const price =
    learners.length === 1
      ? `${fee} and ${min}`
      : `${fee} in all, ${min === max ? min : `${min} to ${max}`} each`;
  const lost =
    to !== 'level' && learners.some((w) => w.level > 1) ? ' Retraining takes a level away.' : '';
  return `${some}${price} with a full staff.${lost}`;
}

/** 'Miner to level 2', 'Miner to scientist'. */
export const aimText = (w: Pick<PeopleRow, 'skill' | 'level'>, to: Aim): string =>
  `${SKILL_NAME[w.skill]} to ${to === 'level' ? `level ${w.level + 1}` : SKILL_NAME[to].toLowerCase()}`;

export const seatText = (c: NonNullable<PeopleRow['course']>): string =>
  c.waiting ? 'Waits for a seat' : `${span(c.hoursLeft)} left`;

function SkillOptions({ skills }: { skills: readonly Skill[] }) {
  return (
    <>
      {skills.map((s) => (
        <option key={s} value={s}>
          {SKILL_NAMES[s]}
        </option>
      ))}
    </>
  );
}

/** Sends the workers given on a course: a level more, or a new skill. */
export function Train(props: { workers: PeopleRow[]; onDone: () => void }) {
  const { workers, onDone } = props;
  const { error, run } = useCommand();
  const [picked, setPicked] = useState<Aim>('level');
  const training = ui.value?.training;
  if (!training?.seats) return <p class="meta">{NO_CENTRE}</p>;
  const [first] = workers;
  const same = workers.every((w) => w.skill === first?.skill) ? first?.skill : undefined;
  const to = picked === same ? 'level' : picked;
  return (
    <div class="train">
      <select
        aria-label="Course"
        value={to}
        onChange={(e) => setPicked(AIMS.find((a) => a === e.currentTarget.value) ?? 'level')}
      >
        <option value="level">Raise a level</option>
        {SKILLS.filter((s) => s !== same).map((s) => (
          <option key={s} value={s}>
            Retrain as {SKILL_NAME[s].toLowerCase()}
          </option>
        ))}
      </select>
      <button
        type="button"
        class="action small"
        disabled={!workers.some((w) => canLearn(w, to))}
        onClick={() =>
          void run({ t: 'train', workerIds: workers.map((w) => w.id), to }).then(
            (ok) => ok && onDone(),
          )
        }
      >
        Train
      </button>
      <p class="meta">{termsText(workers, to, training.factor)}</p>
      <ErrorText error={error} />
    </div>
  );
}

/** 'Retrain 5 miners to scientists': the rules choose who goes. */
function Retrain({ snap, onDone }: { snap: UiSnapshot; onDone: () => void }) {
  const { error, run } = useCommand();
  const [count, setCount] = useState('1');
  const [from, setFrom] = useState<Skill>('miner');
  const [to, setTo] = useState<Skill>('scientist');
  const targets = SKILLS.filter((s) => s !== from);
  const aim = to === from ? targets[0]! : to;
  const { cents, hours } = courseTerms(1, aim, snap.training.factor);
  const skillOf = (value: string) => SKILLS.find((s) => s === value)!;
  return (
    <form
      class="train retrain"
      onSubmit={(e) => {
        e.preventDefault();
        void run({ t: 'retrain', from, to: aim, count: Number(count) }).then(
          (ok) => ok && onDone(),
        );
      }}
    >
      <label for="retrain-count">Retrain</label>
      <input
        id="retrain-count"
        type="number"
        min={1}
        max={snap.workforce.bySkill[from].total}
        required
        value={count}
        onInput={(e) => setCount(e.currentTarget.value)}
      />
      <select
        aria-label="From skill"
        value={from}
        onChange={(e) => setFrom(skillOf(e.currentTarget.value))}
      >
        <SkillOptions skills={SKILLS} />
      </select>
      <span>to</span>
      <select
        aria-label="To skill"
        value={aim}
        onChange={(e) => setTo(skillOf(e.currentTarget.value))}
      >
        <SkillOptions skills={targets} />
      </select>
      <button type="submit" class="action small quiet">
        Retrain
      </button>
      <p class="meta">
        {formatMoney(cents)} and {span(hours)} each with a full staff. Those without a job go first.
        Everyone above level 1 loses a level.
      </p>
      <ErrorText error={error} />
    </form>
  );
}

function Queue({
  snap,
  version,
  onDone,
}: {
  snap: UiSnapshot;
  version: number;
  onDone: () => void;
}) {
  const { error, run } = useCommand();
  const total = snap.training.taken + snap.training.waiting;
  const hour = Math.floor(snap.tick / 60);
  const fetchPage = useCallback(
    async (offset: number, limit: number): Promise<PeopleRow[]> =>
      (await simClient.value?.queryPeople({ training: true }, offset, limit))?.rows ?? [],
    [version, total, hour],
  );
  if (!total) return <p class="empty">Nobody is in training.</p>;
  return (
    <>
      <div class="queue-list" style={{ height: `${Math.min(total, 4) * QUEUE_ROW}px` }}>
        <VirtualList
          label="Training queue"
          rowHeight={QUEUE_ROW}
          total={total}
          fetchPage={fetchPage}
          renderRow={(row: PeopleRow) => (
            <div class="queue-row">
              <span>
                {row.name}
                <span class="meta">{row.course && aimText(row, row.course.to)}</span>
              </span>
              <span class="num">{row.course && seatText(row.course)}</span>
              <button
                type="button"
                class="drop"
                aria-label={`Cancel the course of ${row.name}`}
                onClick={() =>
                  void run({ t: 'cancelTraining', workerId: row.id }).then((ok) => ok && onDone())
                }
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          )}
        />
      </div>
      <p class="meta">
        The fee is due when a course starts. A cancelled course does not pay it back.
      </p>
      <ErrorText error={error} />
    </>
  );
}

/** The company's training: seats, retraining by numbers, and the queue. */
export function TrainingBlock(props: { snap: UiSnapshot; version: number; onDone: () => void }) {
  const { seats, taken, waiting } = props.snap.training;
  return (
    <details class="fold" name="people">
      <summary>
        Training
        {seats > 0 && (
          <span class="meta num">
            {taken} of {seats} seats{waiting > 0 && `, ${waiting} wait`}
          </span>
        )}
      </summary>
      {seats === 0 ? (
        <p class="meta">{NO_CENTRE}</p>
      ) : (
        <>
          <Retrain snap={props.snap} onDone={props.onDone} />
          <Queue {...props} />
        </>
      )}
    </details>
  );
}
