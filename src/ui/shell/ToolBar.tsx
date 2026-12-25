import { useEffect } from 'preact/hooks';
import { mapTool, roadTool, toolAction, type MapTool } from '../../client/mapTool';
import { gameRenderer, reducedMotion, simClient, world } from '../../client/store';
import { MAX_WAYPOINTS } from '../../data/balance';
import { ERROR_COPY } from '../../data/copy';
import { LOCAL_MAX_ALT, LUNA_RADIUS } from '../../shared/scale';
import { angleBetween } from '../../shared/vec3';
import type { Command } from '../../sim/commands';
import { GRID_CELL, REACH } from '../../sim/world/roads';
import { formatMoney } from '../format';
import { groundDistance } from './DepthGauge';
import { activeTab, type TabId } from './tabs';

/** From here most of a section's roads fit on the screen. */
const VIEW_ALTITUDE = 16;
const FLY_MS = 900;

/** The tab that made room for the tool; it comes back after. */
let before: TabId | null = null;

/** Puts a tool in the player's hand: the panels make room, and the map shows the place. */
export function startTool(tool: MapTool): void {
  before = activeTab.value;
  activeTab.value = null;
  mapTool.value = tool;
  const hub = world.value?.plots.find((p) => p.sectionId === tool.sectionId && p.kind === 'hub');
  const r = gameRenderer.value;
  if (!hub || !r) return;
  const { pos, altitude } = r.camera();
  const near = angleBetween(pos, hub.dir) * LUNA_RADIUS < REACH && altitude < LOCAL_MAX_ALT;
  if (!near) r.flyTo(hub.dir, VIEW_ALTITUDE, reducedMotion.value ? 0 : FLY_MS);
}

export function leaveTool(): void {
  mapTool.value = null;
  activeTab.value = before;
}

/** Carries out what the tool shows. The road tool then starts afresh; the belt tool is done. */
async function act(tool: MapTool, cmd: Command): Promise<void> {
  const result = await simClient.value?.send(cmd);
  if (!result || mapTool.value !== tool) return;
  if (!result.ok) mapTool.value = { ...tool, error: result.error };
  else if (tool.kind === 'road') mapTool.value = roadTool(tool.sectionId);
  else leaveTool();
}

/** '1 point', '3 points'. */
export const pointsText = (n: number): string => `${n} ${n === 1 ? 'point' : 'points'}`;

/** What the next click does, or why the last one did nothing. */
export function toolText(tool: MapTool): string {
  if (tool.error) return ERROR_COPY[tool.error];
  if (tool.kind === 'reroute') {
    const n = tool.waypoints.length;
    if (n === 0) {
      const next = `Click up to ${pointsText(MAX_WAYPOINTS)} for the belt to pass.`;
      return tool.bent ? `${next} With none, it runs straight.` : next;
    }
    const passes = `The belt passes ${pointsText(n)}.`;
    return n < MAX_WAYPOINTS
      ? `${passes} Click the next one, or re-route it.`
      : `${passes} It can take no more.`;
  }
  const { from, stretch, to, plan } = tool;
  if (plan) {
    const length = groundDistance(plan.cells * GRID_CELL);
    return `${length} of new road for ${formatMoney(plan.cents)}. Click elsewhere to move its end.`;
  }
  if (!from) return 'Click where a road starts. To remove a road, click it.';
  return stretch && !to
    ? 'Remove this stretch, or click where a new road ends.'
    : 'Click where the road ends.';
}

/** Over the map while a tool runs: its name, the next step and what it can do now. */
export function ToolBar() {
  const tool = mapTool.value;
  const tab = activeTab.value;
  // Whatever opens a panel takes the player from the map: the tool goes.
  useEffect(() => {
    if (tab) mapTool.value = null;
  }, [tab]);
  if (!tool) return null;
  const action = toolAction(tool);
  const title = tool.kind === 'road' ? 'Edit roads' : 'Re-route belt';
  return (
    <section class="tool-bar card" data-testid="tool-bar" aria-label={title}>
      <div>
        <h2>{title}</h2>
        <p class={tool.error ? 'error' : undefined} aria-live="polite">
          {toolText(tool)}
        </p>
        <p class="meta">Right-click takes back a click. Esc puts the tool down.</p>
      </div>
      {action && (
        <button type="button" class="action" onClick={() => void act(tool, action.cmd)}>
          {action.verb}
        </button>
      )}
      <button type="button" class="action quiet" onClick={leaveTool}>
        {tool.kind === 'road' ? 'Done' : 'Cancel'}
      </button>
    </section>
  );
}
