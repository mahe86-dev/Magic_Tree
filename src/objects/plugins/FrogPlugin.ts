import * as THREE from 'three';
import { createRng, noise2D, randRange } from '../../utils/rng';
import { getFloatHeight } from '../groundFollow';
import { blend, createShapedSphere, ModelBuilder, type Coat } from '../modelParts';
import { readScale } from '../objectPose';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';
import { createLilyPadGeometry, createLilyPadMaterial } from './lilyPad';

interface SerializedFrogData {
  x: number;
  y: number;
  z: number;
  facingY: number;
  scale?: number;
}

const { smoothstep } = THREE.MathUtils;
const SKINS = [0x5fa83c, 0x6f9a35, 0x4c9a4a];
const BELLY = 0xdfe0a8;
/** So weit hüpft ein Frosch an Land höchstens von seinem Platz weg */
const HOP_RANGE = 0.8;
const HOP_SECONDS = 0.42;

function createBodyGeometry(skinHex: number): THREE.BufferGeometry {
  const skin: Coat = (x, y, z, target) => {
    const spots = noise2D(x * 26 + 30, z * 26 + y * 9 + 30);
    target.setHex(skinHex);
    blend(target, 0x2f5a26, smoothstep(spots, 0.6, 0.72) * 0.75);
    return blend(target, BELLY, smoothstep(-y, 0.012, 0.036));
  };
  const leg: Coat = (x, y, z, target) => {
    const stripes = Math.sin(z * 5.5 + x * 2);
    target.setHex(skinHex);
    blend(target, 0x2f5a26, smoothstep(stripes, 0.55, 0.85) * 0.6);
    return blend(target, BELLY, smoothstep(-y, 0.45, 0.8));
  };
  return (
    new ModelBuilder()
      // Rumpf: hinten flach, vorn hoch aufgerichtet, mit breitem Kopf
      .add(
        createShapedSphere(24, 16, (p) => {
          const { x, y, z } = p;
          const front = smoothstep(z, -0.6, 0.7);
          p.set(
            x * (0.074 + 0.012 * Math.sin((z + 1) * 2.2)),
            y * (0.044 + front * 0.006) + front * 0.052,
            z * 0.118
          );
        }),
        skin,
        { position: [0, 0.058, 0] }
      )
      // Angezogene Hinterbeine mit langen Füßen
      .addPair(() => new THREE.SphereGeometry(1, 14, 10), leg, {
        position: [0.078, 0.05, -0.052],
        rotation: [0.35, 0.42, -0.15],
        scale: [0.032, 0.04, 0.07]
      })
      .addPair(() => new THREE.SphereGeometry(1, 10, 8), leg, {
        position: [0.098, 0.016, -0.012],
        rotation: [0, 0.5, 0],
        scale: [0.02, 0.014, 0.068]
      })
      .addPair(() => new THREE.SphereGeometry(1, 8, 6), skinHex, {
        position: [0.122, 0.009, 0.048],
        rotation: [0, 0.35, 0],
        scale: [0.028, 0.008, 0.026]
      })
      // Vorderbeine, auf die er sich stützt
      .addPair(() => new THREE.CylinderGeometry(0.0125, 0.015, 0.085, 8), leg, {
        position: [0.06, 0.04, 0.066],
        rotation: [-0.2, 0, 0.2]
      })
      .addPair(() => new THREE.SphereGeometry(1, 8, 6), skinHex, {
        position: [0.072, 0.009, 0.084],
        scale: [0.023, 0.008, 0.022]
      })
      // Wülste, aus denen die Augen schauen
      .addPair(() => new THREE.SphereGeometry(0.0255, 12, 10), skinHex, { position: [0.041, 0.146, 0.056] })
      // Breites Lächeln
      .add(new THREE.TorusGeometry(0.056, 0.0034, 5, 20, Math.PI * 0.8), 0x2c4a20, {
        position: [0, 0.101, 0.063],
        rotation: [Math.PI / 2 - 0.12, 0, Math.PI * 0.1]
      })
      .build()
  );
}

function createEyeGeometry(): THREE.BufferGeometry {
  return new ModelBuilder()
    .addPair(() => new THREE.SphereGeometry(0.0195, 12, 10), 0xe9c24a, { position: [0.049, 0, 0.011] })
    .addPair(() => new THREE.SphereGeometry(1, 10, 8), 0x0d0d0b, {
      position: [0.0615, 0.001, 0.0185],
      rotation: [0, 0.75, 0],
      scale: [0.0125, 0.0085, 0.0075]
    })
    .addPair(() => new THREE.SphereGeometry(0.0035, 6, 5), 0xffffff, { position: [0.0655, 0.0065, 0.0245] })
    .build();
}

function buildFrogInstance(
  id: string,
  seed: number,
  data: SerializedFrogData,
  ctx: ObjectSceneContext
): PlacedObjectInstance {
  const rng = createRng(seed);
  const size = data.scale ?? 1;
  const root = new THREE.Group();
  root.name = id;
  root.position.set(data.x, data.y, data.z);
  root.rotation.y = data.facingY;
  root.scale.setScalar(size);

  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.02 });
  const geometries: THREE.BufferGeometry[] = [];
  const addMesh = (geometry: THREE.BufferGeometry, parent: THREE.Object3D): THREE.Mesh => {
    geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  // Im Wasser sitzt er auf seinem eigenen Seerosenblatt
  const isOnPad = ctx.water?.isWater(data.x, data.z) ?? false;
  const visual = new THREE.Group();
  root.add(visual);
  const padHeight = isOnPad ? 0.03 : 0;
  const padMaterial = createLilyPadMaterial(ctx.snowUniform);
  const pad = isOnPad ? addMesh(createLilyPadGeometry(), root) : null;
  const padTurn = rng() * Math.PI * 2;
  if (pad) {
    pad.material = padMaterial;
    pad.scale.setScalar(0.3);
    pad.position.y = 0.016;
    pad.rotation.y = padTurn;
    pad.castShadow = false;
  }
  visual.position.y = padHeight;

  const skin = SKINS[Math.floor(rng() * SKINS.length)];
  addMesh(createBodyGeometry(skin), visual);
  const eyes = addMesh(createEyeGeometry(), visual);
  eyes.position.set(0, 0.15, 0.056);
  eyes.castShadow = false;
  // Schallblase am Kinn, die sich beim Quaken aufbläht
  const throat = addMesh(new ModelBuilder().add(new THREE.SphereGeometry(1, 14, 10), BELLY).build(), visual);
  throat.position.set(0, 0.083, 0.08);
  throat.castShadow = false;

  let blinkTimer = randRange(rng, 1.5, 4.5);
  let blink = -1;
  let croakTimer = randRange(rng, 2, 8);
  let croak = -1;
  let croakCount = 0;
  let hopTimer = randRange(rng, 4, 14);
  let hop: { time: number; from: THREE.Vector3; to: THREE.Vector3; turn: number; heading: number } | null = null;
  const phase = rng() * Math.PI * 2;

  /** Nächster Landeplatz: an Land irgendwo in der Nähe, auf dem Blatt an derselben Stelle */
  const findLanding = (): THREE.Vector3 => {
    const here = root.position.clone();
    if (isOnPad) return here;
    for (let i = 0; i < 8; i++) {
      const angle = rng() * Math.PI * 2;
      const distance = randRange(rng, 0.25, HOP_RANGE);
      const x = data.x + Math.sin(angle) * distance;
      const z = data.z + Math.cos(angle) * distance;
      const y = ctx.getGroundHeight?.(x, z) ?? data.y;
      const length = Math.hypot(x - here.x, z - here.z);
      const isDry = !ctx.water || !ctx.water.isWater(x, z);
      if (length > 0.2 && length < HOP_RANGE && isDry && Math.abs(y - here.y) < 0.25) return new THREE.Vector3(x, y, z);
    }
    return here;
  };

  return {
    id,
    pluginId: 'frog',
    seed,
    object3D: root,
    anchorPosition: root.position,
    data: data as unknown as Record<string, unknown>,
    update(dt: number, elapsed: number, { snowUniform }: ObjectSceneContext) {
      const isAsleep = (snowUniform?.value ?? 0) > 0.5;
      blinkTimer -= dt;
      if (blinkTimer <= 0 && blink < 0) {
        blink = 0;
        blinkTimer = randRange(rng, 2.2, 6);
      }
      if (blink >= 0) {
        blink += dt * 6;
        if (blink >= 1) blink = -1;
      }
      // Zum Blinzeln ziehen Frösche die Augen ein Stück ein
      const closed = isAsleep ? 0.82 : blink < 0 ? 0 : Math.sin(blink * Math.PI);
      eyes.scale.y = 1 - closed * 0.88;
      eyes.position.y = 0.15 - closed * 0.006;

      croakTimer -= dt;
      if (croakTimer <= 0 && croak < 0 && !hop && !isAsleep) {
        croak = 0;
        croakCount = 2 + Math.floor(rng() * 3);
        croakTimer = randRange(rng, 6, 16);
      }
      let swell = 0;
      if (croak >= 0) {
        croak += dt / 0.46;
        swell = Math.sin((croak % 1) * Math.PI);
        if (croak >= croakCount) {
          croak = -1;
          swell = 0;
        }
      }
      const flutter = Math.sin(elapsed * 9 + phase) * 0.0022;
      throat.scale.set(0.045 + swell * 0.02, 0.02 + flutter + swell * 0.032, 0.028 + swell * 0.03);

      hopTimer -= dt;
      if (hopTimer <= 0 && !hop && croak < 0 && !isAsleep) {
        hopTimer = randRange(rng, 6, 18);
        const to = findLanding();
        const from = root.position.clone();
        const isInPlace = to.distanceTo(from) < 0.05;
        const heading = isInPlace
          ? root.rotation.y + randRange(rng, -0.9, 0.9)
          : Math.atan2(to.x - from.x, to.z - from.z);
        const turn = Math.atan2(Math.sin(heading - root.rotation.y), Math.cos(heading - root.rotation.y));
        hop = { time: 0, from, to, turn, heading: root.rotation.y };
      }
      let leap = 0;
      let tilt = 0;
      if (hop) {
        hop.time += dt / HOP_SECONDS;
        const t = Math.min(1, hop.time);
        root.position.lerpVectors(hop.from, hop.to, t);
        root.rotation.y = hop.heading + hop.turn * Math.min(1, t * 2);
        leap = Math.sin(t * Math.PI) * (isOnPad ? 0.1 : 0.2);
        tilt = -Math.cos(t * Math.PI) * 0.4;
        if (t >= 1) hop = null;
      }
      const breath = Math.sin(elapsed * 2.6 + phase) * 0.012;
      visual.position.y = padHeight + leap;
      visual.rotation.x = tilt;
      visual.scale.set(1 - leap * 0.4, 1 + breath + leap * 0.3, 1 + leap * 1.4);
      if (pad) {
        // Auf dem Blatt schaukelt er mit dem Wasser; es dreht sich nicht mit, wenn er sich umdreht
        root.rotation.z = Math.sin(elapsed * 1.3 + phase) * 0.014;
        pad.rotation.y = padTurn + data.facingY - root.rotation.y;
      }
    },
    dispose() {
      for (const g of geometries) g.dispose();
      material.dispose();
      padMaterial.dispose();
    }
  };
}

export const FrogPlugin: SceneObjectPlugin = {
  id: 'frog',
  label: 'Frosch',
  hint: 'Setz ihn ans Ufer oder ins Wasser: Dort sitzt er auf einem Seerosenblatt.',
  icon: '🐸',
  category: 'water',
  placementMode: 'surface-paint',
  movement: 'ground',
  waterHabit: 'floats',
  roams: true,
  canTurn: true,

  createFromPlacement(id: string, seed: number, payload: PlacementPayload, ctx: ObjectSceneContext) {
    const hits = payload.surfaceHits ?? [];
    if (hits.length === 0) return null;
    const start = hits[0].position;
    const end = hits[hits.length - 1].position;
    const length = Math.hypot(end.x - start.x, end.z - start.z);
    const point = length > 0.12 ? start.clone().lerp(end, 0.45) : start;
    const facingY =
      length > 0.12
        ? Math.atan2(end.x - start.x, end.z - start.z)
        : Math.atan2(-point.x, 9 - point.z) + (createRng(seed)() - 0.5);
    return buildFrogInstance(id, seed, { x: point.x, y: getFloatHeight(point, ctx), z: point.z, facingY }, ctx);
  },

  createFromData(id: string, seed: number, data: Record<string, unknown>, ctx: ObjectSceneContext) {
    return buildFrogInstance(
      id,
      seed,
      {
        x: Number(data.x ?? 2),
        y: Number(data.y ?? 0),
        z: Number(data.z ?? 6),
        facingY: Number(data.facingY ?? 0),
        scale: readScale(data)
      },
      ctx
    );
  }
};
