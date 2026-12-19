import * as THREE from 'three';
import { applyTopSnowShader, type SnowUniform } from '../../environment/snowShader';
import { createRng, randRange } from '../../utils/rng';
import { settleBesideSpot } from '../groundFollow';
import { readClusterTurn, turnAroundSpot, type ClusterTurn } from '../objectPose';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';
import { reattachSurfaceSpots } from '../treeAttachment';

export interface SerializedGroundMushroomSpot {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

type MushroomVariety = 'fly-agaric' | 'chanterelle' | 'porcini';

/**
 * Profilpunkte laufen strikt von unten/innen -> Außenrand -> oben/Mitte,
 * damit alle Normalen der LatheGeometry sauber nach außen zeigen und kein Hohlraum entsteht.
 */
/** Exakte Außenhöhe des Fliegenpilz-Huts für gegebenen Radius r, damit weiße Punkte sauber aufliegen */
function sampleFlyAgaricCapY(r: number): number {
  if (r <= 0.088) {
    const t = r / 0.088;
    return 0.148 + (0.14 - 0.148) * t;
  }
  if (r <= 0.165) {
    const t = (r - 0.088) / (0.165 - 0.088);
    return 0.14 + (0.098 - 0.14) * t;
  }
  const t = Math.min(1, (r - 0.165) / (0.205 - 0.165));
  return 0.098 + (0.032 - 0.098) * t;
}

function createFlyAgaricCapGeom(): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.001, 0.022),
      new THREE.Vector2(0.14, 0.012),
      new THREE.Vector2(0.188, 0.0),
      new THREE.Vector2(0.205, 0.032),
      new THREE.Vector2(0.165, 0.098),
      new THREE.Vector2(0.088, 0.14),
      new THREE.Vector2(0.001, 0.148)
    ],
    14
  );
}

function createFlyAgaricStemGeom(): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.001, 0.0),
      new THREE.Vector2(0.058, 0.0),
      new THREE.Vector2(0.044, 0.1),
      new THREE.Vector2(0.036, 0.19),
      new THREE.Vector2(0.042, 0.25),
      new THREE.Vector2(0.001, 0.25)
    ],
    10
  );
}

/** Trichterförmiger, welliger goldgelber Pfifferling (komplett geschlossen) */
function createChanterelleGeom(): THREE.BufferGeometry {
  const geom = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.001, 0.0),
      new THREE.Vector2(0.034, 0.0),
      new THREE.Vector2(0.04, 0.09),
      new THREE.Vector2(0.072, 0.17),
      new THREE.Vector2(0.148, 0.235),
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

/** Kräftiger, bauchiger Steinpilz-Stiel & geschlossener kastanienbrauner praller Hut */
function createPorciniStemGeom(): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.001, 0.0),
      new THREE.Vector2(0.074, 0.0),
      new THREE.Vector2(0.108, 0.065),
      new THREE.Vector2(0.095, 0.14),
      new THREE.Vector2(0.072, 0.21),
      new THREE.Vector2(0.001, 0.21)
    ],
    12
  );
}

function createPorciniCapGeom(): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.001, 0.016),
      new THREE.Vector2(0.16, 0.006),
      new THREE.Vector2(0.208, 0.0),
      new THREE.Vector2(0.225, 0.048),
      new THREE.Vector2(0.19, 0.118),
      new THREE.Vector2(0.105, 0.158),
      new THREE.Vector2(0.001, 0.166)
    ],
    16
  );
}

function buildGroundMushroomInstance(
  id: string,
  pluginId: string,
  variety: MushroomVariety,
  seed: number,
  spots: SerializedGroundMushroomSpot[],
  turn: ClusterTurn,
  { snowUniform, getGroundHeight }: ObjectSceneContext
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
    applyTopSnowShader(capMat, snowUniform, {
      maxCover: 0.72,
      minSlopeY: 0.48,
      maxSlopeY: 0.88,
      cacheTag: 'fly_agaric_snow'
    });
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
      const clusterCount = 1 + Math.floor(rng() * 2);
      for (let i = 0; i < clusterCount; i++) {
        const mGroup = new THREE.Group();
        const scale = i === 0 ? randRange(rng, 0.95, 1.35) : randRange(rng, 0.55, 0.92);
        mGroup.position.set(
          s.x + (i === 0 ? 0 : randRange(rng, -0.22, 0.22)),
          s.y - 0.02,
          s.z + (i === 0 ? 0 : randRange(rng, -0.22, 0.22))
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

        // Weiße Fliegenpilz-Punkte bündig & flach in die geschlossene Hut-Oberfläche einbetten
        const crownDot = new THREE.Mesh(spotGeom, dotMat);
        crownDot.position.set(randRange(rng, -0.02, 0.02), 0.23 + 0.143, randRange(rng, -0.02, 0.02));
        crownDot.scale.set(1.0, 0.32, 1.0);
        mGroup.add(crownDot);

        for (let d = 0; d < 7; d++) {
          const a = (d / 7) * Math.PI * 2 + randRange(rng, -0.22, 0.22);
          const r = d % 2 === 0 ? randRange(rng, 0.072, 0.118) : randRange(rng, 0.128, 0.162);
          const surfY = sampleFlyAgaricCapY(r);
          const dot = new THREE.Mesh(spotGeom, dotMat);
          // Leicht nach innen versetzen (radial + vertikal), sodass nur die glatte weiße Kuppe bündig herausschaut
          const radialInset = r * 0.96;
          dot.position.set(Math.cos(a) * radialInset, 0.23 + surfY - 0.003, Math.sin(a) * radialInset);
          const tilt = (r / 0.2) * 0.62;
          dot.rotation.set(Math.sin(a) * tilt, 0, -Math.cos(a) * tilt);
          const ds = randRange(rng, 0.85, 1.1);
          dot.scale.set(ds, 0.34, ds);
          mGroup.add(dot);
        }
        turnAroundSpot(mGroup, s, turn);
        settleBesideSpot(mGroup, s, getGroundHeight);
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
    applyTopSnowShader(chanMat, snowUniform, {
      maxCover: 0.65,
      minSlopeY: 0.52,
      maxSlopeY: 0.9,
      cacheTag: 'chanterelle_snow'
    });
    glowMat = chanMat;

    for (const s of spots) {
      anchorPos.x += s.x;
      anchorPos.y += s.y;
      anchorPos.z += s.z;
      const growDir = new THREE.Vector3(s.nx, s.ny, s.nz).normalize().lerp(up, 0.78).normalize();
      // Luftigere goldgelbe Pfifferling-Grüppchen (2–3 pro Punkt)
      const clusterCount = 2 + Math.floor(rng() * 2);
      for (let i = 0; i < clusterCount; i++) {
        const mesh = new THREE.Mesh(chanGeom, chanMat);
        const scale = randRange(rng, 0.68, 1.2);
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
        turnAroundSpot(mesh, s, turn);
        settleBesideSpot(mesh, s, getGroundHeight);
        group.add(mesh);
      }
    }
  } else {
    // Steinpilz: stämmiger heller Stiel + stattlicher kastanienbrauner Hut
    const stemGeom = trackG(createPorciniStemGeom());
    const capGeom = trackG(createPorciniCapGeom());
    const stemMat = trackM(new THREE.MeshStandardMaterial({ color: 0xe6d6bc, roughness: 0.9 }));
    const capMat = trackM(new THREE.MeshStandardMaterial({ color: 0x7a4626, roughness: 0.58 }));
    applyTopSnowShader(capMat, snowUniform, {
      maxCover: 0.8,
      minSlopeY: 0.45,
      maxSlopeY: 0.85,
      cacheTag: 'porcini_snow'
    });

    for (const s of spots) {
      anchorPos.x += s.x;
      anchorPos.y += s.y;
      anchorPos.z += s.z;
      const growDir = new THREE.Vector3(s.nx, s.ny, s.nz).normalize().lerp(up, 0.8).normalize();
      const clusterCount = 1 + (rng() > 0.5 ? 1 : 0);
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

        turnAroundSpot(mGroup, s, turn);
        settleBesideSpot(mGroup, s, getGroundHeight);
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
    data: { spots, ...turn },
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
    movement: 'ground',
    canTurn: true,

    createFromPlacement(
      instId: string,
      seed: number,
      payload: PlacementPayload,
      ctx: ObjectSceneContext
    ) {
      const hits = payload.surfaceHits ?? [];
      if (hits.length === 0) return null;
      // Ausgedünnte Auswahl (mind. 0.58m Abstand, max. 4 Stellen pro Strich), damit Gruppen locker wirken
      const thinned: SerializedGroundMushroomSpot[] = [];
      for (const h of hits) {
        if (thinned.length >= 4) break;
        const tooClose = thinned.some(
          (t) => Math.hypot(t.x - h.position.x, t.y - h.position.y, t.z - h.position.z) < 0.58
        );
        if (!tooClose) {
          thinned.push({
            x: h.position.x,
            y: h.position.y,
            z: h.position.z,
            nx: h.normal.x,
            ny: h.normal.y,
            nz: h.normal.z
          });
        }
      }
      return buildGroundMushroomInstance(instId, id, variety, seed, thinned, {}, ctx);
    },

    createFromData(
      instId: string,
      seed: number,
      data: Record<string, unknown>,
      ctx: ObjectSceneContext
    ) {
      const spots = Array.isArray(data.spots) ? (data.spots as SerializedGroundMushroomSpot[]) : [];
      return buildGroundMushroomInstance(
        instId,
        id,
        variety,
        seed,
        spots,
        readClusterTurn(data),
        ctx
      );
    },

    adaptDataToTree(data, _seed, change) {
      const spots = Array.isArray(data.spots) ? (data.spots as SerializedGroundMushroomSpot[]) : [];
      const moved = reattachSurfaceSpots(spots, change);
      return moved ? { ...data, spots: moved } : null;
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
