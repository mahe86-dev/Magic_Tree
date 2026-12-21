import * as THREE from 'three';
import { getSurfaceHeight, type GroundClearing, type GroundShape } from '../environment/GroundClearing';
import type { HeightAt } from '../environment/TerrainMap';
import { WATER_LEVEL } from '../environment/WaterMap';
import { noise2D } from '../utils/rng';
import { getAttachedGroups, moveAttachedGroups, readScale } from './objectPose';
import type { SceneObjectManager } from './ObjectRegistry';
import { findPlantsOnStone } from './stonePlants';
import type { SurfaceSpot } from './treeAttachment';
import type { ObjectSceneContext, PlacedObjectInstance, SceneObjectPlugin } from './types';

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
export type ObjectGround = GroundShape & Pick<GroundClearing, 'getNormalAt' | 'findShore' | 'findWater'>;

/** Was man von einem Objekt wissen muss, um es richtig auf den Boden oder ins Wasser zu setzen */
export type Placeable = Pick<SceneObjectPlugin, 'id' | 'waterHabit'>;

/** Halbmesser einer Biberburg auf Höhe des Wassers */
export const LODGE_RADIUS = 1.05;

const ANIMAL_RADIUS: Record<string, number> = {
  fawn: 0.22,
  doe: 0.35,
  stag: 0.4,
  badger: 0.22,
  duck: 0.3,
  beaver: 0.32,
  'beaver-lodge': LODGE_RADIUS,
  fish: 0.3
};
/** So weit bleiben Tiere vom Wasser weg bzw. Wassertiere vom Ufer */
const SHORE_DISTANCE = 0.25;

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

/** Treibt auf dem Wasser, statt auf dem Grund zu stehen */
const canFloat = ({ waterHabit }: Placeable): boolean => waterHabit === 'floats' || waterHabit === 'lives';

/**
 * Wie `getStandHeight`, nur dass manches auf dem Wasser treibt und Steine so hoch liegen, dass sie noch
 * herausschauen
 */
export function getPlaceHeight(
  ground: GroundShape,
  plugin: Placeable,
  data: ObjectData,
  x: number,
  z: number
): number {
  if (canFloat(plugin) && ground.isWater(x, z)) return WATER_LEVEL;
  const height = getStandHeight((px, pz) => ground.getHeightAt(px, pz), x, z, getStandRadius(plugin.id, data));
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

/** Höhe für etwas, das auf dem Wasser treibt; an Land steht es auf dem Boden */
export function getFloatHeight(
  point: THREE.Vector3,
  { water, getGroundHeight }: Pick<ObjectSceneContext, 'water' | 'getGroundHeight'>
): number {
  if (water?.isWater(point.x, point.z)) return WATER_LEVEL;
  return getGroundHeight?.(point.x, point.z) ?? point.y;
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

/** Dasselbe für Wasserpflanzen: Platz im Wasser; ohne jedes Wasser bleiben sie, wo sie sind */
export function scatterInWater(
  ground: Pick<ObjectGround, 'findWater'>,
  { x, z }: { x: number; z: number }
): { x: number; z: number } {
  return ground.findWater(x, z, 0.25 + noise2D(x * 1.7, z * 1.7) * 0.45) ?? { x, z };
}

/** Platz für ein Pflänzchen einer Gruppe, der zu seiner Art passt */
export function scatterSpot(
  ground: Pick<ObjectGround, 'findShore' | 'findWater'>,
  plugin: Pick<SceneObjectPlugin, 'waterHabit'> | undefined,
  spot: { x: number; z: number }
): { x: number; z: number } {
  if (plugin?.waterHabit === 'lives') return scatterInWater(ground, spot);
  return plugin?.waterHabit === undefined ? scatterAshore(ground, spot) : { x: spot.x, z: spot.z };
}

/** Platz für ein einzelnes Objekt, der zu seiner Art passt; null = dafür fehlt jedes Wasser */
export function findPlaceFor(
  ground: Pick<ObjectGround, 'findShore' | 'findWater'>,
  plugin: Placeable,
  data: ObjectData,
  { x, z }: { x: number; z: number },
  isFree?: (x: number, z: number) => boolean
): { x: number; z: number } | null {
  const margin = getStandRadius(plugin.id, data) + SHORE_DISTANCE;
  if (plugin.waterHabit === 'lives') return ground.findWater(x, z, margin, isFree);
  return plugin.waterHabit === undefined ? ground.findShore(x, z, margin, isFree) : { x, z };
}

/** Steht dieses einzelne Objekt an einer Stelle, an der es nicht bleiben kann? */
function isMisplaced(plugin: SceneObjectPlugin | undefined, data: ObjectData, ground: GroundShape): boolean {
  if (plugin?.movement !== 'ground' || Array.isArray(data.spots)) return false;
  const isInWater = ground.isWater(Number(data.x), Number(data.z));
  if (plugin.waterHabit === 'lives') return !isInWater;
  return isInWater && plugin.waterHabit === undefined;
}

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

/**
 * Daten für einen passenden Platz, wenn ein einzelnes Objekt im Wasser stünde oder ein Wassertier auf
 * dem Trockenen säße. null = es kann bleiben, 'lost' = dafür gibt es kein Wasser mehr.
 */
function relocate(
  inst: PlacedObjectInstance,
  objects: SceneObjectManager,
  ground: ObjectGround,
  moved?: ReadonlyMap<PlacedObjectInstance, ObjectData>
): ObjectData | 'lost' | null {
  const { pluginId, data, object3D } = inst;
  const plugin = objects.registry.get(pluginId);
  if (!plugin || !isMisplaced(plugin, data, ground)) return null;
  // Eine Ente ist oft längst woanders als dort, wo sie hingesetzt wurde
  const from = plugin.roams ? object3D.position : { x: Number(data.x), z: Number(data.z) };
  const place = findPlaceFor(ground, plugin, data, from, createFreeSpotTest(objects, inst, moved));
  if (!place) return 'lost';
  return { ...data, ...place, y: getPlaceHeight(ground, plugin, data, place.x, place.z) };
}

/**
 * Holt ein neu gesetztes Objekt aus dem Wasser bzw. ein Wassertier hinein. Von einer gemalten Gruppe
 * bleibt nur, was passend steht; passt gar nichts, wächst sie an der nächsten geeigneten Stelle.
 */
export function settleInPlace(
  objects: SceneObjectManager,
  ground: ObjectGround,
  inst: PlacedObjectInstance
): void {
  const data = relocate(inst, objects, ground);
  if (data === 'lost') {
    objects.removeById(inst.id);
    return;
  }
  if (data) {
    objects.replaceData(inst.id, data);
    return;
  }
  const plugin = objects.registry.get(inst.pluginId);
  if (!Array.isArray(inst.data.spots) || plugin?.waterHabit === 'stands') return;
  const isWaterPlant = plugin?.waterHabit === 'lives';
  const spots = inst.data.spots as Spot[];
  // Höher wächst Moos auf einem Stein, der aus dem Wasser schaut
  const isInWater = (s: Spot): boolean => ground.isWater(s.x, s.z) && s.y < WATER_LEVEL + 0.1;
  let fitting = spots.filter((s) => isInWater(s) === isWaterPlant);
  if (fitting.length === spots.length) return;
  if (fitting.length === 0) {
    fitting = spots.map((s) => {
      const place = scatterSpot(ground, plugin, s);
      return { ...s, ...place, y: getSpotHeight(ground, plugin, place) };
    });
  }
  objects.replaceData(inst.id, { ...inst.data, spots: fitting });
}

/** Höhe, auf der ein Pflänzchen einer Gruppe wächst */
export function getSpotHeight(
  ground: GroundShape,
  plugin: Pick<SceneObjectPlugin, 'waterHabit'> | undefined,
  { x, z }: { x: number; z: number }
): number {
  return plugin?.waterHabit === 'lives' ? getSurfaceHeight(ground, x, z) : ground.getHeightAt(x, z) + 0.02;
}

/**
 * Führt alle Objekte nach, die auf dem Boden stehen, wenn dieser seine Form ändert. Wo jetzt Wasser
 * steht, rücken sie ans Ufer, und Wassertiere suchen sich das nächste Wasser.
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

  /**
   * Übernimmt den neuen Boden in die Daten; Gruppen setzen dabei jedes Pflänzchen einzeln auf.
   * Liefert die Namen der Wassertiere und -pflanzen, die mit dem letzten Wasser verschwunden sind.
   */
  public apply(): string[] {
    for (const { object, y } of this.previews) object.position.y = y;

    const { registry } = this.objects;
    const all = [...this.objects.getAll()];
    const changed = new Map<PlacedObjectInstance, ObjectData>();
    const onStones = new Map<PlacedObjectInstance, boolean[]>();
    const lost: PlacedObjectInstance[] = [];

    for (const inst of all) {
      const data = relocate(inst, this.objects, this.ground, changed);
      if (data) {
        if (data === 'lost') lost.push(inst);
        else changed.set(inst, data);
        continue;
      }
      const shift = this.getStandShift(inst, registry.get(inst.pluginId));
      if (Math.abs(shift) < 1e-4) {
        if (this.isStranded(inst)) changed.set(inst, inst.data);
        continue;
      }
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
      const plugin = registry.get(inst.pluginId);
      if (!this.hasSpotsOnGround(inst, plugin)) continue;
      const isOnStone = onStones.get(inst) ?? [];
      const data = changed.get(inst) ?? inst.data;
      const old = data.spots as Spot[];
      const spots = old.map((spot, i) => (isOnStone[i] ? spot : this.moveSpot(spot, plugin)));
      if (plugin?.waterHabit === 'lives' && !spots.some((s) => this.ground.isWater(s.x, s.z))) lost.push(inst);
      else if (spots.some((spot, i) => spot !== old[i])) changed.set(inst, { ...data, spots });
    }

    for (const [inst, data] of changed) this.objects.replaceData(inst.id, data);
    for (const { id } of lost) this.objects.removeById(id);
    return lost.map(({ pluginId }) => registry.get(pluginId)?.label ?? pluginId);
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
        isMisplaced(plugin, inst.data, this.ground)
          ? getSurfaceHeight(this.ground, x, z) - y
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

  /** Ist ein Wassertier dorthin geschwommen, wo jetzt Land ist? Dann fängt es an seinem Platz neu an. */
  private isStranded(inst: PlacedObjectInstance): boolean {
    const { waterHabit, roams } = this.objects.registry.get(inst.pluginId) ?? {};
    const livesInWater =
      waterHabit === 'lives' ||
      (waterHabit === 'floats' && this.before.isWater(Number(inst.data.x), Number(inst.data.z)));
    const isSwimming = livesInWater && (roams || inst.getTouchPoints !== undefined);
    if (!isSwimming) return false;
    return (inst.getTouchPoints?.() ?? [inst.object3D.position]).some(({ x, z }) => !this.ground.isWater(x, z));
  }

  private hasSpotsOnGround(inst: PlacedObjectInstance, plugin: SceneObjectPlugin | undefined): boolean {
    return Array.isArray(inst.data.spots) && (plugin?.movement === 'ground' || inst.pluginId === 'moss');
  }

  /** Um so viel ändert sich die Höhe eines einzeln stehenden (oder schwebenden) Objekts */
  private getStandShift({ data }: PlacedObjectInstance, plugin: SceneObjectPlugin | undefined): number {
    if (plugin?.movement === 'air') {
      const [x, z] = [Number(data.cx), Number(data.cz)];
      return getSurfaceHeight(this.ground, x, z) - getSurfaceHeight(this.before, x, z);
    }
    if (plugin?.movement !== 'ground' || Array.isArray(data.spots)) return 0;
    const [x, y, z] = [Number(data.x), Number(data.y), Number(data.z)];
    const old = getPlaceHeight(this.before, plugin, data, x, z);
    const next = getPlaceHeight(this.ground, plugin, data, x, z);
    // Wo sich der Boden nicht ändert, bleibt auch ein ungewöhnlich hoch gesetztes Objekt, wie es ist
    if (Math.abs(next - old) < 1e-4) return 0;
    return next + THREE.MathUtils.clamp(y - old, -MAX_LIFT, MAX_LIFT) - y;
  }

  private moveSpot(old: Spot, plugin: SceneObjectPlugin | undefined): Spot {
    if (plugin?.waterHabit === 'lives') {
      if (this.ground.isWater(old.x, old.z)) return old;
      const place = scatterInWater(this.ground, old);
      return { ...old, ...place, y: getSpotHeight(this.ground, plugin, place) };
    }
    const oldGround = this.before.getHeightAt(old.x, old.z);
    if (Math.abs(old.y - oldGround) > MAX_HEIGHT_ON_GROUND) return old;
    const spot = { ...old, ...scatterSpot(this.ground, plugin, old) };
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
