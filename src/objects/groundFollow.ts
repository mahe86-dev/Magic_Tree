import * as THREE from 'three';
import { getSurfaceHeight, type GroundClearing, type GroundShape } from '../environment/GroundClearing';
import type { HeightAt } from '../environment/TerrainMap';
import { WATER_LEVEL } from '../environment/WaterMap';
import { noise2D } from '../utils/rng';
import { getAttachedGroups, moveAttachedGroups, readScale } from './objectPose';
import type { SceneObjectManager } from './ObjectRegistry';
import { findPlantsOnStone } from './stonePlants';
import type { SurfaceSpot } from './treeAttachment';
import type { PlacedObjectInstance, SceneObjectPlugin } from './types';

type ObjectData = Record<string, unknown>;
type Spot = Pick<SurfaceSpot, 'x' | 'y' | 'z'> & Partial<SurfaceSpot>;

/** Höher über dem Boden wächst etwas am Baum oder auf einem Stein */
const MAX_HEIGHT_ON_GROUND = 0.3;
/** Höher als jeder Stein: Dort rankt Efeu am Baum */
const MAX_HEIGHT_ON_STONE = 3;
/** So weit darf der Boden am Rand eines Objekts abfallen, ohne dass es sichtbar in der Luft hängt */
const MAX_GAP = 0.12;
/** Steine stecken etwas im Boden, Tiere stehen knapp darauf: Mehr Versatz ist nie gewollt */
const MAX_LIFT = 0.1;
/** So viel schaut von einem Stein im Wasser mindestens heraus, damit er als Trittstein zu sehen ist */
const STONE_ABOVE_WATER = 0.2;

/** Der Boden mit seinen Gewässern, soweit ihn Objekte brauchen */
export type ObjectGround = GroundShape & Pick<GroundClearing, 'getNormalAt' | 'findShore'>;

const ANIMAL_RADIUS: Record<string, number> = { fawn: 0.22, doe: 0.35, stag: 0.4, badger: 0.22 };

/** Halbmesser der Fläche, mit der ein einzelnes Objekt auf dem Boden steht */
export function getStandRadius(pluginId: string, data: ObjectData): number {
  const size =
    data.radiusX !== undefined
      ? (Number(data.radiusX) + Number(data.radiusZ)) / 2
      : Number(data.moundRadius ?? ANIMAL_RADIUS[pluginId] ?? 0);
  return (Number.isFinite(size) ? size : 0) * (readScale(data) ?? 1);
}

/** Höhe, auf der ein Objekt steht. Am Hang rückt es so tief, dass auch seine Talseite aufliegt. */
export function getStandHeight(heightAt: HeightAt, x: number, z: number, radius: number): number {
  const center = heightAt(x, z);
  if (radius < 0.1) return center;
  let lowest = center;
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    lowest = Math.min(lowest, heightAt(x + Math.cos(angle) * radius, z + Math.sin(angle) * radius));
  }
  return Math.min(center, lowest + MAX_GAP);
}

/** Wie `getStandHeight`, nur dass Steine im Wasser so hoch liegen, dass sie noch herausschauen */
export function getPlaceHeight(
  ground: GroundShape,
  pluginId: string,
  data: ObjectData,
  x: number,
  z: number
): number {
  const height = getStandHeight((px, pz) => ground.getHeightAt(px, pz), x, z, getStandRadius(pluginId, data));
  if (data.radiusY === undefined || !ground.isWater(x, z)) return height;
  // Je nach Gestein ist die Kuppe etwas höher, aber nie niedriger
  const top = Number(data.radiusY) * 1.09 * (readScale(data) ?? 1);
  return Math.max(height, WATER_LEVEL + STONE_ABOVE_WATER - top);
}

/**
 * Höhe für ein Tier, das mitten auf einer gezogenen Linie steht. Der Mittelwert aus Anfang und Ende
 * (`point.y`) ginge über einen Hügel hinweg durch die Luft oder durch den Boden.
 */
export function getHeightOnStroke(
  pluginId: string,
  point: THREE.Vector3,
  heightAt?: HeightAt,
  data: ObjectData = {}
): number {
  return heightAt ? getStandHeight(heightAt, point.x, point.z, getStandRadius(pluginId, data)) : point.y;
}

/**
 * Setzt ein Pflänzchen, das etwas neben seinem Platz wächst, dort auf den Boden.
 * Am Hang stünde es sonst in der Luft oder im Boden.
 */
export function settleBesideSpot(
  object: THREE.Object3D,
  spot: { x: number; y: number; z: number },
  heightAt?: HeightAt
): void {
  const ground = heightAt?.(spot.x, spot.z);
  if (ground === undefined || Math.abs(spot.y - ground) > MAX_HEIGHT_ON_GROUND) return;
  object.position.y += heightAt!(object.position.x, object.position.z) - ground;
}

/** Platz am Ufer für ein Pflänzchen im Wasser, mal dichter, mal weiter weg, damit keine Perlenkette entsteht */
export function scatterAshore(
  ground: Pick<ObjectGround, 'findShore'>,
  { x, z }: { x: number; z: number }
): { x: number; z: number } {
  return ground.findShore(x, z, 0.2 + noise2D(x * 1.7, z * 1.7) * 0.7);
}

/** Einzelne Tiere weichen dem Wasser aus, Steine bleiben darin liegen */
const canMoveAshore = ({ data }: PlacedObjectInstance, plugin: SceneObjectPlugin | undefined): boolean =>
  plugin?.movement === 'ground' && plugin.category !== 'stones' && !Array.isArray(data.spots);

/** Platz, den auch ein kleines Tier für sich braucht */
const MIN_ELBOW_ROOM = 0.22;

/** Prüft, ob an einer Stelle kein Stein und kein anderes Tier im Weg ist. `moved`: bereits versetzte Objekte */
function createFreeSpotTest(
  objects: SceneObjectManager,
  inst: PlacedObjectInstance,
  moved?: ReadonlyMap<PlacedObjectInstance, ObjectData>
): (x: number, z: number) => boolean {
  const getRoom = (pluginId: string, data: ObjectData): number =>
    Math.max(MIN_ELBOW_ROOM, getStandRadius(pluginId, data));
  const own = getRoom(inst.pluginId, inst.data);
  const others = objects
    .getAll()
    .filter(
      (other) =>
        other !== inst &&
        !Array.isArray(other.data.spots) &&
        objects.registry.get(other.pluginId)?.movement === 'ground'
    )
    .map((other) => {
      const data = moved?.get(other) ?? other.data;
      return { x: Number(data.x), z: Number(data.z), room: getRoom(other.pluginId, data) * 1.15 + own };
    });
  return (x, z) => others.every((other) => Math.hypot(other.x - x, other.z - z) > other.room);
}

/** Daten für den Platz am Ufer, wenn ein einzelnes Objekt im Wasser stünde; null = es steht im Trockenen */
function moveAshore(
  inst: PlacedObjectInstance,
  objects: SceneObjectManager,
  ground: ObjectGround,
  moved?: ReadonlyMap<PlacedObjectInstance, ObjectData>
): ObjectData | null {
  const { pluginId, data } = inst;
  const [x, z] = [Number(data.x), Number(data.z)];
  if (!canMoveAshore(inst, objects.registry.get(pluginId)) || !ground.isWater(x, z)) return null;
  const margin = getStandRadius(pluginId, data) + 0.25;
  const shore = ground.findShore(x, z, margin, createFreeSpotTest(objects, inst, moved));
  return { ...data, ...shore, y: getPlaceHeight(ground, pluginId, data, shore.x, shore.z) };
}

/**
 * Holt ein neu gesetztes Objekt aus dem Wasser. Von einer gemalten Gruppe bleibt nur, was im Trockenen
 * steht; liegt sie ganz im Wasser, wächst sie am Ufer.
 */
export function settleAshore(
  objects: SceneObjectManager,
  ground: ObjectGround,
  inst: PlacedObjectInstance
): void {
  const ashore = moveAshore(inst, objects, ground);
  if (ashore) {
    objects.replaceData(inst.id, ashore);
    return;
  }
  if (!Array.isArray(inst.data.spots)) return;
  const spots = inst.data.spots as Spot[];
  // Höher wächst Moos auf einem Stein, der aus dem Wasser schaut
  const isInWater = (s: Spot): boolean => ground.isWater(s.x, s.z) && s.y < WATER_LEVEL + 0.1;
  if (!spots.some(isInWater)) return;
  let dry = spots.filter((s) => !isInWater(s));
  if (dry.length === 0) {
    dry = spots.map((s) => {
      const shore = scatterAshore(ground, s);
      return { ...s, ...shore, y: ground.getHeightAt(shore.x, shore.z) + 0.02 };
    });
  }
  objects.replaceData(inst.id, { ...inst.data, spots: dry });
}

/**
 * Führt alle Objekte nach, die auf dem Boden stehen, wenn dieser seine Form ändert. Wo jetzt Wasser
 * steht, rücken sie ans Ufer; nur Steine bleiben als Trittsteine liegen.
 */
export class GroundFollower {
  private readonly previews: Array<{ object: THREE.Object3D; y: number; getShift: () => number }> = [];

  /** `before`: der Boden, auf dem die Objekte gerade stehen */
  constructor(
    private readonly objects: SceneObjectManager,
    private readonly ground: ObjectGround,
    private readonly before: GroundShape
  ) {
    for (const inst of objects.getAll()) {
      const getShift = this.createPreview(inst, objects.registry.get(inst.pluginId));
      if (getShift) this.previews.push({ object: inst.object3D, y: inst.object3D.position.y, getShift });
    }
  }

  /** Schnelle Vorschau: Jedes Objekt rückt als Ganzes mit. */
  public preview(): void {
    for (const { object, y, getShift } of this.previews) object.position.y = y + getShift();
  }

  /** Übernimmt den neuen Boden in die Daten; Gruppen setzen dabei jedes Pflänzchen einzeln auf. */
  public apply(): void {
    for (const { object, y } of this.previews) object.position.y = y;

    const { registry } = this.objects;
    const all = [...this.objects.getAll()];
    const changed = new Map<PlacedObjectInstance, ObjectData>();
    const onStones = new Map<PlacedObjectInstance, boolean[]>();

    for (const inst of all) {
      const ashore = moveAshore(inst, this.objects, this.ground, changed);
      if (ashore) {
        changed.set(inst, ashore);
        continue;
      }
      const shift = this.getStandShift(inst, registry.get(inst.pluginId));
      if (Math.abs(shift) < 1e-4) continue;
      const key = inst.data.cy === undefined ? 'y' : 'cy';
      changed.set(inst, { ...inst.data, [key]: Number(inst.data[key]) + shift });
      if (registry.get(inst.pluginId)?.category !== 'stones') continue;

      const matrix = new THREE.Matrix4().makeTranslation(0, shift, 0);
      for (const { plant, isOnStone } of findPlantsOnStone(inst.object3D, all)) {
        changed.set(plant, moveAttachedGroups(changed.get(plant) ?? plant.data, isOnStone, matrix));
        const known = onStones.get(plant);
        onStones.set(plant, isOnStone.map((on, i) => on || (known?.[i] ?? false)));
      }
    }

    for (const inst of all) {
      if (!this.hasSpotsOnGround(inst, registry.get(inst.pluginId))) continue;
      const isOnStone = onStones.get(inst) ?? [];
      const data = changed.get(inst) ?? inst.data;
      const spots = (data.spots as Spot[]).map((spot, i) => (isOnStone[i] ? spot : this.moveSpot(spot)));
      if (spots.some((spot, i) => spot !== (data.spots as Spot[])[i])) changed.set(inst, { ...data, spots });
    }

    for (const [inst, data] of changed) this.objects.replaceData(inst.id, data);
  }

  private createPreview(
    inst: PlacedObjectInstance,
    plugin: SceneObjectPlugin | undefined
  ): (() => number) | null {
    const isGroup = Array.isArray(inst.data.spots) || Array.isArray(inst.data.vines);
    if (!isGroup) {
      if (plugin?.movement !== 'ground' && plugin?.movement !== 'air') return null;
      const [x, y, z] = [Number(inst.data.x), Number(inst.data.y), Number(inst.data.z)];
      // Bis der Strich fertig ist, treiben Tiere auf dem Wasser, statt darin zu verschwinden
      return () =>
        canMoveAshore(inst, plugin) && this.ground.isWater(x, z)
          ? WATER_LEVEL - y
          : this.getStandShift(inst, plugin);
    }
    const maxHeight = inst.pluginId === 'ivy' || inst.pluginId === 'moss' ? MAX_HEIGHT_ON_STONE : MAX_HEIGHT_ON_GROUND;
    if (inst.pluginId !== 'ivy' && !this.hasSpotsOnGround(inst, plugin)) return null;
    const spots = getAttachedGroups(inst.data)
      .flat()
      .filter((s) => s.y - this.before.getHeightAt(s.x, s.z) < maxHeight);
    if (spots.length === 0) return null;
    const old = spots.map((s) => this.before.getHeightAt(s.x, s.z));
    return () =>
      spots.reduce((sum, s, i) => sum + getSurfaceHeight(this.ground, s.x, s.z) - old[i], 0) / spots.length;
  }

  private hasSpotsOnGround(inst: PlacedObjectInstance, plugin: SceneObjectPlugin | undefined): boolean {
    return Array.isArray(inst.data.spots) && (plugin?.movement === 'ground' || inst.pluginId === 'moss');
  }

  /** Um so viel ändert sich die Höhe eines einzeln stehenden (oder schwebenden) Objekts */
  private getStandShift({ pluginId, data }: PlacedObjectInstance, plugin: SceneObjectPlugin | undefined): number {
    if (plugin?.movement === 'air') {
      const [x, z] = [Number(data.cx), Number(data.cz)];
      return getSurfaceHeight(this.ground, x, z) - getSurfaceHeight(this.before, x, z);
    }
    if (plugin?.movement !== 'ground' || Array.isArray(data.spots)) return 0;
    const [x, y, z] = [Number(data.x), Number(data.y), Number(data.z)];
    const old = getPlaceHeight(this.before, pluginId, data, x, z);
    const next = getPlaceHeight(this.ground, pluginId, data, x, z);
    // Wo sich der Boden nicht ändert, bleibt auch ein ungewöhnlich hoch gesetztes Objekt, wie es ist
    if (Math.abs(next - old) < 1e-4) return 0;
    return next + THREE.MathUtils.clamp(y - old, -MAX_LIFT, MAX_LIFT) - y;
  }

  private moveSpot(old: Spot): Spot {
    const oldGround = this.before.getHeightAt(old.x, old.z);
    if (Math.abs(old.y - oldGround) > MAX_HEIGHT_ON_GROUND) return old;
    const spot = { ...old, ...scatterAshore(this.ground, old) };
    const shift = this.ground.getHeightAt(spot.x, spot.z) - oldGround;
    const normal = spot.nx === undefined ? null : this.ground.getNormalAt(spot.x, spot.z);
    const isTilted = normal !== null && this.isGroundTilted(spot);
    if (spot.x === old.x && spot.z === old.z && Math.abs(shift) < 1e-4 && !isTilted) return old;
    return {
      ...spot,
      y: spot.y + shift,
      ...(normal ? { nx: normal.x, ny: normal.y, nz: normal.z } : {})
    };
  }

  /** Hat sich die Neigung des Bodens neben dieser Stelle geändert? */
  private isGroundTilted({ x, z }: Spot): boolean {
    const d = 0.25;
    const change = (px: number, pz: number): number =>
      this.ground.getHeightAt(px, pz) - this.before.getHeightAt(px, pz);
    const here = change(x, z);
    return [change(x + d, z), change(x - d, z), change(x, z + d), change(x, z - d)].some(
      (c) => Math.abs(c - here) > 0.005
    );
  }
}
