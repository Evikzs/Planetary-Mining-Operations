import { effect } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { clickMap, mapTool, toolBack, toolPreview } from '../../client/mapTool';
import {
  cameraAltitude,
  compass,
  flyHome,
  gameRenderer,
  graphicsQuality,
  mapFilter,
  mapLevel,
  motion,
  reducedMotion,
  selection,
  simClient,
  systemReading,
  ui,
  viewMode,
  world,
} from '../../client/store';
import { heading, type GlobeCameraState } from '../../render/camera/globeCamera';
import { createRenderer } from '../../render/renderer';
import { LOCAL_MAX_ALT } from '../../shared/scale';
import type { DebugFlags } from '../../worker/protocol';
import { leaveTool } from './ToolBar';

// The founding camera: down to the hub from where the Moon was turning.
const HOME_ALTITUDE = 4;
const FLY_MS = 1200;
/** Where the last map's camera was, so a fresh canvas for the same world looks at the same spot. */
let kept: { seed: number; camera: GlobeCameraState } | null = null;

/**
 * The map. Its renderer starts once the world's seed is known. A new seed, or a new reduced-motion
 * or graphics choice, gets a fresh canvas: a disposed renderer leaves its canvas without a context.
 */
export function MapCanvas({ flags }: { flags: DebugFlags }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const seed = world.value?.seed;
  const reduced = reducedMotion.value;
  const quality = graphicsQuality.value;
  useEffect(() => {
    if (!canvas.current || seed === undefined) return;
    // The camera beat of the tutorial ends once the player has panned and zoomed.
    const taught = { panned: false, zoomed: false };
    const r = createRenderer(canvas.current, {
      seed,
      reducedMotion: reduced,
      quality,
      fixedPixelRatio: flags.freeze,
      onPick(pick, at) {
        if (!mapTool.value) {
          selection.value = pick;
          return;
        }
        const dir = r.ground(at.x, at.y);
        if (dir) void clickMap(dir);
      },
      // Right-click takes back a tool's last click, or lets go of the tool, or the selection.
      onCancel() {
        const tool = mapTool.value;
        const back = tool && toolBack(tool);
        if (back) mapTool.value = back;
        else if (tool) leaveTool();
        else selection.value = null;
      },
      onCamera(s) {
        const h = heading(s);
        const shown = compass.value;
        if (Math.abs(h - shown.heading) > 0.005 || s.lockNorth !== shown.lockNorth) {
          compass.value = { heading: h, lockNorth: s.lockNorth };
        }
        mapLevel.value = s.altitude >= LOCAL_MAX_ALT ? 'planetary' : 'local';
        // Three figures are enough for the gauge; finer steps would only re-render it.
        const alt = Number(s.altitude.toPrecision(3));
        if (alt !== cameraAltitude.value) cameraAltitude.value = alt;
      },
      onMode(mode) {
        viewMode.value = mode;
        // What was picked in one view is not in sight in the other, and tools work on the Moon.
        selection.value = null;
        mapTool.value = null;
      },
      onSystem: (gauge, au) => (systemReading.value = { gauge, au }),
      onGesture(kind) {
        if (taught[kind] || !ui.value?.company || !simClient.value) return;
        taught[kind] = true;
        void simClient.value.send({ t: 'cameraTaught', [kind]: true }).then((res) => {
          if (!res.ok) taught[kind] = false;
        });
      },
    });
    if (kept?.seed === seed) r.setCamera(kept.camera);
    gameRenderer.value = r;
    const stopWorld = effect(() => {
      if (world.value) r.setWorld(world.value);
    });
    const stopFilter = effect(() => r.setFilter(mapFilter.value));
    const stopTool = effect(() => {
      const [tool, w] = [mapTool.value, world.value];
      r.setTool(tool && w ? toolPreview(tool, w) : null);
    });
    const stopUi = effect(() => {
      if (ui.value) r.setUi(ui.value);
    });
    // The Moon turns behind the founding screen.
    const stopSpin = effect(() => {
      const snap = ui.value;
      r.setSpin(!!snap && !snap.company && !reduced);
    });
    const stopFly = effect(() => {
      const home = ui.value?.sections[0];
      const hub =
        home && world.value?.plots.find((p) => p.sectionId === home.id && p.kind === 'hub');
      if (!flyHome.value || !hub) return;
      flyHome.value = false;
      r.flyTo(hub.dir, HOME_ALTITUDE, reduced ? 0 : FLY_MS);
    });
    const stopMotion = effect(() => {
      const m = motion.value;
      if (!m) return;
      r.setMotion(m.view, m.anchorRealMs, m.clock.rate);
      r.freezeAt(m.clock.paused ? m.view.tick : null);
    });
    return () => {
      stopWorld();
      stopFilter();
      stopTool();
      stopUi();
      stopMotion();
      stopSpin();
      stopFly();
      kept = { seed, camera: r.camera() };
      viewMode.value = 'moon';
      r.dispose();
      gameRenderer.value = null;
    };
  }, [seed, flags, reduced, quality]);
  return (
    <canvas
      key={`${seed ?? 'none'}-${reduced}-${quality}`}
      ref={canvas}
      class={mapTool.value ? 'map tool' : 'map'}
      data-testid="map-canvas"
      aria-label="Map of your operations"
    />
  );
}
