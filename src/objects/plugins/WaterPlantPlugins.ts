import * as THREE from 'three';
import { WATER_LEVEL } from '../../environment/WaterMap';
import { createRng, randRange } from '../../utils/rng';
import { getFloatHeight, settleBesideSpot } from '../groundFollow';
import { blend, createShapedSphere, ModelBuilder, type Coat } from '../modelParts';
import { readClusterTurn, turnAroundSpot, type ClusterTurn } from '../objectPose';
import { batchSwayingPlants, type SwayingPlant, type SwayingPlantBatch } from '../swayingPlants';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';
import { createLilyPadGeometry, createLilyPadMaterial } from './lilyPad';

interface PlantSpot {
  x: number;
  y: number;
  z: number;
}

interface PlantBed {
  batch: SwayingPlantBatch;
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  update?(ctx: ObjectSceneContext): void;
}

type BuildBed = (
  spots: PlantSpot[],
  turn: ClusterTurn,
  rng: () => number,
  ctx: ObjectSceneContext
) => PlantBed;

const { smoothstep } = THREE.MathUtils;

// --- Seerosen ---

/** So weit liegen die Blätter einer Stelle auseinander */
const PAD_SPREAD = 0.48;

function createLilyFlowerGeometry(tipHex: number): THREE.BufferGeometry {
  const petal: Coat = (_x, _y, z, target) =>
    blend(target.setHex(0xfffafc), tipHex, smoothstep(z, -0.055, 0.05));
  const builder = new ModelBuilder();
  // Drei Kränze spitzer Blütenblätter, nach innen immer steiler
  for (const { count, tilt, length, turn } of [
    { count: 9, tilt: 0.26, length: 0.072, turn: 0 },
    { count: 8, tilt: 0.66, length: 0.064, turn: 0.35 },
    { count: 6, tilt: 1.08, length: 0.052, turn: 0.1 }
  ]) {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + turn;
      const reach = Math.cos(tilt) * length;
      const shape = createShapedSphere(6, 5, (p) => {
        p.set(p.x * 0.027 * (1 - Math.max(0, p.z) ** 2 * 0.7), p.y * 0.005 + p.z * p.z * 0.008, p.z * length);
      });
      builder.add(shape.rotateX(-tilt), petal, {
        position: [Math.sin(angle) * reach, Math.sin(tilt) * length + 0.012, Math.cos(angle) * reach],
        rotation: [0, angle, 0]
      });
    }
  }
  return builder.add(new THREE.SphereGeometry(1, 10, 8), 0xf6c32f, {
    position: [0, 0.03, 0],
    scale: [0.024, 0.02, 0.024]
  }).build();
}

const buildLilies: BuildBed = (spots, turn, rng, ctx) => {
  const padGeometry = createLilyPadGeometry();
  const padMaterial = createLilyPadMaterial(ctx.snowUniform);
  const flowerGeometries = [createLilyFlowerGeometry(0xe8649c), createLilyFlowerGeometry(0xfff6e6)];
  const flowerMaterials = flowerGeometries.map(
    () =>
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.55,
        emissive: new THREE.Color(0xffd9e6),
        emissiveIntensity: 0.1
      })
  );

  const size = turn.scale ?? 1;
  const plants: SwayingPlant[] = [];
  const pads: Array<{ x: number; z: number; radius: number }> = [];
  for (const s of spots) {
    const count = 2 + Math.floor(rng() * 3);
    for (let i = 0; i < count; i++) {
      const radius = randRange(rng, 0.15, 0.31);
      // Nicht übereinander und nicht über das Ufer hinaus
      for (let tries = 0; tries < 6; tries++) {
        const pivot = new THREE.Group();
        const isCenter = i === 0 && tries === 0;
        const reach = isCenter ? 0 : PAD_SPREAD;
        pivot.position.set(s.x + randRange(rng, -reach, reach), s.y, s.z + randRange(rng, -reach, reach));
        pivot.rotation.y = rng() * Math.PI * 2;
        turnAroundSpot(pivot, s, turn);
        const { x, z } = pivot.position;
        const own = radius * size;
        if (pads.some((p) => Math.hypot(p.x - x, p.z - z) < (p.radius + own) * 0.86)) continue;
        if (!isCenter && ctx.water && ctx.water.getShoreDistance(x, z) < Math.min(own, 0.3)) continue;

        // Jedes Blatt liegt eine Spur höher als das vorige, damit sich berührende Ränder nicht flimmern
        pivot.position.y = s.y + 0.013 + (pads.length % 6) * 0.0022;
        pads.push({ x, z, radius: own });
        const pad = new THREE.Mesh(padGeometry, padMaterial);
        pad.scale.setScalar(radius);
        pad.receiveShadow = true;
        pivot.add(pad);
        if (rng() < (i === 0 ? 0.62 : 0.2)) {
          const kind = rng() < 0.6 ? 0 : 1;
          const flower = new THREE.Mesh(flowerGeometries[kind], flowerMaterials[kind]);
          flower.scale.setScalar(randRange(rng, 1.05, 1.45));
          flower.position.set(radius * 0.25, 0.004, radius * 0.35);
          flower.castShadow = true;
          pivot.add(flower);
        }
        plants.push({ root: pivot, phase: rng() * Math.PI * 2 });
        break;
      }
    }
  }

  const batch = batchSwayingPlants(plants, 0.2);
  const flowers = batch.meshes.filter(({ material }) =>
    flowerMaterials.includes(material as THREE.MeshStandardMaterial)
  );
  return {
    batch,
    geometries: [padGeometry, ...flowerGeometries],
    materials: [padMaterial, ...flowerMaterials],
    update({ snowUniform, isNight }) {
      // Im Winter liegen nur noch die Blätter auf dem Eis
      for (const mesh of flowers) mesh.visible = (snowUniform?.value ?? 0) < 0.5;
      for (const material of flowerMaterials) material.emissiveIntensity = isNight() ? 0.26 : 0.1;
    }
  };
};

// --- Schilf ---

/** Schmales Schilfblatt mit Höhe 1, das sich oben zur Seite neigt */
function createReedLeafGeometry(): THREE.BufferGeometry {
  const steps = 8;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const tint = new THREE.Color();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const width = 0.021 * (1 - Math.pow(t, 2.6)) + 0.001;
    const lean = t * t * 0.2;
    blend(blend(tint.setHex(0x4a6b2a), 0x86a444, t * 1.4), 0xb9b063, Math.max(0, t - 0.6) * 1.6);
    for (const side of [-1, 1]) {
      positions.push(side * width, t - lean * t * 0.35, lean);
      colors.push(tint.r, tint.g, tint.b);
    }
    if (i < steps) indices.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

const SUMMER_REED = new THREE.Color(0xffffff);
/** Färbt die grünen Blätter zu trockenem Wintergelb um */
const WINTER_REED = new THREE.Color(3, 1.35, 2.2);
const SUMMER_STEM = new THREE.Color(0x7c9148);
const WINTER_STEM = new THREE.Color(0xb5a067);

const buildReeds: BuildBed = (spots, turn, rng, ctx) => {
  const leafGeometry = createReedLeafGeometry();
  const stemGeometry = new THREE.CylinderGeometry(0.007, 0.011, 1, 6).translate(0, 0.5, 0);
  // Rohrkolben: braune Walze, darüber die dünne Spitze
  const headGeometry = new ModelBuilder()
    .add(new THREE.CapsuleGeometry(0.026, 0.15, 5, 10), 0x5b3720, { position: [0, 0.1, 0] })
    .add(new THREE.CylinderGeometry(0.002, 0.005, 0.12, 5), 0xa8925a, { position: [0, 0.26, 0] })
    .build();
  const leafMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.82,
    side: THREE.DoubleSide
  });
  const stemMaterial = new THREE.MeshStandardMaterial({ color: SUMMER_STEM, roughness: 0.85 });
  const headMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });

  const plants: SwayingPlant[] = [];
  for (const s of spots) {
    const count = 4 + Math.floor(rng() * 3);
    for (let i = 0; i < count; i++) {
      const pivot = new THREE.Group();
      pivot.position.set(s.x + randRange(rng, -0.24, 0.24), s.y - 0.04, s.z + randRange(rng, -0.24, 0.24));
      pivot.rotation.y = rng() * Math.PI * 2;
      turnAroundSpot(pivot, s, turn);
      settleBesideSpot(pivot, s, ctx.getGroundHeight);
      // Was unter Wasser steckt, kommt obendrauf: Sonst wäre Schilf im tiefen Wasser kaum zu sehen
      const { x, y, z } = pivot.position;
      const sunken = ctx.water?.isWater(x, z) ? Math.max(0, WATER_LEVEL - y) / pivot.scale.x : 0;

      const leaves = 3 + Math.floor(rng() * 2);
      for (let l = 0; l < leaves; l++) {
        const leaf = new THREE.Mesh(leafGeometry, leafMaterial);
        const height = randRange(rng, 0.8, 1.35) + sunken * 0.85;
        leaf.scale.set(1, height, height);
        leaf.position.set(randRange(rng, -0.03, 0.03), 0, randRange(rng, -0.03, 0.03));
        leaf.rotation.set(randRange(rng, -0.06, 0.1), (l / leaves) * Math.PI * 2 + rng(), 0);
        leaf.castShadow = true;
        pivot.add(leaf);
      }
      if (rng() < 0.55) {
        const height = randRange(rng, 1.02, 1.4) + sunken * 0.85;
        const stem = new THREE.Mesh(stemGeometry, stemMaterial);
        stem.scale.y = height;
        stem.rotation.z = randRange(rng, -0.05, 0.05);
        const head = new THREE.Mesh(headGeometry, headMaterial);
        head.position.set(-Math.sin(stem.rotation.z) * height, Math.cos(stem.rotation.z) * height - 0.02, 0);
        head.rotation.z = stem.rotation.z;
        head.castShadow = true;
        pivot.add(stem, head);
      }
      plants.push({ root: pivot, phase: rng() * Math.PI * 2 });
    }
  }
  return {
    batch: batchSwayingPlants(plants, 0.62),
    geometries: [leafGeometry, stemGeometry, headGeometry],
    materials: [leafMaterial, stemMaterial, headMaterial],
    update({ snowUniform }) {
      const snow = snowUniform?.value ?? 0;
      leafMaterial.color.lerpColors(SUMMER_REED, WINTER_REED, snow);
      stemMaterial.color.lerpColors(SUMMER_STEM, WINTER_STEM, snow);
    }
  };
};

// --- Gemeinsames ---

function readSpots(data: Record<string, unknown>): PlantSpot[] {
  return Array.isArray(data.spots) ? (data.spots as PlantSpot[]) : [];
}

function buildPlantInstance(
  id: string,
  pluginId: string,
  build: BuildBed,
  seed: number,
  spots: PlantSpot[],
  turn: ClusterTurn,
  ctx: ObjectSceneContext
): PlacedObjectInstance | null {
  if (spots.length === 0) return null;
  const { batch, geometries, materials, update } = build(spots, turn, createRng(seed), ctx);
  const group = new THREE.Group();
  group.name = id;
  if (batch.meshes.length > 0) group.add(...batch.meshes);
  const anchor = new THREE.Vector3();
  for (const { x, y, z } of spots) anchor.add(new THREE.Vector3(x, y, z));
  anchor.divideScalar(spots.length);

  return {
    id,
    pluginId,
    seed,
    object3D: group,
    anchorPosition: anchor,
    data: { spots, ...turn },
    update(_dt: number, elapsed: number, scene: ObjectSceneContext) {
      batch.update(elapsed, scene.wind);
      update?.(scene);
    },
    dispose() {
      batch.dispose();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    }
  };
}

function makeWaterPlant(
  look: Pick<SceneObjectPlugin, 'id' | 'label' | 'icon' | 'hint' | 'waterHabit'>,
  build: BuildBed,
  getHeight: (point: THREE.Vector3, ctx: ObjectSceneContext) => number
): SceneObjectPlugin {
  return {
    ...look,
    category: 'water',
    placementMode: 'surface-paint',
    movement: 'ground',
    canTurn: true,
    createFromPlacement(id: string, seed: number, payload: PlacementPayload, ctx: ObjectSceneContext) {
      const spots = (payload.surfaceHits ?? []).map(({ position }) => ({
        x: position.x,
        y: getHeight(position, ctx),
        z: position.z
      }));
      return buildPlantInstance(id, look.id, build, seed, spots, {}, ctx);
    },
    createFromData(id: string, seed: number, data: Record<string, unknown>, ctx: ObjectSceneContext) {
      return buildPlantInstance(id, look.id, build, seed, readSpots(data), readClusterTurn(data), ctx);
    }
  };
}

export const WaterLilyPlugin = makeWaterPlant(
  {
    id: 'water-lily',
    label: 'Seerosen',
    // Das eigene Seerosen-Symbol fehlt auf älteren Handys
    icon: '🌸',
    hint: 'Auf das Wasser malen, um Seerosen mit schwimmenden Blättern zu verteilen.',
    waterHabit: 'lives'
  },
  buildLilies,
  getFloatHeight
);

export const ReedPlugin = makeWaterPlant(
  {
    id: 'reed',
    label: 'Schilf',
    icon: '🌾',
    hint: 'Am Ufer entlang oder ins flache Wasser malen: Dort wächst Schilf mit braunen Rohrkolben.',
    waterHabit: 'stands'
  },
  buildReeds,
  // Schilf wurzelt im Grund, auch unter Wasser
  (point, ctx) => (ctx.getGroundHeight?.(point.x, point.z) ?? point.y) + 0.02
);
