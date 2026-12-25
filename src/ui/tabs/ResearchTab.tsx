import { ui } from '../../client/store';
import { ERROR_COPY } from '../../data/copy';
import {
  BRANCH_NAMES,
  BRANCHES,
  isRepeat,
  NODES,
  REPEATS,
  researchName,
  type Branch,
  type ResearchId,
} from '../../data/research';
import type { CompanyId } from '../../sim/companies';
import type { Command } from '../../sim/commands';
import { needsOf } from '../../sim/research/research';
import type { NodeView, ResearchView } from '../../sim/research/view';
import { ErrorText, useCommand } from '../components/command';
import { formatGameDuration, formatMoney, formatNumber } from '../format';
import { Icon } from '../icons';
import { activeTab } from '../shell/tabs';
import { nameOf } from './FinanceTab';
import {
  CHART_ROW,
  effectText,
  linksOf,
  listed,
  queueable,
  standing,
  stateText,
  TIER_ROWS,
} from './researchText';

type Run = (cmd: Command) => Promise<boolean>;

const pointsText = (n: NodeView) =>
  n.spent > 0
    ? `${formatNumber(Math.floor(n.spent))} of ${formatNumber(n.cost)} points`
    : `${formatNumber(n.cost)} points`;

function Bar({ node }: { node: NodeView }) {
  const pct = Math.floor((100 * node.spent) / node.cost);
  return (
    <div
      class="bar"
      role="progressbar"
      aria-label={`Progress of ${researchName(node.id)}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
    >
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

/** What the labs do now: the node in work, or what to do about an idle lab. */
function InWork({ r, run }: { r: ResearchView; run: Run }) {
  const node = r.nodes.find((n) => n.id === r.active);
  const rate = r.rpPerHour.plain + r.rpPerHour.patent;
  if (!node) {
    const kept = Math.floor(r.points + r.patentPoints);
    return (
      <div class="in-work">
        <h3>Nothing in work</h3>
        <p class="meta">
          {rate + kept > 0
            ? `Choose a node below${kept > 0 ? `: ${formatNumber(kept)} points wait` : ''}.`
            : 'Nodes cost points. Build a research lab to make them.'}
        </p>
      </div>
    );
  }
  const name = researchName(node.id);
  return (
    <div class="in-work">
      <h3>
        {name}
        <button
          type="button"
          class="drop"
          aria-label={`Stop work on ${name}`}
          onClick={() => void run({ t: 'unqueueResearch', nodeId: node.id })}
        >
          <Icon name="close" size={16} />
        </button>
      </h3>
      <Bar node={node} />
      <p class="meta num">
        {pointsText(node)}
        {r.hoursLeft === null
          ? '. No lab makes points now.'
          : `, ${formatGameDuration(r.hoursLeft * 60)} left`}
      </p>
    </div>
  );
}

function Queue({ r, run }: { r: ResearchView; run: Run }) {
  return (
    <ol class="queue" aria-label="Queue">
      {r.queue.length === 0 && <li class="empty">Nothing is queued.</li>}
      {r.queue.map((id) => (
        <li key={id} class="chip">
          {researchName(id)}
          <button
            type="button"
            class="drop"
            aria-label={`Take ${researchName(id)} off the queue`}
            onClick={() => void run({ t: 'unqueueResearch', nodeId: id })}
          >
            <Icon name="close" size={14} />
          </button>
        </li>
      ))}
    </ol>
  );
}

function Readings({ r }: { r: ResearchView }) {
  const { plain, patent } = r.rpPerHour;
  const rows: [string, string, string?][] = [
    [
      'Points an hour',
      formatNumber(plain + patent, 1),
      patent > 0 ? `${formatNumber(patent, 1)} from patent labs` : undefined,
    ],
    ['Points kept', formatNumber(Math.floor(r.points + r.patentPoints))],
    ['Patents held', formatNumber(r.patentsHeld)],
    ['Royalties paid', formatMoney(r.licencesPaidCents), 'a month'],
    ['Royalties earned', formatMoney(r.licenceIncomeCents), 'a month'],
  ];
  return (
    <dl class="readings">
      {rows.map(([label, value, note]) => (
        <div key={label}>
          <dt class="slot-label">{label}</dt>
          <dd class="slot-value num">{value}</dd>
          {note && <dd class="meta">{note}</dd>}
        </div>
      ))}
    </dl>
  );
}

interface Chart {
  r: ResearchView;
  run: Run;
  nameOf: (id: CompanyId) => string;
  has: Set<ResearchId>;
  offered: Set<ResearchId>;
}

function Actions({ node, chart }: { node: NodeView; chart: Chart }) {
  const { id, status, licence } = node;
  const { r, run, offered } = chart;
  const name = researchName(id);
  const now =
    status === 'available' || (status === 'queued' && needsOf(id).every((need) => owned(r, need)));
  return (
    <div class="node-actions">
      {now && (
        <button
          type="button"
          class="action small quiet"
          aria-label={`Research now: ${name}`}
          onClick={() => void run({ t: 'research', nodeId: id })}
        >
          Research now
        </button>
      )}
      {r.active !== null && offered.has(id) && (
        <button
          type="button"
          class="action small quiet"
          aria-label={`Queue: ${name}`}
          onClick={() => void run({ t: 'queueResearch', nodeId: id })}
        >
          Queue
        </button>
      )}
      {status === 'patented' && licence && !isRepeat(id) && (
        <button
          type="button"
          class="action small quiet"
          onClick={() => void run({ t: 'buyLicence', nodeId: id })}
        >
          License for <span class="money">{formatMoney(licence.upfrontCents)}</span>, then{' '}
          <span class="money">{formatMoney(licence.royaltyCents)}</span> a month
        </button>
      )}
      {status === 'patented' && node.patent?.holder === null && (
        <button
          type="button"
          class="action small quiet"
          aria-label={`See the auction of the patent on ${name}`}
          onClick={() => (activeTab.value = 'build')}
        >
          See the auction
        </button>
      )}
    </div>
  );
}

const owned = (r: ResearchView, id: ResearchId): boolean =>
  r.nodes.some((n) => n.id === id && (n.status === 'done' || n.status === 'licensed'));

function Node({ node, chart }: { node: NodeView; chart: Chart }) {
  const { id, status } = node;
  const { effects } = isRepeat(id) ? REPEATS[id] : NODES[id];
  const missing = needsOf(id).filter((need) => !chart.has.has(need));
  const settled = status === 'done' || status === 'licensed';
  return (
    <article
      class="node"
      data-testid={`node-${id}`}
      data-status={status}
      aria-label={researchName(id)}
      style={{ gridRow: CHART_ROW[id] + 1 }}
    >
      <h4>{researchName(id)}</h4>
      <p>{effectText(effects)}</p>
      <p class="meta">
        <span class="state">{stateText(node, chart.nameOf)}</span>
        {!settled && status !== 'patented' && `. ${pointsText(node)}`}
        {node.open && !settled && ', patent open'}
      </p>
      {status === 'locked' && missing.length > 0 && (
        <p class="meta">
          {isRepeat(id)
            ? 'Opens when the branch is complete.'
            : `Needs ${listed(missing.map(researchName))}.`}
        </p>
      )}
      {node.spent > 0 && <Bar node={node} />}
      <Actions node={node} chart={chart} />
    </article>
  );
}

function Column({ branch, chart }: { branch: Branch; chart: Chart }) {
  const { r } = chart;
  const links = linksOf(branch);
  const nodes = r.nodes.filter(
    ({ id }) => (isRepeat(id) ? REPEATS[id] : NODES[id]).branch === branch,
  );
  const lanes = 1 + Math.max(...links.map((l) => l.lane));
  return (
    <section
      aria-labelledby={`branch-${branch}`}
      style={{ gridColumn: BRANCHES.indexOf(branch) + 1, '--lanes': lanes }}
    >
      <h3 id={`branch-${branch}`}>{BRANCH_NAMES[branch]}</h3>
      {links.map((l) => (
        <i
          key={`${l.need}-${l.node}`}
          class="link"
          aria-hidden="true"
          data-met={owned(r, l.need)}
          style={{
            gridRow: `${CHART_ROW[l.need] + 1} / ${CHART_ROW[l.node] + 1}`,
            '--lane': l.lane,
          }}
        />
      ))}
      {nodes.map((n) => (
        <Node key={n.id} node={n} chart={chart} />
      ))}
    </section>
  );
}

/** The six branches as logged cores side by side, under what the labs do now. */
export function ResearchTab() {
  const { error, run } = useCommand();
  const snap = ui.value;
  const r = snap?.research;
  if (!snap || !r) return <p>{ERROR_COPY.NOT_FOUNDED}</p>;
  const chart = { r, run, nameOf: nameOf(snap), has: standing(r), offered: queueable(r) };
  return (
    <div class="research-tab" data-testid="research-tab">
      <div class="research-head">
        <InWork r={r} run={run} />
        <Readings r={r} />
      </div>
      <Queue r={r} run={run} />
      <ErrorText error={error} />
      <div
        class="chart"
        style={{ gridTemplateRows: `var(--branch-name) repeat(${TIER_ROWS.at(-1)}, auto)` }}
      >
        {TIER_ROWS.map((row) => (
          <i key={row} class="stratum" aria-hidden="true" style={{ gridRow: row + 1 }} />
        ))}
        {BRANCHES.map((b) => (
          <Column key={b} branch={b} chart={chart} />
        ))}
      </div>
    </div>
  );
}
