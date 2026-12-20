import * as THREE from 'three';
import { createRng, noise2D, randRange } from '../../utils/rng';
import { getFloatHeight } from '../groundFollow';
import { blend, createShapedSphere, ModelBuilder, type Coat } from '../modelParts';
import { readScale } from '../objectPose';
import { createRippleRings } from '../rippleRings';
import { Swimmer, SwimTrail, type SwimStyle } from '../swimming';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';

interface SerializedDuckData {
  x: number;
  y: number;
  z: number;
  facingY: number;
  /** Küken, die hinterherschwimmen */
  ducklings: number;
  scale?: number;
}

const SWIM_STYLE: SwimStyle = {
  range: 3.2,
  margin: 0.4,
  speed: 0.42,
  turnRate: 1.1,
  rest: [2.5, 8],
  elbowRoom: 0.9,
  isDiving: false
};
const MAX_DUCKLINGS = 5;
/** Ab dieser Strichlänge kommen Küken dazu, danach je 40 cm eines */
const FAMILY_STROKE = 1.2;
const FIRST_DUCKLING_DISTANCE = 0.46;
const DUCKLING_DISTANCE = 0.27;
/** So hoch sitzen Enten auf dem Eis: Im Wasser liegt ihr Bauch tiefer */
const SIT_ON_ICE = 0.065;

const { smoothstep } = THREE.MathUtils;

/** Körper der Ente: vorn rund, hinten in einen hochgezogenen Schwanz auslaufend. z = vorn */
function shapeBody(p: THREE.Vector3): void {
  const { x, y, z } = p;
  const rear = Math.max(0, (-z - 0.25) / 0.75);
  const front = Math.max(0, (z - 0.2) / 0.8);
  p.x = x * 0.148 * (1 - rear * rear * 0.45);
  p.y = y * (y < 0 ? 0.1 : 0.118) * (1 - rear * 0.35) + rear * rear * 0.085 + front * front * 0.035;
  p.z = z * 0.265;
}

/** Gefieder des Erpels: rotbraune Brust, graue Flanken, schwarz-weißes Heck */
const drakeBody: Coat = (x, y, z, target) => {
  const side = Math.abs(x) / 0.148;
  target.setHex(0xb7b5ae);
  blend(target, 0x6f665b, smoothstep(y, 0.05, 0.1) * (1 - side * 0.4));
  blend(target, 0x6e3c24, smoothstep(z, 0.1, 0.16));
  blend(target, 0x23262a, smoothstep(-z, 0.15, 0.19));
  return blend(target, 0xe9e7e1, smoothstep(-z, 0.222, 0.245));
};

/** Gefieder der Ente: warmes Braun mit dunklen Tupfen */
const henBody: Coat = (x, y, z, target) => {
  const speckle = noise2D(x * 46 + z * 11 + 40, z * 34 + y * 30 + 40);
  target.setHex(0xa8835a);
  blend(target, 0x5e432c, smoothstep(speckle, 0.5, 0.72) * 0.85);
  blend(target, 0x6b4e34, smoothstep(y, 0.06, 0.11) * 0.5);
  return blend(target, 0xd9bf97, smoothstep(-z, 0.22, 0.25) * 0.7);
};

function createBodyGeometry(isDrake: boolean): THREE.BufferGeometry {
  const coat = isDrake ? drakeBody : henBody;
  const builder = new ModelBuilder().add(createShapedSphere(28, 18, shapeBody), coat);
  // Angelegte Flügel mit dem blauen Spiegel der Stockenten
  const wing: Coat = (_x, y, z, target) => {
    if (isDrake) target.setHex(0x8f8a80);
    else henBody(0.3, y * 0.1, z * 0.2, target);
    blend(target, isDrake ? 0x4c443b : 0x50392a, smoothstep(-z, 0.55, 0.95));
    const mirror = smoothstep(-z, 0.2, 0.34) * smoothstep(z, -0.76, -0.62) * smoothstep(-y, -0.3, -0.1);
    return blend(target, 0x2f55a8, mirror);
  };
  builder.addPair(() => new THREE.SphereGeometry(1, 22, 18), wing, {
    position: [0.118, 0.045, -0.055],
    rotation: [0.16, 0.1, 0.28],
    scale: [0.034, 0.066, 0.185]
  });
  if (isDrake) {
    // Die kleine Locke am Schwanz haben nur die Erpel
    const curl = new THREE.TorusGeometry(0.026, 0.0085, 6, 10, Math.PI * 1.25);
    builder.add(curl, 0x1c1f22, { position: [0, 0.128, -0.222], rotation: [0, Math.PI / 2, 0] });
  }
  return builder.build();
}

function createHeadGeometry(isDrake: boolean): THREE.BufferGeometry {
  const head: Coat = (_x, y, z, target) => {
    if (isDrake) return blend(target.setHex(0x1f6b49), 0x163f54, smoothstep(y, 0.2, 1));
    const speckle = noise2D(z * 7 + 20, y * 7 + 20);
    target.setHex(0xb08d63);
    blend(target, 0x5a4230, smoothstep(y, 0.45, 0.75));
    return blend(target, 0x6b4e36, smoothstep(speckle, 0.55, 0.75) * 0.6);
  };
  const neck: Coat = (x, y, z, target) => {
    if (!isDrake) return henBody(x, 0, z + y, target);
    // Weißer Halsring über der braunen Brust
    target.setHex(0x1f6b49);
    blend(target, 0xf2f0ea, smoothstep(-y, 0.028, 0.036));
    return blend(target, 0x6e3c24, smoothstep(-y, 0.052, 0.06));
  };
  const bill = isDrake ? 0xd9b23c : 0xc98445;
  return new ModelBuilder()
    .add(new THREE.CylinderGeometry(0.042, 0.066, 0.15, 14, 8), neck, {
      position: [0, 0.055, 0.012],
      rotation: [0.16, 0, 0]
    })
    .add(new THREE.SphereGeometry(1, 18, 14), head, { position: [0, 0.145, 0.036], scale: [0.062, 0.06, 0.074] })
    .add(new THREE.SphereGeometry(1, 12, 8), bill, {
      position: [0, 0.128, 0.118],
      rotation: [0.14, 0, 0],
      scale: [0.029, 0.0125, 0.052]
    })
    .addPair(() => new THREE.SphereGeometry(0.0125, 8, 8), 0x120e0c, { position: [0.05, 0.16, 0.066] })
    .addPair(() => new THREE.SphereGeometry(0.0045, 6, 6), 0xffffff, { position: [0.0595, 0.166, 0.072] })
    .build();
}

function createDucklingGeometry(): THREE.BufferGeometry {
  // Gelb mit dunklem Rücken und einem Strich durchs Auge
  const down: Coat = (_x, y, z, target) => {
    target.setHex(0xf2cf55);
    blend(target, 0x6f5230, smoothstep(y, 0.035, 0.055) * 0.85);
    return blend(target, 0x6f5230, smoothstep(-z, 0.075, 0.1) * 0.6);
  };
  const head: Coat = (_x, y, _z, target) =>
    blend(target.setHex(0xf5d560), 0x7a5a34, smoothstep(y, 0.55, 0.85) * 0.85);
  return new ModelBuilder()
    .add(
      createShapedSphere(16, 10, (p) => {
        const rear = Math.max(0, (-p.z - 0.3) / 0.7);
        p.set(p.x * 0.064 * (1 - rear * 0.4), p.y * 0.055 + rear * rear * 0.03, p.z * 0.1);
      }),
      down
    )
    .add(new THREE.SphereGeometry(1, 14, 10), head, { position: [0, 0.078, 0.062], scale: [0.044, 0.043, 0.047] })
    .add(new THREE.SphereGeometry(1, 8, 6), 0x8a6a45, {
      position: [0, 0.068, 0.112],
      rotation: [0.12, 0, 0],
      scale: [0.016, 0.008, 0.024]
    })
    .addPair(() => new THREE.SphereGeometry(0.0082, 6, 6), 0x120e0c, { position: [0.036, 0.085, 0.085] })
    .build();
}

function buildDuckInstance(
  id: string,
  seed: number,
  data: SerializedDuckData,
  ctx: ObjectSceneContext
): PlacedObjectInstance {
  const rng = createRng(seed);
  const size = data.scale ?? 1;
  const root = new THREE.Group();
  root.name = id;
  root.position.set(data.x, data.y, data.z);
  root.rotation.y = data.facingY;
  root.scale.setScalar(size);

  // Küken führt immer die Ente, der Erpel schwimmt allein
  const isDrake = data.ducklings === 0 && rng() < 0.55;
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.02 });
  const geometries: THREE.BufferGeometry[] = [];
  const addMesh = (geometry: THREE.BufferGeometry, parent: THREE.Object3D): THREE.Mesh => {
    if (!geometries.includes(geometry)) geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const visual = new THREE.Group();
  visual.scale.setScalar(randRange(rng, 0.96, 1.06));
  root.add(visual);
  addMesh(createBodyGeometry(isDrake), visual);
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.062, 0.168);
  visual.add(headPivot);
  addMesh(createHeadGeometry(isDrake), headPivot);

  const ducklings: Array<{ mesh: THREE.Mesh; distance: number; phase: number }> = [];
  if (data.ducklings > 0) {
    const geometry = createDucklingGeometry();
    for (let i = 0; i < data.ducklings; i++) {
      ducklings.push({
        mesh: addMesh(geometry, root),
        distance: (FIRST_DUCKLING_DISTANCE + i * DUCKLING_DISTANCE) * size,
        phase: rng() * Math.PI * 2
      });
    }
  }
  const rings = createRippleRings(1 + ducklings.length);
  root.add(rings.mesh);

  const swimmer = new Swimmer(data, data.facingY, { ...SWIM_STYLE, margin: SWIM_STYLE.margin * size }, rng, ctx.water);
  const familyLength = ducklings.length > 0 ? ducklings[ducklings.length - 1].distance : 0;
  const trail = new SwimTrail(data, data.facingY, familyLength, ctx.water);
  const phase = rng() * Math.PI * 2;

  let headYaw = 0;
  let headPitch = 0;
  let lookTimer = randRange(rng, 0.8, 2.5);
  /** Gründeln: Kopf unter Wasser, Schwanz in die Höhe */
  let dabbleTimer = randRange(rng, 5, 14);
  let dabbleTime = -1;
  let dabble = 0;

  const placeDucklings = (elapsed: number, isFrozen: boolean): void => {
    ducklings.forEach(({ mesh, distance, phase: own }, i) => {
      const spot = trail.getPointAt(distance);
      // Sie schwimmen nicht wie auf Schienen, sondern wackeln ein wenig hin und her
      const sway = isFrozen ? 0 : Math.sin(elapsed * 1.7 + own) * 0.035 * size;
      const x = spot.x + Math.cos(spot.heading) * sway - root.position.x;
      const z = spot.z - Math.sin(spot.heading) * sway - root.position.z;
      const turn = root.rotation.y;
      mesh.position.set(
        (x * Math.cos(turn) - z * Math.sin(turn)) / size,
        isFrozen ? 0.04 : Math.sin(elapsed * 3.1 + own) * 0.005 + 0.012,
        (x * Math.sin(turn) + z * Math.cos(turn)) / size
      );
      mesh.rotation.y = spot.heading - turn + (isFrozen ? 0 : Math.cos(elapsed * 1.7 + own) * 0.16);
      rings.set(i + 1, mesh.position.x, mesh.position.z, 0.24, 0.25 + swimmer.speed * 0.8);
    });
  };
  placeDucklings(0, false);
  rings.set(0, 0, 0, 0.6, 0.25);

  return {
    id,
    pluginId: 'duck',
    seed,
    object3D: root,
    anchorPosition: root.position,
    data: data as unknown as Record<string, unknown>,
    update(dt: number, elapsed: number, scene: ObjectSceneContext) {
      const isFrozen = (scene.snowUniform?.value ?? 0) > 0.5;
      swimmer.update(dt, isFrozen);
      root.position.x = swimmer.x;
      root.position.z = swimmer.z;
      root.rotation.y = swimmer.heading;
      trail.follow(swimmer);

      // Gründeln nur im Stehen und nur allein: Küken behält die Ente im Blick
      dabbleTimer -= dt;
      if (dabbleTimer <= 0 && dabbleTime < 0 && swimmer.isResting && !isFrozen && ducklings.length === 0) {
        dabbleTime = randRange(rng, 1.8, 3.4);
        dabbleTimer = randRange(rng, 9, 22);
      }
      if (dabbleTime >= 0) dabbleTime -= dt;
      dabble += ((dabbleTime > 0 && !isFrozen ? 1 : 0) - dabble) * (1 - Math.exp(-4.2 * dt));

      const wave = Math.sin(elapsed * 1.6 + phase);
      const paddle = Math.sin(elapsed * 5.2 + phase) * Math.min(1, swimmer.speed * 2.4);
      const height = isFrozen ? SIT_ON_ICE : 0.022 + wave * 0.006;
      visual.position.y += (height - dabble * 0.015 - visual.position.y) * (1 - Math.exp(-5 * dt));
      visual.rotation.x = dabble * (1.28 + Math.sin(elapsed * 6.5) * 0.05) + wave * 0.012;
      visual.rotation.z = paddle * 0.035;

      lookTimer -= dt;
      if (lookTimer <= 0) {
        lookTimer = randRange(rng, 1.2, 3.4);
        headYaw = swimmer.isResting ? randRange(rng, -0.9, 0.9) : randRange(rng, -0.25, 0.25);
        headPitch = randRange(rng, -0.08, 0.16);
      }
      const follow = 1 - Math.exp(-3.4 * dt);
      headPivot.rotation.y += (headYaw * (1 - dabble) - headPivot.rotation.y) * follow;
      headPivot.rotation.x += (headPitch * (1 - dabble) - headPivot.rotation.x) * follow;
      // Enten nicken beim Schwimmen im Takt der Füße nach vorn
      headPivot.position.z = 0.168 + Math.sin(elapsed * 5.2 + phase + 1) * 0.008 * Math.min(1, swimmer.speed * 2.4);

      placeDucklings(elapsed, isFrozen);
      rings.set(0, 0, 0, 0.6, 0.25 + swimmer.speed * 0.8 + dabble * 0.5);
      rings.update(elapsed, isFrozen);
    },
    dispose() {
      swimmer.leave();
      rings.dispose();
      for (const g of geometries) g.dispose();
      material.dispose();
    }
  };
}

export const DuckPlugin: SceneObjectPlugin = {
  id: 'duck',
  label: 'Ente',
  hint: 'Tippe auf das Wasser. Ein längerer Strich (Ende = Kopf) bringt eine Entenmama mit Küken.',
  icon: '🦆',
  category: 'water',
  placementMode: 'surface-paint',
  movement: 'ground',
  waterHabit: 'lives',
  roams: true,
  canTurn: true,

  createFromPlacement(id: string, seed: number, payload: PlacementPayload, ctx: ObjectSceneContext) {
    const hits = payload.surfaceHits ?? [];
    if (hits.length === 0) return null;
    const start = hits[0].position;
    const end = hits[hits.length - 1].position;
    const length = Math.hypot(end.x - start.x, end.z - start.z);
    const hasDirection = length > 0.12;
    const ducklings = length < FAMILY_STROKE ? 0 : 2 + Math.floor((length - FAMILY_STROKE) / 0.4);
    return buildDuckInstance(
      id,
      seed,
      {
        x: end.x,
        y: getFloatHeight(end, ctx),
        z: end.z,
        facingY: hasDirection
          ? Math.atan2(end.x - start.x, end.z - start.z)
          : createRng(seed)() * Math.PI * 2,
        ducklings: Math.min(MAX_DUCKLINGS, ducklings)
      },
      ctx
    );
  },

  createFromData(id: string, seed: number, data: Record<string, unknown>, ctx: ObjectSceneContext) {
    const ducklings = Math.round(Number(data.ducklings ?? 0));
    return buildDuckInstance(
      id,
      seed,
      {
        x: Number(data.x ?? 0),
        y: Number(data.y ?? 0),
        z: Number(data.z ?? 8),
        facingY: Number(data.facingY ?? 0),
        ducklings: Number.isFinite(ducklings) ? THREE.MathUtils.clamp(ducklings, 0, MAX_DUCKLINGS) : 0,
        scale: readScale(data)
      },
      ctx
    );
  }
};
