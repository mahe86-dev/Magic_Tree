import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { WindSystem } from '../src/core/WindSystem';
import { SceneObjectManager } from '../src/objects/ObjectRegistry';
import { createDefaultObjectRegistry } from '../src/objects/plugins';
import type { SceneObjectPlugin } from '../src/objects/types';

describe('ObjectRegistry & modulare Erweiterbarkeit', () => {
  it('enthält alle 17 Baukasten-Plugins sauber in Kategorien gruppiert', () => {
    const registry = createDefaultObjectRegistry();
    expect(registry.getByCategory('animals').map((p) => p.id)).toEqual([
      'owl',
      'sparrow',
      'squirrel',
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
      'moss',
      'bluebell',
      'sunflower',
      'tulip',
      'daisy'
    ]);
    expect(registry.getByCategory('magic').map((p) => p.id)).toEqual(['firefly']);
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
