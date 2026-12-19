import * as THREE from 'three';
import type { GroundClearing } from '../environment/GroundClearing';
import type { HeightAt } from '../environment/TerrainMap';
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

/** Führt alle Objekte nach, die auf dem Boden stehen, wenn dieser seine Form ändert. */
export class GroundFollower {
  private readonly previews: Array<{ object: THREE.Object3D; y: number; getShift: () => number }> = [];

  private readonly now: HeightAt = (x, z) => this.ground.getHeightAt(x, z);

  /** `before`: der Boden, auf dem die Objekte gerade stehen */
  constructor(
    private readonly objects: SceneObjectManager,
    private readonly ground: Pick<GroundClearing, 'getHeightAt' | 'getNormalAt'>,
    private readonly before: HeightAt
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
      return plugin?.movement === 'ground' || plugin?.movement === 'air'
        ? () => this.getStandShift(inst, plugin)
        : null;
    }
    const maxHeight = inst.pluginId === 'ivy' || inst.pluginId === 'moss' ? MAX_HEIGHT_ON_STONE : MAX_HEIGHT_ON_GROUND;
    if (inst.pluginId !== 'ivy' && !this.hasSpotsOnGround(inst, plugin)) return null;
    const spots = getAttachedGroups(inst.data)
      .flat()
      .filter((s) => s.y - this.before(s.x, s.z) < maxHeight);
    if (spots.length === 0) return null;
    const old = spots.map((s) => this.before(s.x, s.z));
    return () => spots.reduce((sum, s, i) => sum + this.now(s.x, s.z) - old[i], 0) / spots.length;
  }

  private hasSpotsOnGround(inst: PlacedObjectInstance, plugin: SceneObjectPlugin | undefined): boolean {
    return Array.isArray(inst.data.spots) && (plugin?.movement === 'ground' || inst.pluginId === 'moss');
  }

  /** Um so viel ändert sich die Höhe eines einzeln stehenden (oder schwebenden) Objekts */
  private getStandShift({ pluginId, data }: PlacedObjectInstance, plugin: SceneObjectPlugin | undefined): number {
    if (plugin?.movement === 'air') {
      const [x, z] = [Number(data.cx), Number(data.cz)];
      return this.now(x, z) - this.before(x, z);
    }
    if (plugin?.movement !== 'ground' || Array.isArray(data.spots)) return 0;
    const [x, y, z] = [Number(data.x), Number(data.y), Number(data.z)];
    const radius = getStandRadius(pluginId, data);
    const old = getStandHeight(this.before, x, z, radius);
    const next = getStandHeight(this.now, x, z, radius);
    // Wo sich der Boden nicht ändert, bleibt auch ein ungewöhnlich hoch gesetztes Objekt, wie es ist
    if (Math.abs(next - old) < 1e-4) return 0;
    return next + THREE.MathUtils.clamp(y - old, -MAX_LIFT, MAX_LIFT) - y;
  }

  private moveSpot(spot: Spot): Spot {
    const old = this.before(spot.x, spot.z);
    const shift = this.now(spot.x, spot.z) - old;
    if (Math.abs(spot.y - old) > MAX_HEIGHT_ON_GROUND) return spot;
    const normal = spot.nx === undefined ? null : this.ground.getNormalAt(spot.x, spot.z);
    const isTilted = normal !== null && this.isGroundTilted(spot);
    if (Math.abs(shift) < 1e-4 && !isTilted) return spot;
    return {
      ...spot,
      y: spot.y + shift,
      ...(normal ? { nx: normal.x, ny: normal.y, nz: normal.z } : {})
    };
  }

  /** Hat sich die Neigung des Bodens neben dieser Stelle geändert? */
  private isGroundTilted({ x, z }: Spot): boolean {
    const d = 0.25;
    const change = (px: number, pz: number): number => this.now(px, pz) - this.before(px, pz);
    const here = change(x, z);
    return [change(x + d, z), change(x - d, z), change(x, z + d), change(x, z - d)].some(
      (c) => Math.abs(c - here) > 0.005
    );
  }
}
