import * as THREE from 'three';
import { createRng, randRange } from '../../utils/rng';
import { batchSwayingPlants, type SwayingPlant } from '../swayingPlants';
import { settleBesideSpot } from '../groundFollow';
import { readClusterTurn, turnAroundSpot, type ClusterTurn } from '../objectPose';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';

interface SerializedFlowerSpot {
  x: number;
  y: number;
  z: number;
}

type FlowerKind = 'bluebell' | 'sunflower' | 'tulip' | 'daisy';

/** Wie stark sich die Blume im Wind neigt */
const FLOWER_FLEXIBILITY: Record<FlowerKind, number> = {
  bluebell: 1.15,
  sunflower: 0.85,
  tulip: 1.0,
  daisy: 1.25
};

function buildFlowerInstance(
  id: string,
  pluginId: string,
  kind: FlowerKind,
  seed: number,
  spots: SerializedFlowerSpot[],
  turn: ClusterTurn,
  getGroundHeight: ObjectSceneContext['getGroundHeight']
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

  const stemMat = trackM(new THREE.MeshStandardMaterial({ color: 0x3a7a3e, roughness: 0.85 }));
  const leafMat = trackM(new THREE.MeshStandardMaterial({ color: 0x4b8f48, roughness: 0.82 }));
  const leafGeom = trackG(new THREE.ConeGeometry(0.045, 0.24, 4));
  leafGeom.scale(1, 1, 0.3);

  const plants: SwayingPlant[] = [];
  const anchorPos = new THREE.Vector3();

  // Gemeinsame Geometrien & Materialien je Blumensorte
  let glowMat: THREE.MeshStandardMaterial | null = null;

  if (kind === 'bluebell') {
    const bellGeom = trackG(
      new THREE.LatheGeometry(
        [
          new THREE.Vector2(0.002, 0.09),
          new THREE.Vector2(0.036, 0.065),
          new THREE.Vector2(0.048, 0.02),
          new THREE.Vector2(0.062, 0.0)
        ],
        10
      )
    );
    const bellMat = trackM(
      new THREE.MeshStandardMaterial({
        color: 0x6f7dff,
        emissive: new THREE.Color(0x7c96ff),
        emissiveIntensity: 0.35,
        roughness: 0.45,
        side: THREE.DoubleSide
      })
    );
    glowMat = bellMat;

    for (const s of spots) {
      anchorPos.x += s.x;
      anchorPos.y += s.y;
      anchorPos.z += s.z;
      const count = 2 + Math.floor(rng() * 3);
      for (let i = 0; i < count; i++) {
        const pivot = new THREE.Group();
        pivot.position.set(s.x + randRange(rng, -0.22, 0.22), s.y - 0.02, s.z + randRange(rng, -0.22, 0.22));
        pivot.rotation.y = rng() * Math.PI * 2;
        const h = randRange(rng, 0.45, 0.72);

        // Gebogener Blütenstängel
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(0.03, h * 0.5, 0),
          new THREE.Vector3(0.14, h * 0.88, 0),
          new THREE.Vector3(0.24, h * 0.8, 0)
        ]);
        const stem = new THREE.Mesh(trackG(new THREE.TubeGeometry(curve, 10, 0.013, 5, false)), stemMat);
        pivot.add(stem);

        // 3 herabhängende blaue Glöckchen
        for (const t of [0.58, 0.78, 0.96]) {
          const p = curve.getPoint(t);
          const bell = new THREE.Mesh(bellGeom, bellMat);
          bell.position.copy(p).add(new THREE.Vector3(0, -0.07, 0));
          bell.rotation.z = -0.25;
          pivot.add(bell);
        }

        // Schmale Blätter an der Basis
        for (let l = 0; l < 2; l++) {
          const leaf = new THREE.Mesh(leafGeom, leafMat);
          leaf.position.set(l === 0 ? -0.05 : 0.05, 0.1, 0);
          leaf.rotation.z = l === 0 ? 0.45 : -0.45;
          pivot.add(leaf);
        }

        turnAroundSpot(pivot, s, turn);
        settleBesideSpot(pivot, s, getGroundHeight);
        plants.push({ root: pivot, phase: rng() * Math.PI * 2 });
      }
    }
  } else if (kind === 'sunflower') {
    const stemGeom = trackG(new THREE.CylinderGeometry(0.022, 0.03, 1.0, 6));
    stemGeom.translate(0, 0.5, 0);
    const centerGeom = trackG(new THREE.CylinderGeometry(0.11, 0.11, 0.04, 12));
    centerGeom.rotateX(Math.PI * 0.5);
    const petalGeom = trackG(new THREE.ConeGeometry(0.042, 0.14, 4));
    petalGeom.scale(1, 1, 0.25);

    const centerMat = trackM(new THREE.MeshStandardMaterial({ color: 0x3b2416, roughness: 0.95 }));
    const petalMat = trackM(
      new THREE.MeshStandardMaterial({
        color: 0xffca28,
        emissive: new THREE.Color(0xffb300),
        emissiveIntensity: 0.18,
        roughness: 0.55
      })
    );
    glowMat = petalMat;

    for (const s of spots) {
      anchorPos.x += s.x;
      anchorPos.y += s.y;
      anchorPos.z += s.z;
      const count = 1 + Math.floor(rng() * 2);
      for (let i = 0; i < count; i++) {
        const pivot = new THREE.Group();
        pivot.position.set(s.x + randRange(rng, -0.2, 0.2), s.y - 0.02, s.z + randRange(rng, -0.2, 0.2));
        pivot.rotation.y = rng() * Math.PI * 2;
        const h = randRange(rng, 0.75, 1.18);

        const stem = new THREE.Mesh(stemGeom, stemMat);
        stem.scale.y = h;
        stem.castShadow = true;
        pivot.add(stem);

        const head = new THREE.Group();
        head.position.set(0, h, 0.03);
        head.rotation.x = -0.22;
        pivot.add(head);

        head.add(new THREE.Mesh(centerGeom, centerMat));

        const petalCount = 12;
        for (let p = 0; p < petalCount; p++) {
          const a = (p / petalCount) * Math.PI * 2;
          const petal = new THREE.Mesh(petalGeom, petalMat);
          petal.position.set(Math.cos(a) * 0.155, Math.sin(a) * 0.155, -0.005);
          petal.rotation.z = a - Math.PI * 0.5;
          head.add(petal);
        }

        for (let l = 0; l < 2; l++) {
          const leaf = new THREE.Mesh(leafGeom, leafMat);
          leaf.scale.set(1.6, 1.3, 1);
          leaf.position.set(l === 0 ? -0.08 : 0.08, h * (0.35 + l * 0.2), 0);
          leaf.rotation.z = l === 0 ? 0.75 : -0.75;
          pivot.add(leaf);
        }

        turnAroundSpot(pivot, s, turn);
        settleBesideSpot(pivot, s, getGroundHeight);
        plants.push({ root: pivot, phase: rng() * Math.PI * 2 });
      }
    }
  } else if (kind === 'tulip') {
    const stemGeom = trackG(new THREE.CylinderGeometry(0.014, 0.018, 1.0, 6));
    stemGeom.translate(0, 0.5, 0);
    const cupGeom = trackG(
      new THREE.LatheGeometry(
        [
          new THREE.Vector2(0.005, 0.0),
          new THREE.Vector2(0.068, 0.03),
          new THREE.Vector2(0.085, 0.1),
          new THREE.Vector2(0.068, 0.175),
          new THREE.Vector2(0.048, 0.19)
        ],
        8
      )
    );
    const tulipColors = [0xf25c8c, 0xff705c, 0xd862e8, 0xff9ec2];
    const cupMat = trackM(
      new THREE.MeshStandardMaterial({
        color: tulipColors[Math.floor(rng() * tulipColors.length)],
        emissive: new THREE.Color(0xff7cb8),
        emissiveIntensity: 0.32,
        roughness: 0.48,
        side: THREE.DoubleSide
      })
    );
    glowMat = cupMat;

    for (const s of spots) {
      anchorPos.x += s.x;
      anchorPos.y += s.y;
      anchorPos.z += s.z;
      const count = 2 + Math.floor(rng() * 3);
      for (let i = 0; i < count; i++) {
        const pivot = new THREE.Group();
        pivot.position.set(s.x + randRange(rng, -0.22, 0.22), s.y - 0.02, s.z + randRange(rng, -0.22, 0.22));
        pivot.rotation.y = rng() * Math.PI * 2;
        const h = randRange(rng, 0.38, 0.62);

        const stem = new THREE.Mesh(stemGeom, stemMat);
        stem.scale.y = h;
        pivot.add(stem);

        const cup = new THREE.Mesh(cupGeom, cupMat);
        cup.position.y = h - 0.01;
        cup.scale.setScalar(randRange(rng, 0.85, 1.2));
        cup.castShadow = true;
        pivot.add(cup);

        for (let l = 0; l < 2; l++) {
          const leaf = new THREE.Mesh(leafGeom, leafMat);
          leaf.scale.set(1.2, 1.25, 1);
          leaf.position.set(l === 0 ? -0.04 : 0.04, 0.12, 0);
          leaf.rotation.z = l === 0 ? 0.32 : -0.32;
          pivot.add(leaf);
        }

        turnAroundSpot(pivot, s, turn);
        settleBesideSpot(pivot, s, getGroundHeight);
        plants.push({ root: pivot, phase: rng() * Math.PI * 2 });
      }
    }
  } else {
    // Margerite / Gänseblümchen: strahlend weiße Blütenblätter um goldgelbe Mitte
    const stemGeom = trackG(new THREE.CylinderGeometry(0.01, 0.013, 1.0, 5));
    stemGeom.translate(0, 0.5, 0);
    const centerGeom = trackG(new THREE.SphereGeometry(0.048, 10, 8));
    const petalGeom = trackG(new THREE.SphereGeometry(0.032, 6, 6));
    petalGeom.scale(0.55, 0.25, 1.85);

    const centerMat = trackM(
      new THREE.MeshStandardMaterial({
        color: 0xffd54f,
        emissive: new THREE.Color(0xffc400),
        emissiveIntensity: 0.22,
        roughness: 0.55
      })
    );
    const petalMat = trackM(
      new THREE.MeshStandardMaterial({
        color: 0xfbfdff,
        emissive: new THREE.Color(0xe6f2ff),
        emissiveIntensity: 0.14,
        roughness: 0.45
      })
    );
    glowMat = petalMat;

    for (const s of spots) {
      anchorPos.x += s.x;
      anchorPos.y += s.y;
      anchorPos.z += s.z;
      const count = 3 + Math.floor(rng() * 3);
      for (let i = 0; i < count; i++) {
        const pivot = new THREE.Group();
        pivot.position.set(s.x + randRange(rng, -0.26, 0.26), s.y - 0.02, s.z + randRange(rng, -0.26, 0.26));
        pivot.rotation.y = rng() * Math.PI * 2;
        const h = randRange(rng, 0.24, 0.48);

        const stem = new THREE.Mesh(stemGeom, stemMat);
        stem.scale.y = h;
        pivot.add(stem);

        const bloom = new THREE.Group();
        bloom.position.y = h;
        bloom.rotation.x = randRange(rng, -0.3, 0.3);
        bloom.rotation.z = randRange(rng, -0.3, 0.3);
        pivot.add(bloom);

        const ctr = new THREE.Mesh(centerGeom, centerMat);
        ctr.scale.set(1, 0.55, 1);
        bloom.add(ctr);

        const pCount = 9;
        for (let p = 0; p < pCount; p++) {
          const a = (p / pCount) * Math.PI * 2;
          const petal = new THREE.Mesh(petalGeom, petalMat);
          petal.position.set(Math.sin(a) * 0.078, 0, Math.cos(a) * 0.078);
          petal.rotation.y = a;
          bloom.add(petal);
        }

        turnAroundSpot(pivot, s, turn);
        settleBesideSpot(pivot, s, getGroundHeight);
        plants.push({ root: pivot, phase: rng() * Math.PI * 2 });
      }
    }
  }

  anchorPos.divideScalar(spots.length);
  const batch = batchSwayingPlants(plants, FLOWER_FLEXIBILITY[kind]);
  group.add(...batch.meshes);

  return {
    id,
    pluginId,
    seed,
    object3D: group,
    anchorPosition: anchorPos,
    data: { spots, ...turn },
    update(_dt: number, elapsed: number, ctx: ObjectSceneContext) {
      batch.update(elapsed, ctx.wind);
      if (glowMat) {
        glowMat.emissiveIntensity = ctx.isNight() ? (kind === 'bluebell' ? 0.55 : 0.32) : 0.1;
      }
    },
    dispose() {
      batch.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    }
  };
}

function makeFlowerPlugin(
  id: string,
  label: string,
  icon: string,
  hint: string,
  kind: FlowerKind
): SceneObjectPlugin {
  return {
    id,
    label,
    hint,
    icon,
    category: 'plants',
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
      const spots: SerializedFlowerSpot[] = hits.map((h) => ({
        x: h.position.x,
        y: h.position.y,
        z: h.position.z
      }));
      return buildFlowerInstance(instId, id, kind, seed, spots, {}, ctx.getGroundHeight);
    },

    createFromData(
      instId: string,
      seed: number,
      data: Record<string, unknown>,
      ctx: ObjectSceneContext
    ) {
      const spots = Array.isArray(data.spots) ? (data.spots as SerializedFlowerSpot[]) : [];
      const turn = readClusterTurn(data);
      return buildFlowerInstance(instId, id, kind, seed, spots, turn, ctx.getGroundHeight);
    }
  };
}

export const BluebellPlugin = makeFlowerPlugin(
  'bluebell',
  'Glockenblume',
  '🔔',
  'Auf den Waldboden malen, um zarte, blau-violette Glockenblumen im Wind wiegen zu lassen.',
  'bluebell'
);

export const SunflowerPlugin = makeFlowerPlugin(
  'sunflower',
  'Sonnenblume',
  '🌻',
  'Auf die Lichtung malen, um große, goldgelbe Sonnenblumen wachsen zu lassen.',
  'sunflower'
);

export const TulipPlugin = makeFlowerPlugin(
  'tulip',
  'Märchen-Tulpe',
  '🌷',
  'Auf den Waldboden malen, um farbenfrohe, sanft schimmernde Märchen-Tulpen zu setzen.',
  'tulip'
);

export const DaisyPlugin = makeFlowerPlugin(
  'daisy',
  'Margerite',
  '🌼',
  'Auf die Wiese malen, um fröhliche weiße Margeriten-Büschel zu verteilen.',
  'daisy'
);
