import * as THREE from 'three';
import { applyTopSnowShader, type SnowUniform } from '../../environment/snowShader';
import { createRng, randRange } from '../../utils/rng';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';
import { reattachSurfaceSpots } from '../treeAttachment';

interface SerializedMossSpot {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

function buildMossInstance(
  id: string,
  seed: number,
  spots: SerializedMossSpot[],
  snowUniform?: SnowUniform
): PlacedObjectInstance | null {
  if (spots.length === 0) return null;

  const rng = createRng(seed);
  const puffGeom = new THREE.IcosahedronGeometry(0.11, 1);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.96,
    metalness: 0.0,
    flatShading: true
  });
  applyTopSnowShader(mat, snowUniform, {
    maxCover: 0.82,
    minSlopeY: 0.25,
    maxSlopeY: 0.78,
    cacheTag: 'moss_snow'
  });

  const puffsPerSpot = 7;
  const total = spots.length * puffsPerSpot;
  const inst = new THREE.InstancedMesh(puffGeom, mat, total);
  inst.name = id;
  inst.receiveShadow = true;

  const palette = [
    new THREE.Color(0x3f7a38),
    new THREE.Color(0x52913c),
    new THREE.Color(0x6da844),
    new THREE.Color(0x2f6130)
  ];

  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const normal = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const bitangent = new THREE.Vector3();
  const anchorPos = new THREE.Vector3();

  let idx = 0;
  for (const spot of spots) {
    anchorPos.x += spot.x;
    anchorPos.y += spot.y;
    anchorPos.z += spot.z;

    normal.set(spot.nx, spot.ny, spot.nz).normalize();
    const ref = Math.abs(normal.dot(up)) > 0.92 ? new THREE.Vector3(1, 0, 0) : up;
    tangent.crossVectors(normal, ref).normalize();
    bitangent.crossVectors(normal, tangent).normalize();

    for (let i = 0; i < puffsPerSpot; i++) {
      const ox = randRange(rng, -0.2, 0.2);
      const oz = randRange(rng, -0.2, 0.2);
      dummy.position
        .set(spot.x, spot.y, spot.z)
        .addScaledVector(tangent, ox)
        .addScaledVector(bitangent, oz)
        .addScaledVector(normal, 0.008);

      dummy.quaternion.setFromUnitVectors(up, normal);
      dummy.rotateY(rng() * Math.PI * 2);

      const s = randRange(rng, 0.55, 1.15);
      // Flach & samtig an die Rinde/Oberfläche geschmiegt
      dummy.scale.set(s * randRange(rng, 0.9, 1.35), s * 0.18, s * randRange(rng, 0.9, 1.35));
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);

      const col = palette[Math.floor(rng() * palette.length)].clone();
      col.offsetHSL(randRange(rng, -0.02, 0.02), randRange(rng, -0.05, 0.06), randRange(rng, -0.04, 0.06));
      inst.setColorAt(idx, col);
      idx++;
    }
  }

  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  anchorPos.divideScalar(spots.length);

  return {
    id,
    pluginId: 'moss',
    seed,
    object3D: inst,
    anchorPosition: anchorPos,
    data: { spots },
    dispose() {
      puffGeom.dispose();
      mat.dispose();
    }
  };
}

export const MossPlugin: SceneObjectPlugin = {
  id: 'moss',
  label: 'Moos',
  hint: 'Über Stamm, Wurzeln, Äste, Steine oder Boden streichen, um feine Moospolster zu malen.',
  icon: '🍀',
  category: 'plants',
  placementMode: 'surface-paint',
  movement: 'fixed',
  canTurn: false,

  createFromPlacement(id: string, seed: number, payload: PlacementPayload, ctx: ObjectSceneContext) {
    const hits = payload.surfaceHits ?? [];
    if (hits.length === 0) return null;
    const spots: SerializedMossSpot[] = hits.map((h) => ({
      x: h.position.x,
      y: h.position.y,
      z: h.position.z,
      nx: h.normal.x,
      ny: h.normal.y,
      nz: h.normal.z
    }));
    return buildMossInstance(id, seed, spots, ctx.snowUniform);
  },

  createFromData(id: string, seed: number, data: Record<string, unknown>, ctx: ObjectSceneContext) {
    const spots = Array.isArray(data.spots) ? (data.spots as SerializedMossSpot[]) : [];
    return buildMossInstance(id, seed, spots, ctx.snowUniform);
  },

  adaptDataToTree(data, _seed, change) {
    const spots = Array.isArray(data.spots) ? (data.spots as SerializedMossSpot[]) : [];
    const moved = reattachSurfaceSpots(spots, change);
    return moved ? { ...data, spots: moved } : null;
  }
};
