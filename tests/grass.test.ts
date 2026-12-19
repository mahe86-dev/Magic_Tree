import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { WindSystem } from '../src/core/WindSystem';
import { grassDensityAt } from '../src/environment/GrassField';
import { GroundClearing } from '../src/environment/GroundClearing';
import { getShortGrassSpots } from '../src/objects/grassClearance';
import { createDefaultObjectRegistry } from '../src/objects/plugins';

function setup() {
  const ground = new GroundClearing(new THREE.Scene(), new WindSystem());
  const mesh = ground.group.getObjectByName('GrassField') as THREE.InstancedMesh;
  const matrix = new THREE.Matrix4();
  const tufts = () =>
    Array.from({ length: mesh.count }, (_, i) => {
      mesh.getMatrixAt(i, matrix);
      const e = matrix.elements;
      return { x: e[12], y: e[13], z: e[14], size: Math.hypot(e[4], e[5], e[6]) };
    });
  return { ground, mesh, tufts };
}

const stone = (x: number, z: number) => ({ x, z, radiusX: 1, radiusZ: 1, rotY: 0 });

describe('Gras auf der Lichtung', () => {
  it('steht auf dem Boden, lässt den Stamm frei und läuft zum Rand hin aus', () => {
    const { ground, tufts } = setup();
    for (const t of tufts()) {
      expect(Math.hypot(t.x, t.z)).toBeGreaterThan(1.3);
      expect(Math.abs(t.y - ground.getHeightAt(t.x, t.z))).toBeLessThan(0.05);
      expect(t.size).toBeGreaterThan(0);
    }
    expect(grassDensityAt(20, 0)).toBe(0);
    const inRing = (min: number, max: number) =>
      tufts().filter((t) => Math.hypot(t.x, t.z) >= min && Math.hypot(t.x, t.z) < max).length /
      (max ** 2 - min ** 2);
    expect(inRing(16, 20)).toBeLessThan(inRing(6, 10) * 0.3);
  });

  it('verschwindet unter Steinen und wächst nach, wenn der Stein weg ist', () => {
    const { ground, tufts } = setup();
    const before = tufts();
    ground.updateStoneFootprints([stone(5, 3)]);
    const covered = tufts().filter((t) => Math.hypot(t.x - 5, t.z - 3) < 1);
    expect(covered.length).toBeGreaterThan(0);
    covered.forEach((t) => expect(t.size).toBe(0));
    expect(tufts().filter((t) => t.size === 0).length).toBeLessThan(before.length / 10);

    ground.updateStoneFootprints([]);
    expect(tufts()).toEqual(before);
  });

  it('bleibt neben kleinen Objekten kurz, auch nach mehreren Änderungen', () => {
    const { ground, tufts } = setup();
    const before = tufts();
    const spot = { x: 4, z: 4, radius: 1 };
    ground.updateStoneFootprints([], [spot]);
    ground.updateStoneFootprints([], [spot]);
    let shortened = 0;
    tufts().forEach((t, i) => {
      const near = Math.hypot(t.x - 4, t.z - 4) < 1;
      if (near) shortened++;
      expect(t.size / before[i].size).toBeCloseTo(near ? 0.45 : 1, 4);
    });
    expect(shortened).toBeGreaterThan(0);
  });

  it('nimmt am Fuß der Halme die Farbe des Bodens an', () => {
    const { ground, mesh } = setup();
    const roots = mesh.geometry.getAttribute('aGround');
    expect(roots.count).toBe(mesh.count);
    const pos = ground.groundMesh.geometry.getAttribute('position');
    const color = ground.groundMesh.geometry.getAttribute('color');
    // Bodenpunkt mit dem nächstgelegenen Büschel vergleichen
    const matrix = new THREE.Matrix4();
    let best = { d: Infinity, diff: 1 };
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      for (let v = 0; v < pos.count; v += 1) {
        const d = Math.hypot(pos.getX(v) - matrix.elements[12], pos.getZ(v) - matrix.elements[14]);
        if (d < best.d) best = { d, diff: Math.abs(roots.getY(i) - color.getY(v)) };
      }
    }
    expect(best.d).toBeLessThan(0.1);
    expect(best.diff).toBeLessThan(0.02);
  });

  it('wechselt die Farbe mit der Jahreszeit', () => {
    const { ground, mesh } = setup();
    const { color } = mesh.material as THREE.MeshStandardMaterial;
    expect(color.g).toBeGreaterThan(color.r);
    ground.setSeason('autumn');
    ground.settle();
    expect(color.r).toBeGreaterThan(color.g);
    ground.setSeason('summer');
    for (let i = 0; i < 400; i++) ground.update(1 / 30);
    expect(color.g).toBeGreaterThan(color.r);
  });
});

describe('Kurzes Gras um kleine Objekte', () => {
  const flat = () => 0;

  it('berücksichtigt jede einzelne Pflanze und die Größe des Objekts', () => {
    const spots = [
      { x: 1, y: 0, z: 2 },
      { x: 3, y: 0.1, z: 4 }
    ];
    const normal = getShortGrassSpots([{ pluginId: 'daisy', data: { spots } }], flat);
    expect(normal.map(({ x, z }) => [x, z])).toEqual([[1, 2], [3, 4]]);
    const large = getShortGrassSpots([{ pluginId: 'daisy', data: { spots, scale: 2 } }], flat);
    expect(large[0].radius).toBeCloseTo(normal[0].radius * 2);
    expect(getShortGrassSpots([{ pluginId: 'rabbit', data: { x: 5, y: 0, z: 6 } }], flat)).toHaveLength(1);
  });

  it('lässt das Gras bei großen Tieren und bei Pilzen am Baum unverändert', () => {
    const data = { spots: [{ x: 1, y: 2, z: 1 }] };
    expect(getShortGrassSpots([{ pluginId: 'mushroom', data }], flat)).toEqual([]);
    expect(getShortGrassSpots([{ pluginId: 'stag', data: { x: 1, y: 0, z: 1 } }], flat)).toEqual([]);
  });

  it('kennt nur Objekte, die es wirklich gibt', () => {
    const registry = createDefaultObjectRegistry();
    for (const id of ['rabbit', 'badger', 'mushroom', 'chanterelle', 'porcini', 'bluebell', 'daisy', 'moss']) {
      expect(registry.get(id), id).toBeDefined();
      expect(getShortGrassSpots([{ pluginId: id, data: { x: 1, y: 0, z: 1 } }], flat), id).toHaveLength(1);
    }
  });
});
