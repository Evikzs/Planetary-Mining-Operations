import { createCameraState, rotate, type GlobeCameraState } from '../render/camera/globeCamera';
import type { MapPick, RenderStats } from '../render/renderer';
import { fromLatLon, type Vec3 } from '../shared/vec3';
import type { Command, CommandResult } from '../sim/commands';
import type { UiSnapshot, WorldView } from '../sim/views';
import type { SimClient } from './simClient';
import { clock, gameRenderer, selection, ui, world } from './store';

/** Hooks for e2e tests and debugging; dev and e2e builds put them on window.__pmo. */
export interface TestApi {
  send(cmd: Command): Promise<CommandResult>;
  ui(): UiSnapshot | null;
  world(): WorldView | null;
  advanceRealMs(ms: number): void;
  /** Pauses game time, or starts it again from the same tick at the same speed. */
  freeze(on: boolean): void;
  renderStats(): RenderStats | null;
  camera(): GlobeCameraState | null;
  /** Degrees; heading clockwise from north. A heading of 0 locks north. */
  setCamera(lat: number, lon: number, alt: number, heading: number): void;
  /** Where a plot's pick sphere, or a point of the ground, shows on screen, in CSS pixels; null
   * when out of sight. */
  project(at: number | Vec3): { x: number; y: number } | null;
  /** Where a thing of the map shows on screen, in CSS pixels; null when out of sight. */
  locate(pick: MapPick): { x: number; y: number } | null;
  /** Selects as a click on the map would. */
  select(pick: MapPick | null): void;
}

declare global {
  interface Window {
    __pmo: TestApi;
  }
}

const rad = (deg: number): number => (deg * Math.PI) / 180;

export function installTestApi(client: SimClient): void {
  window.__pmo = {
    send: (cmd) => client.send(cmd),
    ui: () => ui.value,
    world: () => world.value,
    advanceRealMs: (ms) => client.post({ t: 'advanceRealMs', ms }),
    freeze: (on) => client.post({ t: 'setClock', paused: on, speed: clock.value.speed }),
    renderStats: () => gameRenderer.value?.stats() ?? null,
    camera: () => gameRenderer.value?.camera() ?? null,
    setCamera(lat, lon, alt, heading) {
      const s = createCameraState(fromLatLon(rad(lat), rad(lon)), alt);
      gameRenderer.value?.setCamera(heading ? rotate(s, rad(heading)) : s);
    },
    project(at) {
      if (typeof at !== 'number') return gameRenderer.value?.project(at) ?? null;
      const plot = world.value?.plots.find((p) => p.id === at);
      return (plot && gameRenderer.value?.project(plot.dir, 0.2)) ?? null;
    },
    locate: (pick) => gameRenderer.value?.screenBox(pick) ?? null,
    select(pick) {
      selection.value = pick;
    },
  };
}
