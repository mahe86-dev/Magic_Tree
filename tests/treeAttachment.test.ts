import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { WindSystem } from '../src/core/WindSystem';
import { SceneObjectManager } from '../src/objects/ObjectRegistry';
import { createDefaultObjectRegistry } from '../src/objects/plugins';
import { findClosestSkeletonSegment } from '../src/objects/treeAttachment';
import type { PlacementPayload } from '../src/objects/types';
import { createPresetSketch } from '../src/tree/species';
import { generateTreeFromSketch } from '../src/tree/TreeGenerator';
import type { TreeSkeleton } from '../src/tree/types';

interface Spot {
  x: number;
  y: number;
  z: number;
}

const GROUND_Y = 0;
const growOak = (seed: number): TreeSkeleton =>
  generateTreeFromSketch('oak', createPresetSketch('oak'), seed).skeleton;

function createManager(initial: TreeSkeleton) {
  const tree = { skeleton: initial };
  const manager = new SceneObjectManager(new THREE.Scene(), createDefaultObjectRegistry(), {
    getSkeleton: () => tree.skeleton,
    wind: new WindSystem(),
    isNight: () => false,
    getGroundHeight: () => GROUND_Y
  });
  const regrow = (next: TreeSkeleton): void => {
    const previous = tree.skeleton;
    tree.skeleton = next;
    manager.notifyTreeChanged(next, previous);
  };
  return { manager, regrow };
}

const dataOf = <T>(manager: SceneObjectManager, index = 0): T =>
  manager.serialize()[index].data as T;

const distToAxis = (p: Spot, skeleton: TreeSkeleton): number => {
  const point = new THREE.Vector3(p.x, p.y, p.z);
  const proj = new THREE.Vector3();
  return Math.min(
    ...skeleton.segments.map((s) =>
      new THREE.Line3(s.start, s.end).closestPointToPoint(point, true, proj).distanceTo(point)
    )
  );
};

const distToBark = (p: Spot, skeleton: TreeSkeleton): number =>
  findClosestSkeletonSegment(new THREE.Vector3(p.x, p.y, p.z), skeleton)!.distToSurface;

/** Rindenpunkte auf dünneren Ästen, die es nach dem Variieren so nicht mehr gibt. */
function barkHits(skeleton: TreeSkeleton, count: number) {
  return skeleton.segments
    .filter((s) => !s.isTrunk && s.depth >= 4)
    .filter((_, i, all) => i % Math.floor(all.length / count) === 0)
    .slice(-count)
    .map((s) => {
      const axis = s.start.clone().lerp(s.end, 0.5);
      const dir = s.end.clone().sub(s.start).normalize();
      const normal = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 0, 1)).normalize();
      const radius = (s.radiusStart + s.radiusEnd) / 2;
      return { position: axis.addScaledVector(normal, radius), normal };
    });
}

describe('Pflanzen & Pilze nach „Variieren“', () => {
  const oldTree = growOak(1337);

  it('hängt Lianen und Girlanden an die Äste des neuen Baums', () => {
    const { manager, regrow } = createManager(oldTree);
    const ends = oldTree.segments.filter((s) => !s.isTrunk && s.depth >= 5).map((s) => s.end);
    const left = ends.reduce((a, b) => (b.x < a.x ? b : a));
    const right = ends.reduce((a, b) => (b.x > a.x ? b : a));
    manager.spawnFromPlacement('liana', {
      branchAnchors: ends.slice(0, 6).map((position) => ({ position, segmentId: 0, dropLength: 1.5 })),
      branchArches: [{ start: left, end: right, sag: 0.8 }]
    });

    for (const seed of [4711, 7, 2024]) {
      const next = growOak(seed);
      regrow(next);
      const data = dataOf<{ anchors: Spot[]; arches: Array<Record<string, number>> }>(manager);
      expect(data.anchors).toHaveLength(6);
      for (const a of data.anchors) expect(distToAxis(a, next)).toBeLessThan(1e-3);
      const [arch] = data.arches;
      expect(distToAxis({ x: arch.sx, y: arch.sy, z: arch.sz }, next)).toBeLessThan(1e-3);
      expect(distToAxis({ x: arch.ex, y: arch.ey, z: arch.ez }, next)).toBeLessThan(1e-3);
    }
  });

  it.each(['moss', 'tree-mushroom', 'porcini'])('setzt %s auf die neue Rinde um', (pluginId) => {
    const { manager, regrow } = createManager(oldTree);
    manager.spawnFromPlacement(pluginId, { surfaceHits: barkHits(oldTree, 5) });
    const before = dataOf<{ spots: Spot[] }>(manager).spots;
    const next = growOak(4711);
    expect(Math.max(...before.map((s) => distToBark(s, next)))).toBeGreaterThan(0.1);

    regrow(next);
    const after = dataOf<{ spots: Spot[] }>(manager).spots;
    expect(after).toHaveLength(before.length);
    for (const s of after) expect(distToBark(s, next)).toBeLessThan(0.01);
  });

  it('lässt Efeu durchgehend auf der neuen Rinde weiterklettern', () => {
    const { manager, regrow } = createManager(oldTree);
    const trunk = oldTree.segments.find((s) => s.isTrunk && s.start.y > 0.8)!;
    const position = trunk.start.clone().add(new THREE.Vector3(0, 0, trunk.radiusStart));
    manager.spawnFromPlacement(
      'ivy',
      { surfaceHits: [{ position, normal: new THREE.Vector3(0, 0, 1) }] },
      11
    );

    const check = (skeleton: TreeSkeleton): void => {
      const { vines } = dataOf<{ vines: Array<{ nodes: Spot[] }> }>(manager);
      expect(vines.length).toBeGreaterThan(1);
      for (const { nodes } of vines) {
        for (const n of nodes) expect(distToBark(n, skeleton)).toBeLessThan(0.05);
        for (let i = 1; i < nodes.length; i++) {
          const a = nodes[i - 1];
          const b = nodes[i];
          // Keine Sprünge quer durch die Luft
          expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(0.75);
        }
      }
    };

    check(oldTree);
    for (const seed of [4711, 7, 2024]) {
      const next = growOak(seed);
      regrow(next);
      check(next);
    }
  });

  it('verschiebt nichts, was auf dem Waldboden oder auf Steinen wächst', () => {
    const { manager, regrow } = createManager(oldTree);
    const up = new THREE.Vector3(0, 1, 0);
    const placements: Array<[string, PlacementPayload]> = [
      ['mushroom', { surfaceHits: [{ position: new THREE.Vector3(0.9, GROUND_Y + 0.03, 0.65), normal: up }] }],
      ['moss', { surfaceHits: [{ position: new THREE.Vector3(-1.1, GROUND_Y, 0.4), normal: up }] }],
      ['ivy', { surfaceHits: [{ position: new THREE.Vector3(5, 0.6, 2), normal: up }] }]
    ];
    for (const [id, payload] of placements) manager.spawnFromPlacement(id, payload, 5);
    const before = JSON.stringify(manager.serialize());
    regrow(growOak(4711));
    expect(JSON.stringify(manager.serialize())).toBe(before);
  });

  it('holt beim Laden alte, schwebend gespeicherte Lianen zurück an den Baum', () => {
    const { manager } = createManager(oldTree);
    const data = { anchors: [{ x: 5.5, y: 4, z: 3, dropLength: 1 }], arches: [] };
    manager.loadSerialized([{ id: 'obj-liana-1', pluginId: 'liana', seed: 1, data }]);
    const { anchors } = dataOf<{ anchors: Spot[] }>(manager);
    expect(distToAxis(anchors[0], oldTree)).toBeLessThan(1e-3);
  });

  it('verändert beim Speichern und Laden auf demselben Baum nichts', () => {
    const { manager } = createManager(oldTree);
    const hits = barkHits(oldTree, 4);
    for (const id of ['moss', 'tree-mushroom', 'ivy', 'porcini']) {
      manager.spawnFromPlacement(id, { surfaceHits: hits }, 3);
    }
    const saved = JSON.parse(JSON.stringify(manager.serialize()));
    manager.loadSerialized(saved);
    expect(JSON.parse(JSON.stringify(manager.serialize()))).toEqual(saved);
  });
});
