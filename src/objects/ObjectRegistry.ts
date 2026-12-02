import * as THREE from 'three';
import type { SerializedPlacedObject } from '../core/AppState';
import { projectWorldToScreen, type ScreenPoint } from '../editor/ProjectionMapper';
import type { TreeSkeleton } from '../tree/types';
import type {
  ObjectCategory,
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from './types';

/**
 * Zentrale Plugin-Registry für den Baukasten.
 * Neue Objekte (z. B. Laterne, Schaukel, Schmetterlinge) müssen lediglich
 * ein `SceneObjectPlugin` implementieren und hier registriert werden.
 */
export class ObjectRegistry {
  private readonly plugins = new Map<string, SceneObjectPlugin>();

  public register(plugin: SceneObjectPlugin): void {
    this.plugins.set(plugin.id, plugin);
  }

  public get(id: string): SceneObjectPlugin | undefined {
    return this.plugins.get(id);
  }

  public getAll(): SceneObjectPlugin[] {
    return Array.from(this.plugins.values());
  }

  public getByCategory(category: ObjectCategory): SceneObjectPlugin[] {
    return this.getAll().filter((p) => p.category === category);
  }
}

/**
 * Verwaltet alle in der 3D-Szene platzierten Baukasten-Instanzen
 * (Erzeugen, Animieren, Entfernen, Baumwechsel-Anpassung, Speichern/Laden).
 */
export class SceneObjectManager {
  public readonly group = new THREE.Group();
  private instances: PlacedObjectInstance[] = [];
  private nextId = 1;

  constructor(
    scene: THREE.Scene,
    public readonly registry: ObjectRegistry,
    private readonly ctx: ObjectSceneContext
  ) {
    this.group.name = 'PlacedObjects';
    scene.add(this.group);
  }

  public spawnFromPlacement(
    pluginId: string,
    payload: PlacementPayload,
    seed = Math.floor(Math.random() * 1_000_000)
  ): PlacedObjectInstance | null {
    const plugin = this.registry.get(pluginId);
    if (!plugin) return null;
    const id = `obj-${pluginId}-${this.nextId++}`;
    const inst = plugin.createFromPlacement(id, seed, payload, this.ctx);
    if (!inst) return null;
    this.instances.push(inst);
    this.group.add(inst.object3D);
    return inst;
  }

  public removeById(id: string): boolean {
    const idx = this.instances.findIndex((i) => i.id === id);
    if (idx === -1) return false;
    const [removed] = this.instances.splice(idx, 1);
    this.group.remove(removed.object3D);
    removed.dispose();
    return true;
  }

  public removeLast(): boolean {
    const last = this.instances[this.instances.length - 1];
    if (!last) return false;
    return this.removeById(last.id);
  }

  /**
   * Entfernt das nächstgelegene platzierte Objekt zum 2D-Radiergummi-Tipp/-Strich.
   */
  public eraseNearScreenStroke(
    stroke: ScreenPoint[],
    camera: THREE.Camera,
    width: number,
    height: number
  ): number {
    if (stroke.length === 0 || this.instances.length === 0) return 0;
    const maxDist = Math.max(46, Math.min(width, height) * 0.08);
    const toRemove = new Set<string>();

    for (const inst of this.instances) {
      const proj = projectWorldToScreen(inst.anchorPosition, camera, width, height);
      for (const sp of stroke) {
        if (Math.hypot(proj.x - sp.x, proj.y - sp.y) <= maxDist) {
          toRemove.add(inst.id);
          break;
        }
      }
    }

    let count = 0;
    for (const id of toRemove) {
      if (this.removeById(id)) count++;
    }
    return count;
  }

  public notifyTreeChanged(skeleton: TreeSkeleton): void {
    for (const inst of this.instances) {
      inst.onTreeChanged?.(skeleton);
    }
  }

  public update(dt: number, elapsed: number): void {
    for (const inst of this.instances) {
      inst.update?.(dt, elapsed, this.ctx);
    }
  }

  public getCount(): number {
    return this.instances.length;
  }

  public getCountByCategory(category: ObjectCategory): number {
    let count = 0;
    for (const inst of this.instances) {
      const plugin = this.registry.get(inst.pluginId);
      if (plugin?.category === category) count++;
    }
    return count;
  }

  /** Liefert alle 3D-Objekte einer Kategorie (z. B. alle platzierten Steine als Moos-Zieloberfläche). */
  public getObjectsByCategory(category: ObjectCategory): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const inst of this.instances) {
      const plugin = this.registry.get(inst.pluginId);
      if (plugin?.category === category) {
        out.push(inst.object3D);
      }
    }
    return out;
  }

  /** Liefert alle platzierten Objekt-Instanzen einer Kategorie inkl. Metadaten (z. B. Stein-Grundflächen). */
  public getInstancesByCategory(category: ObjectCategory): PlacedObjectInstance[] {
    const out: PlacedObjectInstance[] = [];
    for (const inst of this.instances) {
      const plugin = this.registry.get(inst.pluginId);
      if (plugin?.category === category) {
        out.push(inst);
      }
    }
    return out;
  }

  public removeByCategory(category: ObjectCategory): number {
    const ids = this.instances
      .filter((inst) => this.registry.get(inst.pluginId)?.category === category)
      .map((inst) => inst.id);
    let removed = 0;
    for (const id of ids) {
      if (this.removeById(id)) removed++;
    }
    return removed;
  }

  public serialize(): SerializedPlacedObject[] {
    return this.instances.map((inst) => ({
      id: inst.id,
      pluginId: inst.pluginId,
      seed: inst.seed,
      data: inst.data
    }));
  }

  public loadSerialized(items: SerializedPlacedObject[]): void {
    this.clear();
    for (const item of items) {
      const plugin = this.registry.get(item.pluginId);
      if (!plugin) continue;
      const inst = plugin.createFromData(item.id, item.seed, item.data, this.ctx);
      if (inst) {
        this.instances.push(inst);
        this.group.add(inst.object3D);
      }
    }
  }

  public clear(): void {
    for (const inst of this.instances) {
      this.group.remove(inst.object3D);
      inst.dispose();
    }
    this.instances = [];
  }
}
