import { InstancedMesh, Matrix4, Vector3, type Material, type Object3D } from 'three';
import { HAUL } from '../../data/balance';
import { cruiseEase, industrialEase } from '../../shared/ease';
import { LUNA_RADIUS } from '../../shared/scale';
import type { Terrain } from '../../shared/terrain';
import { pointAt } from '../../shared/trips';
import { add, angleBetween, arc, cross, normalize, scale, type Vec3 } from '../../shared/vec3';
import type { MotionView, WorldView } from '../../sim/views';
import type { GlobeCameraState } from '../camera/globeCamera';
import { kitMaterial, type SceneUniforms } from './kit';
import { visibleLayers } from './lod';
import { haulerDroneGeometry, haulerRoverGeometry } from './models';
import { MoverLayer } from './moverLayer';

export type Haul = MotionView['hauls'][number];
type Kind = Haul['kind'];

/** The way of one trip, with the distance from the start to each point. */
interface Line {
  points: Vec3[];
  cum: number[];
}

/** Haulers stop this far from a hub's middle, clear of the depot, in world units. */
const APRON = 0.55;
/** Haulers that set out together drive this far apart: three places along the line. */
const GAP = 0.4;
/** Each keeps to the right, this far from the middle of the road. */
const LANE = 0.07;
/** Game minutes to get up to speed, and to climb. */
const RAMP = 4;
/** A drone's height over the ground: the tallest building has 1.2 units. */
const CRUISE = 1.6;

/** The line a hauler takes: along the haul roads between its hops, or straight for a drone. */
export function haulLine(
  { kind, hops }: Pick<Haul, 'kind' | 'hops'>,
  roads: WorldView['haulRoads'],
  hubs: ReadonlyMap<number, Vec3>,
): Line | null {
  const points: Vec3[] = [];
  if (kind === 'drone') {
    const [from, to] = [hubs.get(hops[0]!), hubs.get(hops.at(-1)!)];
    if (!from || !to) return null;
    points.push(...arc(from, to, LUNA_RADIUS, 1).points);
  } else {
    for (let i = 1; i < hops.length; i++) {
      const [from, to] = [hops[i - 1]!, hops[i]!];
      const road = roads.find((r) => r.a === Math.min(from, to) && r.b === Math.max(from, to));
      if (!road) return null;
      points.push(...(road.a === from ? road.points : [...road.points].reverse()));
    }
  }
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1]! + angleBetween(points[i - 1]!, points[i]!) * LUNA_RADIUS);
  }
  return { points, cum };
}

/** Where a hauler is on its line, the way it faces and its height over the ground. */
export function haulPose(
  { id, kind, departTick, arriveTick }: Haul,
  { points, cum }: Line,
  time: number,
): { dir: Vec3; heading: Vec3; lift: number } | null {
  if (time < departTick || time > arriveTick) return null;
  const minutes = arriveTick - departTick - HAUL.dwellMinutes;
  const since = Math.max(0, time - departTick - HAUL.dwellMinutes);
  const run = cum.at(-1)! - 2 * (APRON + GAP);
  const s = APRON + (id % 3) * GAP + run * cruiseEase(since / minutes, RAMP / minutes);
  const { pos, tangent } = pointAt(points, cum, s);
  const right = normalize(cross(tangent, pos));
  const dir = normalize(add(pos, scale(right, LANE / LUNA_RADIUS)));
  const climb = industrialEase(Math.min(since, minutes - since) / RAMP);
  return {
    dir,
    heading: normalize(cross(dir, right)),
    lift: kind === 'drone' ? CRUISE * climb : 0,
  };
}

/** Hauler rovers on the haul roads and cargo drones over the ground, everyone's. */
export class HaulLayer extends MoverLayer {
  private readonly geometry = { rover: haulerRoverGeometry(), drone: haulerDroneGeometry() };
  private readonly material: Material;
  private readonly mesh: Record<Kind, InstancedMesh>;
  private roads: WorldView['haulRoads'] = [];
  private hubs = new Map<number, Vec3>();
  private hauls: { haul: Haul; line: Line }[] = [];
  private readonly m = new Matrix4();
  private readonly fwd = new Vector3();
  private readonly up = new Vector3();
  private readonly side = new Vector3();

  constructor(
    private readonly parent: Object3D,
    private readonly terrain: Terrain,
    private readonly radius: number,
    u: SceneUniforms,
  ) {
    super();
    this.material = kitMaterial(u);
    this.mesh = { rover: this.make('rover', 16), drone: this.make('drone', 16) };
  }

  setWorld(w: WorldView): void {
    this.roads = w.haulRoads;
    this.hubs = new Map(w.plots.flatMap((p) => (p.kind === 'hub' ? [[p.sectionId, p.dir]] : [])));
  }

  setHauls(hauls: Haul[]): void {
    this.hauls = hauls.flatMap((haul) => {
      const line = haulLine(haul, this.roads, this.hubs);
      return line ? [{ haul, line }] : [];
    });
    for (const kind of ['rover', 'drone'] as const) {
      const old = this.mesh[kind];
      if (hauls.length <= old.instanceMatrix.count) continue;
      old.removeFromParent();
      old.dispose();
      this.mesh[kind] = this.make(kind, hauls.length * 2);
    }
  }

  update(gameTime: number, view: GlobeCameraState): void {
    const on = visibleLayers(view.altitude).hauls;
    const count = { rover: 0, drone: 0 };
    this.shown = 0;
    for (const { haul, line } of on ? this.hauls : []) {
      const pose = haulPose(haul, line, gameTime);
      if (!pose) continue;
      const r = this.radius + this.terrain.height(pose.dir) + 0.02 + pose.lift;
      const at = this.place(this.shown++, haul.id).set(...scale(pose.dir, r));
      this.fwd.set(...pose.heading);
      this.up.set(...pose.dir);
      this.side.crossVectors(this.fwd, this.up);
      this.m.makeBasis(this.fwd, this.up, this.side).setPosition(at);
      this.mesh[haul.kind].setMatrixAt(count[haul.kind]++, this.m);
    }
    for (const kind of ['rover', 'drone'] as const) {
      const mesh = this.mesh[kind];
      mesh.count = count[kind];
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const kind of ['rover', 'drone'] as const) {
      this.mesh[kind].removeFromParent();
      this.mesh[kind].dispose();
      this.geometry[kind].dispose();
    }
    this.material.dispose();
  }

  private make(kind: Kind, capacity: number): InstancedMesh {
    const mesh = new InstancedMesh(this.geometry[kind], this.material, capacity);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    this.parent.add(mesh);
    return mesh;
  }
}
