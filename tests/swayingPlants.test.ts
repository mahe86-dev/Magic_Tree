import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { WindSystem } from '../src/core/WindSystem';
import { SceneObjectManager } from '../src/objects/ObjectRegistry';
import { createDefaultObjectRegistry } from '../src/objects/plugins';
import { addSwayToVertexShader } from '../src/objects/swayingPlants';

const FLOWERS = ['bluebell', 'sunflower', 'tulip', 'daisy'];

function plantFlowers(pluginId: string, spotCount: number) {
  const manager = new SceneObjectManager(new THREE.Scene(), createDefaultObjectRegistry(), {
    getSkeleton: () => null,
    wind: new WindSystem(),
    isNight: () => false
  });
  const surfaceHits = Array.from({ length: spotCount }, (_, i) => ({
    position: new THREE.Vector3(i * 0.3, 0, 2),
    normal: new THREE.Vector3(0, 1, 0)
  }));
  const instance = manager.spawnFromPlacement(pluginId, { surfaceHits }, 7)!;
  const meshes: THREE.Mesh[] = [];
  instance.object3D.traverse((o) => {
    if (o instanceof THREE.Mesh) meshes.push(o);
  });
  return { manager, meshes };
}

describe('Gebündelte Blumen', () => {
  it.each(FLOWERS)('zeichnet eine ganze Wiese %s mit höchstens 4 Meshes', (id) => {
    const single = plantFlowers(id, 1).meshes;
    const meadow = plantFlowers(id, 40).meshes;
    expect(meadow.length).toBe(single.length);
    expect(meadow.length).toBeLessThanOrEqual(4);
  });

  it.each(FLOWERS)('lässt jede Blume um ihren eigenen Fußpunkt wiegen (%s)', (id) => {
    for (const mesh of plantFlowers(id, 12).meshes) {
      const foot = mesh.geometry.getAttribute('aSwayFoot');
      const yaw = mesh.geometry.getAttribute('aSwayYaw');
      const position = mesh.geometry.getAttribute('position');
      const instanced = mesh instanceof THREE.InstancedMesh;
      const count = instanced ? mesh.count : position.count;
      expect(foot.count).toBe(count);
      expect(yaw.count).toBe(count);

      const matrix = new THREE.Matrix4();
      const part = new THREE.Vector3();
      for (let i = 0; i < count; i++) {
        if (instanced) {
          mesh.getMatrixAt(i, matrix);
          part.setFromMatrixPosition(matrix);
        } else {
          part.fromBufferAttribute(position, i);
        }
        expect(Math.hypot(part.x - foot.getX(i), part.z - foot.getZ(i))).toBeLessThan(0.45);
        expect(part.y).toBeGreaterThanOrEqual(foot.getY(i) - 0.05);
      }
    }
  });

  it('behält auch geneigte Blumen im Sichtbereich, statt sie am Bildrand auszublenden', () => {
    const [mesh] = plantFlowers('sunflower', 5).meshes as THREE.InstancedMesh[];
    const tight = new THREE.Box3();
    const matrix = new THREE.Matrix4();
    mesh.geometry.computeBoundingBox();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      tight.union(mesh.geometry.boundingBox!.clone().applyMatrix4(matrix));
    }
    tight.expandByScalar(0.2);
    expect(mesh.boundingSphere!.containsPoint(tight.min)).toBe(true);
    expect(mesh.boundingSphere!.containsPoint(tight.max)).toBe(true);
  });

  it.each(['standard', 'depth'] as const)('greift in den Three.js-Shader „%s“ ein', (name) => {
    // Schlägt an, falls ein Three.js-Update die ersetzten Zeilen umbenennt
    const shader = addSwayToVertexShader(THREE.ShaderLib[name].vertexShader);
    expect(shader).toContain('mvPosition.xyz = aSwayFoot.xyz + swayRotate(');
    expect(shader.indexOf('attribute vec4 aSwayFoot')).toBeGreaterThan(-1);
    if (name === 'standard') expect(shader).toContain('transformedNormal = swayRotate(transformedNormal);');
  });

  it('gibt beim Entfernen alle Geometrien wieder frei', () => {
    const { manager, meshes } = plantFlowers('bluebell', 6);
    let freed = 0;
    for (const mesh of meshes) mesh.geometry.addEventListener('dispose', () => freed++);
    manager.clear();
    expect(freed).toBe(meshes.length);
  });
});
