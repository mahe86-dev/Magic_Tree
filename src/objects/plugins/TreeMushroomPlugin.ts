import * as THREE from 'three';
import { createRng, randRange } from '../../utils/rng';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';

interface SerializedShelfSpot {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

/**
 * Erzeugt eine halbkreisförmige, leicht wellige Konsolen-/Baumpilz-Geometrie
 * (wächst waagerecht aus der Rinde entlang +Z).
 */
function createBracketShelfGeometry(): THREE.BufferGeometry {
  const geom = new THREE.CylinderGeometry(0.24, 0.19, 0.055, 12, 1, false, -Math.PI * 0.5, Math.PI);
  // Zylinder so drehen & verschieben, dass die flache Rückseite im Stamm steckt und der Fächer nach +Z ragt
  geom.rotateY(Math.PI * 0.5);
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const dist = Math.hypot(x, z);
    // Organischer welliger Rand & leicht gewölbte Oberseite
    const ripple = Math.sin(Math.atan2(x, Math.max(0.01, z)) * 5) * 0.012 * (dist / 0.24);
    const dome = y > 0 ? Math.max(0, 1 - dist / 0.28) * 0.032 : 0;
    pos.setXYZ(i, x * 1.15, y + ripple + dome, z * 0.95);
  }
  geom.computeVertexNormals();
  return geom;
}

function buildTreeMushroomInstance(
  id: string,
  seed: number,
  spots: SerializedShelfSpot[]
): PlacedObjectInstance | null {
  if (spots.length === 0) return null;

  const rng = createRng(seed);
  const group = new THREE.Group();
  group.name = id;

  const shelfGeom = createBracketShelfGeometry();
  const rimGeom = new THREE.TorusGeometry(0.2, 0.014, 6, 12, Math.PI);
  rimGeom.rotateX(Math.PI * 0.5);
  rimGeom.rotateZ(Math.PI);

  const topPalette = [0xc97b3e, 0xa85d32, 0xd4964e, 0x8e4c2b];
  const topMat = new THREE.MeshStandardMaterial({
    color: topPalette[Math.floor(rng() * topPalette.length)],
    roughness: 0.82,
    metalness: 0.03
  });

  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xf4e3c1,
    emissive: new THREE.Color(0xffdfa0),
    emissiveIntensity: 0.25,
    roughness: 0.65
  });

  const anchorPos = new THREE.Vector3();

  for (const s of spots) {
    anchorPos.x += s.x;
    anchorPos.y += s.y;
    anchorPos.z += s.z;

    // Ausrichtung waagerecht aus der Rinde heraus (horizontale Normale bevorzugen)
    const horizNormal = new THREE.Vector3(s.nx, 0, s.nz);
    if (horizNormal.lengthSq() < 0.04) {
      const a = rng() * Math.PI * 2;
      horizNormal.set(Math.cos(a), 0, Math.sin(a));
    } else {
      horizNormal.normalize();
    }

    const baseYaw = Math.atan2(horizNormal.x, horizNormal.z);

    // 3–5 schichtweise gestapelte Konsolenpilze wie eine kleine Märchen-Treppe an der Rinde
    const tierCount = 3 + Math.floor(rng() * 3);
    for (let t = 0; t < tierCount; t++) {
      const shelfGroup = new THREE.Group();
      const yOffset = (t - (tierCount - 1) * 0.5) * randRange(rng, 0.09, 0.14);
      const sideOffset = randRange(rng, -0.1, 0.1);
      const sideVec = new THREE.Vector3(-horizNormal.z, 0, horizNormal.x);

      shelfGroup.position
        .set(s.x, s.y + yOffset, s.z)
        .addScaledVector(sideVec, sideOffset)
        .addScaledVector(horizNormal, -0.02);

      shelfGroup.rotation.y = baseYaw + randRange(rng, -0.35, 0.35);
      shelfGroup.rotation.x = randRange(rng, -0.08, 0.1);

      const scale = (t === 1 ? randRange(rng, 1.05, 1.45) : randRange(rng, 0.6, 1.15));
      shelfGroup.scale.set(scale, scale * randRange(rng, 0.8, 1.15), scale);

      const shelf = new THREE.Mesh(shelfGeom, topMat);
      shelf.castShadow = true;
      shelf.receiveShadow = true;
      shelfGroup.add(shelf);

      // Heller Wachstumsrand an der Außenkante (leichtes Märchen-Leuchten bei Nacht)
      const rim = new THREE.Mesh(rimGeom, rimMat);
      rim.position.set(0, -0.008, 0.02);
      rim.scale.set(1.22, 1.0, 0.96);
      shelfGroup.add(rim);

      group.add(shelfGroup);
    }
  }

  anchorPos.divideScalar(spots.length);
  const phase = rng() * Math.PI * 2;

  return {
    id,
    pluginId: 'tree-mushroom',
    seed,
    object3D: group,
    anchorPosition: anchorPos,
    data: { spots },
    update(_dt: number, elapsed: number, ctx: ObjectSceneContext) {
      const nightFactor = ctx.isNight() ? 0.65 : 0.1;
      const pulse = 0.8 + Math.sin(elapsed * 1.5 + phase) * 0.2;
      rimMat.emissiveIntensity = nightFactor * pulse;
    },
    dispose() {
      shelfGeom.dispose();
      rimGeom.dispose();
      topMat.dispose();
      rimMat.dispose();
    }
  };
}

export const TreeMushroomPlugin: SceneObjectPlugin = {
  id: 'tree-mushroom',
  label: 'Baumpilz',
  hint: 'An Stamm oder dicke Äste streichen, um schichtweise fächerförmige Baumpilze wachsen zu lassen.',
  icon: '🪵',
  category: 'mushrooms',
  placementMode: 'surface-paint',

  createFromPlacement(id: string, seed: number, payload: PlacementPayload) {
    const hits = payload.surfaceHits ?? [];
    if (hits.length === 0) return null;
    const spots: SerializedShelfSpot[] = hits.map((h) => ({
      x: h.position.x,
      y: h.position.y,
      z: h.position.z,
      nx: h.normal.x,
      ny: h.normal.y,
      nz: h.normal.z
    }));
    return buildTreeMushroomInstance(id, seed, spots);
  },

  createFromData(id: string, seed: number, data: Record<string, unknown>) {
    const spots = Array.isArray(data.spots) ? (data.spots as SerializedShelfSpot[]) : [];
    return buildTreeMushroomInstance(id, seed, spots);
  }
};
