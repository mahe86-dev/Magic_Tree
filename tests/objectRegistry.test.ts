import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { WindSystem } from '../src/core/WindSystem';
import { SceneObjectManager } from '../src/objects/ObjectRegistry';
import { createDefaultObjectRegistry } from '../src/objects/plugins';
import type { SceneObjectPlugin } from '../src/objects/types';

describe('ObjectRegistry & modulare Erweiterbarkeit', () => {
  it('enthält alle 26 Baukasten-Plugins sauber in Kategorien gruppiert', () => {
    const registry = createDefaultObjectRegistry();
    expect(registry.getByCategory('animals').map((p) => p.id)).toEqual([
      'owl',
      'sparrow',
      'squirrel',
      'rabbit',
      'badger',
      'mole',
      'fawn',
      'doe',
      'stag'
    ]);
    expect(registry.getByCategory('mushrooms').map((p) => p.id)).toEqual([
      'mushroom',
      'chanterelle',
      'porcini',
      'tree-mushroom'
    ]);
    expect(registry.getByCategory('plants').map((p) => p.id)).toEqual([
      'liana',
      'ivy',
      'moss',
      'bluebell',
      'sunflower',
      'tulip',
      'daisy'
    ]);
    expect(registry.getByCategory('stones').map((p) => p.id)).toEqual([
      'granite',
      'basalt',
      'sandstone',
      'limestone',
      'quartz'
    ]);
    expect(registry.getByCategory('magic').map((p) => p.id)).toEqual(['firefly']);
  });

  it('erzeugt gezeichnete Steine formgetreu und löscht nur Steine beim Kategorie-Leeren', () => {
    const registry = createDefaultObjectRegistry();
    const scene = new THREE.Scene();
    const manager = new SceneObjectManager(scene, registry, {
      getSkeleton: () => null,
      wind: new WindSystem(),
      isNight: () => false
    });

    const stone = manager.spawnFromPlacement('sandstone', {
      stoneShape: {
        position: new THREE.Vector3(-2.5, 0.05, 1.5),
        radiusX: 1.4,
        radiusY: 0.65,
        radiusZ: 0.95,
        rotY: 0.25,
        profile: [1.1, 1.0, 0.9, 1.0, 1.15, 0.95, 0.85, 1.0]
      }
    });
    const quartz = manager.spawnFromPlacement('quartz', {
      stoneShape: {
        position: new THREE.Vector3(2.0, 0.0, 2.0),
        radiusX: 0.7,
        radiusY: 1.5,
        radiusZ: 0.7,
        rotY: 0
      }
    });
    manager.spawnFromPlacement('sunflower', {
      surfaceHits: [{ position: new THREE.Vector3(1, 0, 1), normal: new THREE.Vector3(0, 1, 0) }]
    });

    expect(stone).not.toBeNull();
    expect(quartz).not.toBeNull();
    expect(manager.getCountByCategory('stones')).toBe(2);
    expect(manager.getObjectsByCategory('stones')).toHaveLength(2);
    expect(manager.getInstancesByCategory('stones')).toHaveLength(2);

    // Stein-Sockel muss sauber im Boden verankert sein (lokales minY < -0.15 -> kein schwebender Schatten)
    const quartzRock = quartz!.object3D.children[0] as THREE.Mesh;
    quartzRock.geometry.computeBoundingBox();
    expect(quartzRock.geometry.boundingBox!.min.y).toBeLessThan(-0.15);
    expect(quartzRock.geometry.boundingBox!.max.y).toBeGreaterThan(1.0);

    const removed = manager.removeByCategory('stones');
    expect(removed).toBe(2);
    expect(manager.getCountByCategory('stones')).toBe(0);
    expect(manager.getCountByCategory('plants')).toBe(1);

    // Efeu rankt über Steine / Oberflächen und lässt sich sauber serialisieren
    const ivy = manager.spawnFromPlacement('ivy', {
      surfaceHits: [
        { position: new THREE.Vector3(-2.5, 0.2, 1.5), normal: new THREE.Vector3(0, 0.5, 0.86) },
        { position: new THREE.Vector3(-2.2, 0.55, 1.55), normal: new THREE.Vector3(0.1, 0.8, 0.58) },
        { position: new THREE.Vector3(-1.8, 0.72, 1.45), normal: new THREE.Vector3(0.2, 0.95, 0.22) }
      ]
    });
    expect(ivy).not.toBeNull();
    expect(ivy!.object3D.children.length).toBeGreaterThanOrEqual(2);
    const serializedIvy = manager.serialize();
    manager.loadSerialized(serializedIvy);
    expect(manager.getCountByCategory('plants')).toBe(2);

    manager.clear();
  });

  it('entfernt beim kategoriebezogenen Leeren ausschließlich Objekte der aktiven Kategorie', () => {
    const registry = createDefaultObjectRegistry();
    const scene = new THREE.Scene();
    const manager = new SceneObjectManager(scene, registry, {
      getSkeleton: () => null,
      wind: new WindSystem(),
      isNight: () => true
    });

    const hit = { position: new THREE.Vector3(1, 0, 1), normal: new THREE.Vector3(0, 1, 0) };
    manager.spawnFromPlacement('chanterelle', { surfaceHits: [hit] });
    manager.spawnFromPlacement('porcini', { surfaceHits: [hit] });
    manager.spawnFromPlacement('sunflower', { surfaceHits: [hit] });
    manager.spawnFromPlacement('bluebell', { surfaceHits: [hit] });

    expect(manager.getCount()).toBe(4);
    expect(manager.getCountByCategory('mushrooms')).toBe(2);
    expect(manager.getCountByCategory('plants')).toBe(2);

    const removedMushrooms = manager.removeByCategory('mushrooms');
    expect(removedMushrooms).toBe(2);
    expect(manager.getCountByCategory('mushrooms')).toBe(0);
    // Pflanzen bleiben vollständig erhalten!
    expect(manager.getCountByCategory('plants')).toBe(2);
    expect(manager.getCount()).toBe(2);
    manager.clear();
  });

  it('richtet ein Reh exakt entlang der gezeichneten Linie (Start=Schwanz -> Ende=Kopf) aus', () => {
    const registry = createDefaultObjectRegistry();
    const scene = new THREE.Scene();
    const manager = new SceneObjectManager(scene, registry, {
      getSkeleton: () => null,
      wind: new WindSystem(),
      isNight: () => false
    });

    const tailHit = { position: new THREE.Vector3(0, 0, 0), normal: new THREE.Vector3(0, 1, 0) };
    const headHit = { position: new THREE.Vector3(2, 0, 0), normal: new THREE.Vector3(0, 1, 0) };
    const stag = manager.spawnFromPlacement('stag', { surfaceHits: [tailHit, headHit] }, 42);

    expect(stag).not.toBeNull();
    // Richtung +X entspricht atan2(2, 0) = +PI/2
    expect(stag!.object3D.rotation.y).toBeCloseTo(Math.PI / 2, 3);

    // Hase & Dachs nutzen dieselbe Ausrichtung (Start=Schwanz -> Ende=Kopf) und animieren sauber
    const rabbit = manager.spawnFromPlacement('rabbit', { surfaceHits: [tailHit, headHit] }, 77);
    expect(rabbit).not.toBeNull();
    expect(rabbit!.object3D.rotation.y).toBeCloseTo(Math.PI / 2, 3);

    const badger = manager.spawnFromPlacement('badger', { surfaceHits: [tailHit, headHit] }, 88);
    expect(badger).not.toBeNull();
    expect(badger!.object3D.rotation.y).toBeCloseTo(Math.PI / 2, 3);

    const mole = manager.spawnFromPlacement('mole', { surfaceHits: [tailHit, headHit] }, 99);
    expect(mole).not.toBeNull();
    expect(mole!.object3D.rotation.y).toBeCloseTo(Math.PI / 2, 3);

    for (let step = 0; step < 80; step++) {
      manager.update(0.15, step * 0.15);
    }

    manager.clear();
  });

  it('lässt sich problemlos um ein neues benutzerdefiniertes Plugin erweitern', () => {
    const registry = createDefaultObjectRegistry();
    const lanternPlugin: SceneObjectPlugin = {
      id: 'fairy-lantern',
      label: 'Märchen-Laterne',
      hint: 'An einen Ast hängen',
      icon: '🏮',
      category: 'magic',
      placementMode: 'branch-perch',
      createFromPlacement(id, seed, payload) {
        const pos = payload.perchPoint?.position ?? new THREE.Vector3(0, 3, 0);
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, 0.2), new THREE.MeshBasicMaterial());
        mesh.position.copy(pos);
        return {
          id,
          pluginId: 'fairy-lantern',
          seed,
          object3D: mesh,
          anchorPosition: pos.clone(),
          data: { x: pos.x, y: pos.y, z: pos.z },
          dispose() {
            mesh.geometry.dispose();
            (mesh.material as THREE.Material).dispose();
          }
        };
      },
      createFromData(id, seed, data) {
        return this.createFromPlacement(
          id,
          seed,
          {
            perchPoint: {
              id: 'p0',
              segmentId: 0,
              position: new THREE.Vector3(Number(data.x), Number(data.y), Number(data.z)),
              normal: new THREE.Vector3(0, 1, 0),
              tangent: new THREE.Vector3(1, 0, 0),
              radius: 0.1,
              occupiedBy: null
            }
          },
          { getSkeleton: () => null, wind: new WindSystem(), isNight: () => true }
        );
      }
    };

    registry.register(lanternPlugin);
    expect(registry.get('fairy-lantern')).toBeDefined();

    const scene = new THREE.Scene();
    const manager = new SceneObjectManager(scene, registry, {
      getSkeleton: () => null,
      wind: new WindSystem(),
      isNight: () => true
    });

    const created = manager.spawnFromPlacement('fairy-lantern', {});
    expect(created).not.toBeNull();
    expect(manager.getCount()).toBe(1);

    const serialized = manager.serialize();
    expect(serialized).toHaveLength(1);
    expect(serialized[0].pluginId).toBe('fairy-lantern');

    manager.loadSerialized(serialized);
    expect(manager.getCount()).toBe(1);
    manager.clear();
  });
});
