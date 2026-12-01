import * as THREE from 'three';
import { createRng, randRange } from '../../utils/rng';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';

export interface SerializedGroundMushroomSpot {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

type MushroomVariety = 'fly-agaric' | 'chanterelle' | 'porcini';

function createFlyAgaricCapGeom(): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.001, 0.145),
      new THREE.Vector2(0.085, 0.138),
      new THREE.Vector2(0.16, 0.095),
      new THREE.Vector2(0.2, 0.03),
      new THREE.Vector2(0.185, 0.0),
      new THREE.Vector2(0.04, 0.022)
    ],
    12
  );
}

function createFlyAgaricStemGeom(): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.058, 0.0),
      new THREE.Vector2(0.044, 0.1),
      new THREE.Vector2(0.036, 0.19),
      new THREE.Vector2(0.042, 0.25)
    ],
    8
  );
}

/** Trichterförmiger, welliger goldgelber Pfifferling */
function createChanterelleGeom(): THREE.BufferGeometry {
  const geom = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.032, 0.0),
      new THREE.Vector2(0.038, 0.09),
      new THREE.Vector2(0.068, 0.17),
      new THREE.Vector2(0.145, 0.235),
      new THREE.Vector2(0.165, 0.228),
      new THREE.Vector2(0.095, 0.205),
      new THREE.Vector2(0.025, 0.175),
      new THREE.Vector2(0.001, 0.168)
    ],
    14
  );
  // Typisch welligen Rand des Pfifferlings herausarbeiten
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (y > 0.18 && r > 0.06) {
      const a = Math.atan2(z, x);
      const wave = Math.sin(a * 5) * 0.018 + Math.cos(a * 3) * 0.012;
      pos.setY(i, y + wave * (r / 0.16));
    }
  }
  geom.computeVertexNormals();
  return geom;
}

/** Kräftiger, bauchiger Steinpilz-Stiel & kastanienbrauner praller Hut */
function createPorciniStemGeom(): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.072, 0.0),
      new THREE.Vector2(0.105, 0.065),
      new THREE.Vector2(0.092, 0.14),
      new THREE.Vector2(0.068, 0.21)
    ],
    10
  );
}

function createPorciniCapGeom(): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.001, 0.16),
      new THREE.Vector2(0.1, 0.155),
      new THREE.Vector2(0.185, 0.115),
      new THREE.Vector2(0.22, 0.045),
      new THREE.Vector2(0.205, 0.0),
      new THREE.Vector2(0.065, 0.015)
    ],
    14
  );
}

function buildGroundMushroomInstance(
  id: string,
  pluginId: string,
  variety: MushroomVariety,
  seed: number,
  spots: SerializedGroundMushroomSpot[]
): PlacedObjectInstance | null {
  if (spots.length === 0) return null;

  const rng = createRng(seed);
  const group = new THREE.Group();
  group.name = id;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const trackG = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackM = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  let glowMat: THREE.MeshStandardMaterial | null = null;
  const up = new THREE.Vector3(0, 1, 0);
  const anchorPos = new THREE.Vector3();

  if (variety === 'fly-agaric') {
    const capGeom = trackG(createFlyAgaricCapGeom());
    const stemGeom = trackG(createFlyAgaricStemGeom());
    const spotGeom = trackG(new THREE.SphereGeometry(0.023, 6, 6));

    const stemMat = trackM(new THREE.MeshStandardMaterial({ color: 0xf7efe0, roughness: 0.86 }));
    const capMat = trackM(
      new THREE.MeshStandardMaterial({
        color: 0xd9343c,
        emissive: new THREE.Color(0xff5247),
        emissiveIntensity: 0.16,
        roughness: 0.52
      })
    );
    const dotMat = trackM(
      new THREE.MeshStandardMaterial({
        color: 0xfffaf0,
        emissive: new THREE.Color(0xffe0b2),
        emissiveIntensity: 0.28,
        roughness: 0.45
      })
    );
    glowMat = dotMat;

    for (const s of spots) {
      anchorPos.x += s.x;
      anchorPos.y += s.y;
      anchorPos.z += s.z;
      const growDir = new THREE.Vector3(s.nx, s.ny, s.nz).normalize().lerp(up, 0.72).normalize();
      const clusterCount = 2 + Math.floor(rng() * 3);
      for (let i = 0; i < clusterCount; i++) {
        const mGroup = new THREE.Group();
        const scale = i === 0 ? randRange(rng, 0.95, 1.4) : randRange(rng, 0.52, 0.95);
        mGroup.position.set(
          s.x + (i === 0 ? 0 : randRange(rng, -0.18, 0.18)),
          s.y - 0.02,
          s.z + (i === 0 ? 0 : randRange(rng, -0.18, 0.18))
        );
        mGroup.quaternion.setFromUnitVectors(up, growDir);
        mGroup.rotateY(rng() * Math.PI * 2);
        mGroup.rotateZ(randRange(rng, -0.15, 0.15));
        mGroup.scale.setScalar(scale);

        const stem = new THREE.Mesh(stemGeom, stemMat);
        stem.castShadow = true;
        mGroup.add(stem);

        const cap = new THREE.Mesh(capGeom, capMat);
        cap.position.y = 0.23;
        cap.castShadow = true;
        mGroup.add(cap);

        for (let d = 0; d < 6; d++) {
          const a = (d / 6) * Math.PI * 2 + randRange(rng, -0.25, 0.25);
          const r = randRange(rng, 0.05, 0.14);
          const dot = new THREE.Mesh(spotGeom, dotMat);
          dot.position.set(Math.cos(a) * r, 0.23 + (0.14 - r * 0.52), Math.sin(a) * r);
          dot.scale.set(1, 0.48, 1);
          mGroup.add(dot);
        }
        group.add(mGroup);
      }
    }
  } else if (variety === 'chanterelle') {
    const chanGeom = trackG(createChanterelleGeom());
    const chanMat = trackM(
      new THREE.MeshStandardMaterial({
        color: 0xf0ae2b,
        emissive: new THREE.Color(0xffb830),
        emissiveIntensity: 0.24,
        roughness: 0.62
      })
    );
    glowMat = chanMat;

    for (const s of spots) {
      anchorPos.x += s.x;
      anchorPos.y += s.y;
      anchorPos.z += s.z;
      const growDir = new THREE.Vector3(s.nx, s.ny, s.nz).normalize().lerp(up, 0.78).normalize();
      // Pfifferlinge wachsen gern in dichten goldgelben Grüppchen
      const clusterCount = 4 + Math.floor(rng() * 3);
      for (let i = 0; i < clusterCount; i++) {
        const mesh = new THREE.Mesh(chanGeom, chanMat);
        const scale = randRange(rng, 0.65, 1.25);
        mesh.position.set(
          s.x + randRange(rng, -0.2, 0.2),
          s.y - 0.02,
          s.z + randRange(rng, -0.2, 0.2)
        );
        mesh.quaternion.setFromUnitVectors(up, growDir);
        mesh.rotateY(rng() * Math.PI * 2);
        mesh.rotateZ(randRange(rng, -0.22, 0.22));
        mesh.scale.setScalar(scale);
        mesh.castShadow = true;
        group.add(mesh);
      }
    }
  } else {
    // Steinpilz: stämmiger heller Stiel + stattlicher kastanienbrauner Hut
    const stemGeom = trackG(createPorciniStemGeom());
    const capGeom = trackG(createPorciniCapGeom());
    const stemMat = trackM(new THREE.MeshStandardMaterial({ color: 0xe6d6bc, roughness: 0.9 }));
    const capMat = trackM(new THREE.MeshStandardMaterial({ color: 0x7a4626, roughness: 0.58 }));

    for (const s of spots) {
      anchorPos.x += s.x;
      anchorPos.y += s.y;
      anchorPos.z += s.z;
      const growDir = new THREE.Vector3(s.nx, s.ny, s.nz).normalize().lerp(up, 0.8).normalize();
      const clusterCount = 2 + Math.floor(rng() * 2);
      for (let i = 0; i < clusterCount; i++) {
        const mGroup = new THREE.Group();
        const scale = i === 0 ? randRange(rng, 1.05, 1.48) : randRange(rng, 0.62, 1.0);
        mGroup.position.set(
          s.x + (i === 0 ? 0 : randRange(rng, -0.22, 0.22)),
          s.y - 0.02,
          s.z + (i === 0 ? 0 : randRange(rng, -0.22, 0.22))
        );
        mGroup.quaternion.setFromUnitVectors(up, growDir);
        mGroup.rotateY(rng() * Math.PI * 2);
        mGroup.rotateZ(randRange(rng, -0.1, 0.1));
        mGroup.scale.setScalar(scale);

        const stem = new THREE.Mesh(stemGeom, stemMat);
        stem.castShadow = true;
        mGroup.add(stem);

        const cap = new THREE.Mesh(capGeom, capMat);
        cap.position.y = 0.18;
        cap.castShadow = true;
        mGroup.add(cap);

        group.add(mGroup);
      }
    }
  }

  anchorPos.divideScalar(spots.length);
  const pulsePhase = rng() * Math.PI * 2;

  return {
    id,
    pluginId,
    seed,
    object3D: group,
    anchorPosition: anchorPos,
    data: { spots },
    update(_dt: number, elapsed: number, ctx: ObjectSceneContext) {
      if (!glowMat) return;
      const nightBoost = ctx.isNight() ? 1.0 : 0.2;
      const pulse = 0.8 + Math.sin(elapsed * 1.8 + pulsePhase) * 0.2;
      glowMat.emissiveIntensity = (variety === 'chanterelle' ? 0.42 : 0.55) * nightBoost * pulse;
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    }
  };
}

function makeMushroomPlugin(
  id: string,
  label: string,
  icon: string,
  hint: string,
  variety: MushroomVariety
): SceneObjectPlugin {
  return {
    id,
    label,
    hint,
    icon,
    category: 'mushrooms',
    placementMode: 'surface-paint',

    createFromPlacement(instId: string, seed: number, payload: PlacementPayload) {
      const hits = payload.surfaceHits ?? [];
      if (hits.length === 0) return null;
      const spots: SerializedGroundMushroomSpot[] = hits.map((h) => ({
        x: h.position.x,
        y: h.position.y,
        z: h.position.z,
        nx: h.normal.x,
        ny: h.normal.y,
        nz: h.normal.z
      }));
      return buildGroundMushroomInstance(instId, id, variety, seed, spots);
    },

    createFromData(instId: string, seed: number, data: Record<string, unknown>) {
      const spots = Array.isArray(data.spots) ? (data.spots as SerializedGroundMushroomSpot[]) : [];
      return buildGroundMushroomInstance(instId, id, variety, seed, spots);
    }
  };
}

/** Behält die ID 'mushroom' für Abwärtskompatibilität gespeicherter Szenen bei */
export const MushroomPlugin = makeMushroomPlugin(
  'mushroom',
  'Fliegenpilz',
  '🍄',
  'An Wurzeln oder Waldboden malen, um leuchtend rote Fliegenpilze wachsen zu lassen.',
  'fly-agaric'
);

export const ChanterellePlugin = makeMushroomPlugin(
  'chanterelle',
  'Pfifferling',
  '💛',
  'Am Waldboden oder Moos malen, um goldgelbe, trichterförmige Pfifferling-Grüppchen zu setzen.',
  'chanterelle'
);

export const PorciniPlugin = makeMushroomPlugin(
  'porcini',
  'Steinpilz',
  '🟤',
  'Am Stammfuß oder Waldboden malen, um kräftige Steinpilze mit braunem Hut zu setzen.',
  'porcini'
);
