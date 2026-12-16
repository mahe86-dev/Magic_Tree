import * as THREE from 'three';
import { applyTopSnowShader, type SnowUniform } from '../../environment/snowShader';
import { createRng, randRange } from '../../utils/rng';
import { readClusterTurn, turnAroundSpot, type ClusterTurn } from '../objectPose';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';
import { reattachSurfaceSpots } from '../treeAttachment';

interface SerializedShelfSpot {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

/**
 * Erzeugt eine komplett geschlossene, abgerundete Konsolen-/Baumpilz-Geometrie (ExtrudeGeometry)
 * ohne offene Rückseite oder Lücken – wächst waagerecht aus der Rinde entlang +Z.
 */
function createBracketShelfGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const radiusX = 0.25;
  const radiusZ = 0.22;
  const steps = 16;

  // Geschlossene halbrunde Fächerform (flache Rückseite bei y=-0.04 tief im Stamm verankert)
  shape.moveTo(-radiusX * 0.88, -0.04);
  for (let i = 0; i <= steps; i++) {
    const angle = Math.PI - (i / steps) * Math.PI; // PI (links) -> 0 (rechts)
    const wobble = 1 + Math.sin(angle * 5) * 0.06;
    const x = Math.cos(angle) * radiusX * wobble;
    const y = Math.sin(angle) * radiusZ * wobble;
    shape.lineTo(x, y);
  }
  shape.lineTo(radiusX * 0.88, -0.04);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.016,
    bevelSegments: 2,
    curveSegments: 12
  });

  // In die horizontale XZ-Ebene kippen (Fächer zeigt nach +Z, Oberseite nach +Y)
  geom.rotateX(Math.PI * 0.5);
  geom.translate(0, 0.024, 0);

  // Oberseite leicht nach oben wölben, Unterseite sanft verjüngen
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const dist = Math.hypot(x / radiusX, Math.max(0, z) / radiusZ);
    const dome = y > 0 ? Math.max(0, 1 - dist * 0.85) * 0.032 : 0;
    const ripple = Math.sin(Math.atan2(x, Math.max(0.02, z)) * 5) * 0.008 * Math.min(1, dist);
    pos.setXYZ(i, x, y + dome + ripple, z);
  }
  geom.computeVertexNormals();
  return geom;
}

function buildTreeMushroomInstance(
  id: string,
  seed: number,
  spots: SerializedShelfSpot[],
  turn: ClusterTurn,
  snowUniform?: SnowUniform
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
  applyTopSnowShader(topMat, snowUniform, {
    maxCover: 0.85,
    minSlopeY: 0.42,
    maxSlopeY: 0.82,
    cacheTag: 'tree_mushroom_snow'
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

    // 2–3 luftige Konsolenpilz-Etagen pro Stelle
    const tierCount = 2 + (rng() > 0.55 ? 1 : 0);
    for (let t = 0; t < tierCount; t++) {
      const shelfGroup = new THREE.Group();
      const yOffset = (t - (tierCount - 1) * 0.5) * randRange(rng, 0.12, 0.18);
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

      turnAroundSpot(shelfGroup, s, turn);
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
    data: { spots, ...turn },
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
  movement: 'bark',
  canTurn: false,

  createFromPlacement(id: string, seed: number, payload: PlacementPayload, ctx: ObjectSceneContext) {
    const hits = payload.surfaceHits ?? [];
    if (hits.length === 0) return null;
    // Ausdünnen (mind. 0.48m Abstand, max. 3 Gruppen pro Strich)
    const spots: SerializedShelfSpot[] = [];
    for (const h of hits) {
      if (spots.length >= 3) break;
      const tooClose = spots.some(
        (s) => Math.hypot(s.x - h.position.x, s.y - h.position.y, s.z - h.position.z) < 0.48
      );
      if (!tooClose) {
        spots.push({
          x: h.position.x,
          y: h.position.y,
          z: h.position.z,
          nx: h.normal.x,
          ny: h.normal.y,
          nz: h.normal.z
        });
      }
    }
    return buildTreeMushroomInstance(id, seed, spots, {}, ctx.snowUniform);
  },

  createFromData(id: string, seed: number, data: Record<string, unknown>, ctx: ObjectSceneContext) {
    const spots = Array.isArray(data.spots) ? (data.spots as SerializedShelfSpot[]) : [];
    return buildTreeMushroomInstance(id, seed, spots, readClusterTurn(data), ctx.snowUniform);
  },

  adaptDataToTree(data, _seed, change) {
    const spots = Array.isArray(data.spots) ? (data.spots as SerializedShelfSpot[]) : [];
    const moved = reattachSurfaceSpots(spots, change, true);
    return moved ? { ...data, spots: moved } : null;
  }
};
