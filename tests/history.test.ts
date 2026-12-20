import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AppState } from '../src/core/AppState';
import {
  copySky,
  describeRemoved,
  diffScenes,
  getHistoryShortcut,
  HISTORY_LIMIT,
  SceneHistory,
  type SceneSnapshot
} from '../src/core/History';
import { WindSystem } from '../src/core/WindSystem';
import { SceneObjectManager } from '../src/objects/ObjectRegistry';
import { createDefaultObjectRegistry } from '../src/objects/plugins';
import type { PlacementPayload } from '../src/objects/types';
import { createPresetSketch } from '../src/tree/species';
import { generateTreeFromSketch } from '../src/tree/TreeGenerator';
import type { TreeSkeleton } from '../src/tree/types';

const step = (name: string) => ({ area: 'tree' as const, done: name, undone: `${name} zurück` });
const sketch = createPresetSketch('oak');
const scene = (treeSeed: number, patch: Partial<SceneSnapshot> = {}): SceneSnapshot => ({
  species: 'oak',
  foliageStyle: 'realistic',
  treeSeed,
  treeSketch: sketch,
  draftSketch: sketch,
  sky: copySky(new AppState().sky),
  objects: [],
  terrain: '',
  water: '',
  ...patch
});

describe('Verlauf', () => {
  it('geht Schritt für Schritt zurück und wieder vor', () => {
    const history = new SceneHistory(scene(1));
    expect([history.canUndo, history.canRedo]).toEqual([false, false]);
    expect(history.undo()).toBeNull();
    expect(history.redo()).toBeNull();

    expect(history.record(step('A'), scene(2))).toBe(true);
    expect(history.record(step('B'), scene(3))).toBe(true);

    const first = history.undo()!;
    expect([first.step.undone, first.target.treeSeed]).toEqual(['B zurück', 2]);
    expect(history.undo()!.target.treeSeed).toBe(1);
    expect([history.canUndo, history.canRedo]).toEqual([false, true]);

    const again = history.redo()!;
    expect([again.step.done, again.target.treeSeed]).toEqual(['A', 2]);
    expect(history.redo()!.target.treeSeed).toBe(3);
    expect(history.canRedo).toBe(false);
  });

  it('verwirft „Wiederholen“, sobald etwas Neues passiert', () => {
    const history = new SceneHistory(scene(1));
    history.record(step('A'), scene(2));
    history.undo();
    history.record(step('B'), scene(9));
    expect(history.canRedo).toBe(false);
    expect(history.undo()!.target.treeSeed).toBe(1);
  });

  it('merkt sich höchstens 50 Schritte und vergisst die ältesten zuerst', () => {
    const history = new SceneHistory(scene(0));
    for (let i = 1; i <= HISTORY_LIMIT + 10; i++) history.record(step(String(i)), scene(i));
    let last: SceneSnapshot | null = null;
    let count = 0;
    while (history.canUndo) {
      last = history.undo()!.target;
      count++;
    }
    expect(count).toBe(50);
    expect(last!.treeSeed).toBe(10);
  });

  it('beginnt nach dem Öffnen eines anderen Baums von vorn', () => {
    const history = new SceneHistory(scene(1));
    history.record(step('A'), scene(2));
    history.record(step('B'), scene(3));
    history.undo();
    history.reset(scene(70));
    expect([history.canUndo, history.canRedo]).toEqual([false, false]);
    history.record(step('C'), scene(71));
    expect(history.undo()!.target.treeSeed).toBe(70);
  });

  it('legt keinen leeren Schritt an, wenn sich nichts geändert hat', () => {
    const history = new SceneHistory(scene(1));
    history.record(step('A'), scene(2));
    history.undo();
    expect(history.record(step('nichts'), scene(1))).toBe(false);
    expect(history.canUndo).toBe(false);
    // … und lässt „Wiederholen“ dabei stehen
    expect(history.canRedo).toBe(true);
  });

  it('erkennt, welche Teile der Szene neu aufgebaut werden müssen', () => {
    const base = scene(1);
    const changed = (patch: Partial<SceneSnapshot>): string[] =>
      Object.entries(diffScenes(base, scene(1, patch)))
        .filter(([, isChanged]) => isChanged)
        .map(([part]) => part);

    expect(changed({})).toEqual([]);
    expect(changed({ treeSeed: 2 })).toEqual(['tree']);
    expect(changed({ species: 'pine' })).toEqual(['tree']);
    expect(changed({ foliageStyle: 'abstract' })).toEqual(['tree']);
    // Eine nur gezeichnete, noch nicht erzeugte Skizze lässt den Baum in Ruhe
    expect(changed({ draftSketch: { canopyStrokes: [], trunkStrokes: [] } })).toEqual([]);
    expect(changed({ sky: { ...base.sky, mood: 'moonlit' } })).toEqual(['sky']);
    const mist = [{ id: 'mist-1', points: [{ azimuth: 0, elevation: 1 }], seed: 1 }];
    expect(changed({ sky: { ...base.sky, mist } })).toEqual(['sky', 'mist']);
    expect(changed({ objects: [{ id: 'a', pluginId: 'owl', seed: 1, data: {} }] })).toEqual(['objects']);
    expect(changed({ terrain: 'AAAA' })).toEqual(['terrain']);
    // Boden und Wasser hängen voneinander ab und werden zusammen neu aufgebaut
    expect(changed({ water: 'AAAA' })).toEqual(['terrain']);
  });

  it('hält kopierte Himmel-Listen unabhängig von späteren Änderungen', () => {
    const { sky } = new AppState();
    const copy = copySky(sky);
    sky.clouds.push({ id: 'c', points: [], seed: 1 });
    sky.auroras.push({ id: 'a', points: [], seed: 1, palette: 'ice' });
    expect([copy.clouds.length, copy.auroras.length]).toEqual([0, 0]);
  });
});

describe('Verlauf: Bedienung', () => {
  const press = (key: string, mods: Partial<KeyboardEvent> = {}) =>
    getHistoryShortcut({
      key,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      ...mods
    });

  it('versteht Strg+Z, Strg+Y und Strg+Umschalt+Z', () => {
    expect(press('z', { ctrlKey: true })).toBe('undo');
    expect(press('y', { ctrlKey: true })).toBe('redo');
    expect(press('Z', { ctrlKey: true, shiftKey: true })).toBe('redo');
    expect(press('z', { metaKey: true })).toBe('undo');
    expect(press('z')).toBeNull();
    expect(press('a', { ctrlKey: true })).toBeNull();
    expect(press('z', { ctrlKey: true, altKey: true })).toBeNull();
  });

  it('benennt entfernte Dinge verständlich', () => {
    expect(describeRemoved(['Eule'])).toBe('Eule');
    expect(describeRemoved(['Tulpe', 'Tulpe', 'Tulpe'])).toBe('3 × Tulpe');
    expect(describeRemoved(['Eule', 'Tulpe'])).toBe('2 Elemente');
  });
});

describe('Objekte wiederherstellen', () => {
  const registry = createDefaultObjectRegistry();
  const growOak = (seed: number): TreeSkeleton =>
    generateTreeFromSketch('oak', sketch, seed).skeleton;
  const oldTree = growOak(1337);
  const newTree = growOak(4711);

  function createManager() {
    const tree = { skeleton: structuredCloneSkeleton(oldTree) };
    const manager = new SceneObjectManager(new THREE.Scene(), registry, {
      getSkeleton: () => tree.skeleton,
      wind: new WindSystem(),
      isNight: () => false,
      getGroundHeight: () => 0
    });
    return { manager, tree };
  }

  /** Eigene Sitzplätze je Test, damit „besetzt“ nicht von Test zu Test wandert */
  function structuredCloneSkeleton(skeleton: TreeSkeleton): TreeSkeleton {
    return { ...skeleton, perchPoints: skeleton.perchPoints.map((p) => ({ ...p, occupiedBy: null })) };
  }

  const trunk = oldTree.segments.find((s) => s.isTrunk && s.start.y > 0.8)!;
  const bark = {
    position: trunk.start.clone().add(new THREE.Vector3(0, 0, trunk.radiusStart)),
    normal: new THREE.Vector3(0, 0, 1)
  };
  const branchEnds = oldTree.segments.filter((s) => !s.isTrunk && s.depth >= 5).map((s) => s.end);

  function placeOneOfEach(manager: SceneObjectManager, tree: { skeleton: TreeSkeleton }): void {
    registry.getAll().forEach((plugin, i) => {
      const onBark = plugin.id === 'ivy' || plugin.id === 'tree-mushroom';
      const ground = (x: number) => ({
        position: new THREE.Vector3(x, 0, 2 + i * 0.1),
        normal: new THREE.Vector3(0, 1, 0)
      });
      const payload: PlacementPayload = {
        surfaceHits: onBark ? [bark] : [ground(1), ground(2)],
        branchAnchors: branchEnds
          .slice(0, 3)
          .map((position) => ({ position, segmentId: 0, dropLength: 1 })),
        branchArches: [],
        perchPoint: tree.skeleton.perchPoints.filter((p) => p.occupiedBy === null)[i % 5],
        stoneShape: { position: new THREE.Vector3(3, 0, i), radiusX: 1, radiusY: 1, radiusZ: 1, rotY: 0 },
        volumeZone: { center: new THREE.Vector3(0, 4, 0), radiusX: 2, radiusY: 2, radiusZ: 2 }
      };
      expect(manager.spawnFromPlacement(plugin.id, payload, 100 + i), plugin.id).not.toBeNull();
    });
  }

  it('holt nach „Variieren“ alle Objektarten exakt an ihren alten Platz zurück', () => {
    const { manager, tree } = createManager();
    placeOneOfEach(manager, tree);
    const before = manager.serialize();
    const untouched = JSON.stringify(before);
    expect(before).toHaveLength(registry.getAll().length);

    const previous = tree.skeleton;
    tree.skeleton = structuredCloneSkeleton(newTree);
    manager.notifyTreeChanged(tree.skeleton, previous);
    for (let t = 0; t < 60; t++) manager.update(0.2, t * 0.2);
    expect(JSON.stringify(manager.serialize())).not.toBe(untouched);
    // Der Schnappschuss selbst bleibt dabei unberührt
    expect(JSON.stringify(before)).toBe(untouched);

    tree.skeleton = structuredCloneSkeleton(oldTree);
    manager.restore(before, true);
    expect(JSON.stringify(manager.serialize())).toBe(untouched);
    expect(JSON.stringify(before)).toBe(untouched);
    expect(manager.group.children).toHaveLength(registry.getAll().length);
    for (let t = 0; t < 60; t++) manager.update(0.2, t * 0.2);
  });

  it('bringt Entferntes zurück, ohne die übrigen Objekte neu aufzubauen', () => {
    const { manager, tree } = createManager();
    placeOneOfEach(manager, tree);
    const before = manager.serialize();
    const deer = manager.getInstancesByCategory('animals').find((i) => i.pluginId === 'stag')!;
    const owlId = before.find((o) => o.pluginId === 'owl')!.id;
    const seatsTaken = () => tree.skeleton.perchPoints.filter((p) => p.occupiedBy === owlId).length;
    expect(seatsTaken()).toBe(1);

    manager.removeById(owlId);
    manager.removeByCategory('plants');
    const erased = manager.serialize();
    expect(seatsTaken()).toBe(0);

    manager.restore(before);
    expect(manager.serialize()).toEqual(before);
    expect(seatsTaken()).toBe(1);
    expect(manager.getInstancesByCategory('animals').find((i) => i.pluginId === 'stag')).toBe(deer);

    // „Wiederholen“ entfernt genau dieselben Objekte noch einmal
    manager.restore(erased);
    expect(manager.serialize()).toEqual(erased);
    expect(manager.group.children).toHaveLength(erased.length);
    expect(seatsTaken()).toBe(0);
  });

  it('meldet beim Radieren, was entfernt wurde', () => {
    const { manager } = createManager();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 320);
    camera.position.set(0, 3, 12);
    camera.updateMatrixWorld();
    const stone = (x: number): PlacementPayload => ({
      stoneShape: { position: new THREE.Vector3(x, 3, 0), radiusX: 1, radiusY: 1, radiusZ: 1, rotY: 0 }
    });
    manager.spawnFromPlacement('granite', stone(0));
    manager.spawnFromPlacement('basalt', stone(4));
    expect(manager.eraseNearScreenStroke([{ x: 20, y: 20 }], camera, 600, 600)).toEqual([]);
    expect(manager.eraseNearScreenStroke([{ x: 300, y: 300 }], camera, 600, 600)).toEqual(['granite']);
    expect(manager.serialize().map((o) => o.pluginId)).toEqual(['basalt']);
  });
});
