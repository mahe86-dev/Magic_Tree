import * as THREE from 'three';
import type { SerializedPlacedObject } from '../core/AppState';
import { projectWorldToScreen, type ScreenPoint } from '../editor/ProjectionMapper';
import type { BarkOpening } from '../tree/barkCut';
import type { TreeSkeleton } from '../tree/types';
import type { TreeChange } from './treeAttachment';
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
  /** Dieses Objekt hält still, z. B. damit ein gerade ausgewählter Spatz nicht wegfliegt */
  public pausedId: string | null = null;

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
    const id = this.createUniqueId(pluginId);
    const inst = plugin.createFromPlacement(id, seed, payload, this.ctx);
    if (!inst) return null;
    this.instances.push(inst);
    this.group.add(inst.object3D);
    return inst;
  }

  /** Setzt ein weiteres Objekt mit vorhandenen Daten in die Szene (Verdoppeln). */
  public spawnFromData(
    pluginId: string,
    seed: number,
    data: Record<string, unknown>
  ): PlacedObjectInstance | null {
    const inst =
      this.registry.get(pluginId)?.createFromData(this.createUniqueId(pluginId), seed, data, this.ctx) ??
      null;
    if (!inst) return null;
    this.instances.push(inst);
    this.group.add(inst.object3D);
    return inst;
  }

  /** Baut ein Objekt mit geänderten Daten (Platz, Richtung, Größe) an derselben Stelle der Liste neu auf. */
  public replaceData(id: string, data: Record<string, unknown>): PlacedObjectInstance | null {
    const index = this.instances.findIndex((i) => i.id === id);
    const old = this.instances[index];
    const plugin = old && this.registry.get(old.pluginId);
    if (!plugin) return null;
    // Zuerst das Alte entfernen: Es gibt dabei seinen Sitzplatz frei, den das Neue übernehmen darf
    this.removeAt(index);
    const inst = plugin.createFromData(id, old.seed, data, this.ctx);
    if (!inst) return null;
    this.instances.splice(index, 0, inst);
    this.group.add(inst.object3D);
    return inst;
  }

  public getById(id: string): PlacedObjectInstance | null {
    return this.instances.find((i) => i.id === id) ?? null;
  }

  public getAll(): readonly PlacedObjectInstance[] {
    return this.instances;
  }

  public removeById(id: string): boolean {
    const idx = this.instances.findIndex((i) => i.id === id);
    if (idx === -1) return false;
    this.removeAt(idx);
    return true;
  }

  private removeAt(index: number): void {
    const [removed] = this.instances.splice(index, 1);
    this.group.remove(removed.object3D);
    removed.dispose();
  }

  /** IDs müssen auch gegenüber geladenen Objekten eindeutig sein, sonst trifft Undo/Entfernen das falsche. */
  private createUniqueId(pluginId: string): string {
    let id: string;
    do {
      id = `obj-${pluginId}-${this.nextId++}`;
    } while (this.instances.some((inst) => inst.id === id));
    return id;
  }

  /**
   * Entfernt alle platzierten Objekte nahe am 2D-Radiergummi-Tipp/-Strich und liefert ihre Plugin-IDs.
   */
  public eraseNearScreenStroke(
    stroke: ScreenPoint[],
    camera: THREE.Camera,
    width: number,
    height: number
  ): string[] {
    if (stroke.length === 0) return [];
    const maxDist = Math.max(46, Math.min(width, height) * 0.08);
    const toRemove: PlacedObjectInstance[] = [];

    for (const inst of this.instances) {
      const proj = projectWorldToScreen(inst.anchorPosition, camera, width, height);
      for (const sp of stroke) {
        if (Math.hypot(proj.x - sp.x, proj.y - sp.y) <= maxDist) {
          toRemove.push(inst);
          break;
        }
      }
    }

    for (const inst of toRemove) this.removeById(inst.id);
    return toRemove.map((inst) => inst.pluginId);
  }

  /**
   * Meldet allen Objekten einen neu gewachsenen Baum: Tiere suchen sich einen neuen Sitzplatz,
   * fest angewachsene Pflanzen & Pilze werden auf die neue Rinde übertragen.
   */
  public notifyTreeChanged(current: TreeSkeleton, previous: TreeSkeleton | null = null): void {
    const change: TreeChange = { previous, current, getGroundHeight: this.ctx.getGroundHeight };
    this.instances = this.instances.map((inst) => {
      const plugin = this.registry.get(inst.pluginId);
      const data = plugin?.adaptDataToTree?.(inst.data, inst.seed, change);
      if (plugin && data) {
        const rebuilt = plugin.createFromData(inst.id, inst.seed, data, this.ctx);
        if (rebuilt) {
          this.group.remove(inst.object3D);
          inst.dispose();
          this.group.add(rebuilt.object3D);
          return rebuilt;
        }
      }
      inst.onTreeChanged?.(current);
      return inst;
    });
  }

  public update(dt: number, elapsed: number): void {
    for (const inst of this.instances) {
      if (inst.id !== this.pausedId) inst.update?.(dt, elapsed, this.ctx);
    }
  }

  /** Löcher für Türen und Fenster; sie folgen dem Objekt auch, während es verschoben wird */
  public getOpenings(): BarkOpening[] {
    return this.instances.flatMap(({ object3D, opening }) => {
      if (!opening) return [];
      object3D.updateWorldMatrix(true, false);
      return [{ ...opening, matrix: object3D.matrixWorld }];
    });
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
      // Kopie, weil z. B. die Eule ihre Position beim Umsetzen in denselben Daten fortschreibt
      data: { ...inst.data }
    }));
  }

  /**
   * Stellt einen früheren Stand her. Unveränderte Objekte bleiben stehen, damit bei „Rückgängig“
   * nicht alle Tiere neu anfangen. `treeChanged`: der Baum wurde unmittelbar davor neu aufgebaut.
   */
  public restore(items: SerializedPlacedObject[], treeChanged = false): void {
    const skeleton = this.ctx.getSkeleton();
    const kept = new Map<string, PlacedObjectInstance>();
    for (const item of items) {
      const inst = this.instances.find((i) => i.id === item.id);
      if (
        inst &&
        inst.pluginId === item.pluginId &&
        inst.seed === item.seed &&
        JSON.stringify(inst.data) === JSON.stringify(item.data)
      ) {
        kept.set(item.id, inst);
      }
    }

    // Erst alles Alte entfernen: Es gibt dabei seine Sitzplätze für die zurückkehrenden Tiere frei
    for (const inst of this.instances) {
      if (kept.has(inst.id)) continue;
      this.group.remove(inst.object3D);
      inst.dispose();
    }

    this.instances = [];
    for (const item of items) {
      let inst = kept.get(item.id) ?? null;
      if (inst) {
        if (treeChanged && skeleton) inst.onTreeChanged?.(skeleton);
      } else {
        // Wieder eine Kopie: Der Schnappschuss muss für „Wiederholen“ unverändert bleiben
        inst =
          this.registry
            .get(item.pluginId)
            ?.createFromData(item.id, item.seed, { ...item.data }, this.ctx) ?? null;
        if (!inst) continue;
        this.group.add(inst.object3D);
      }
      this.instances.push(inst);
    }
  }

  public loadSerialized(items: SerializedPlacedObject[]): void {
    this.clear();
    const skeleton = this.ctx.getSkeleton();
    for (const item of items) {
      const plugin = this.registry.get(item.pluginId);
      if (!plugin) continue;
      // Ältere Speicherstände können doppelte IDs enthalten
      const isFreeId = Boolean(item.id) && !this.instances.some((inst) => inst.id === item.id);
      const id = isFreeId ? item.id : this.createUniqueId(item.pluginId);
      try {
        // Früher konnten Lianen & Baumpilze frei schwebend gespeichert werden -> zurück an den Baum holen
        const adapted = skeleton
          ? plugin.adaptDataToTree?.(item.data, item.seed, {
              previous: skeleton,
              current: skeleton,
              getGroundHeight: this.ctx.getGroundHeight
            })
          : null;
        const inst = plugin.createFromData(id, item.seed, adapted ?? item.data, this.ctx);
        if (!inst) continue;
        const { x, y, z } = inst.anchorPosition;
        if (!Number.isFinite(x + y + z)) {
          inst.dispose();
          continue;
        }
        this.instances.push(inst);
        this.group.add(inst.object3D);
      } catch {
        // Ein einzelnes beschädigtes Objekt darf nicht die ganze Szene unladbar machen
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
