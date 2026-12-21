import * as THREE from 'three';
import { applyTopSnowShader } from '../../environment/snowShader';
import { createRng, noise2D, randRange } from '../../utils/rng';
import { getFloatHeight, LODGE_RADIUS } from '../groundFollow';
import { blend, createShapedSphere, ModelBuilder, type Coat } from '../modelParts';
import { clampScale, readScale } from '../objectPose';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';

interface SerializedLodgeData {
  x: number;
  y: number;
  z: number;
  /** Richtung, in die der Eingang zeigt */
  facingY: number;
  scale?: number;
}

/** Höhe über dem Wasser */
const LODGE_HEIGHT = 0.84;
/** Reicht bis unter den Grund, auch wenn jemand den See tiefer gegraben hat */
const FOOT_DEPTH = 1.5;
const STICK_COUNT = 230;
/** Ab dieser Strichlänge wird die Burg größer */
const LARGE_STROKE = 1.6;

const DOOR_WIDTH = 0.27;
const DOOR_HEIGHT = 0.29;
const FRAME_STICKS = 7;

const BARKS = [0x6b5037, 0x7d6243, 0x573f2b, 0x85745c, 0x74593b];
/** Von den Bibern blank geschält */
const PEELED = 0xbfa470;
const GNAWED = 0xd9bf87;
const MUD = 0x4b3a29;

const up = new THREE.Vector3(0, 1, 0);
const { smoothstep, clamp, lerp } = THREE.MathUtils;

/** 1 = mitten im Eingang, 0 = daneben. Er liegt vorn (+z) auf Höhe des Wassers. */
const getDoorway = (x: number, y: number): number => {
  const height = y < 0 ? y * 0.45 : y;
  return 1 - smoothstep(Math.hypot(x / DOOR_WIDTH, height / DOOR_HEIGHT), 0.72, 1.05);
};

/** Umriss des Hügels: schräg aus dem Wasser, oben rund */
const SLOPE = 1.7;

/**
 * Punkt auf dem Hügel; `height` 0 = Wasserlinie, 1 = Kuppe, darunter negativ. Die Höhe ist nach
 * dem Abstand zur Mitte eingeteilt.
 */
function getMoundPoint(angle: number, height: number, target: THREE.Vector3): THREE.Vector3 {
  const x = Math.sin(angle);
  const z = Math.cos(angle);
  const share = 1 - clamp(height, 0, 1);
  const bump = (noise2D(x * share * 2.2 + 9, z * share * 2.2 + 9) - 0.5) * 0.3 * share;
  const radius = LODGE_RADIUS * (share - Math.min(0, height) * 0.2) * (1 + bump);
  return target.set(
    x * radius,
    height < 0 ? height * FOOT_DEPTH : (1 - share ** SLOPE) * LODGE_HEIGHT * (1 + bump),
    z * radius
  );
}

const mud: Coat = (x, y, z, target) => {
  target.setHex(MUD);
  blend(target, 0x6f5a40, smoothstep(noise2D(x * 11 + 5, z * 11 + y * 9 + 5), 0.45, 0.75) * 0.6);
  const moss = noise2D(x * 3.4 + 20, z * 3.4 + y * 2.2 + 20);
  blend(target, 0x5f7d38, smoothstep(moss, 0.52, 0.66) * smoothstep(y, 0.1, 0.4) * 0.85);
  // Am Wasser ist der Schlamm nass
  blend(target, 0x2c2219, 1 - smoothstep(y, 0.02, 0.14));
  return z > 0 ? blend(target, 0x0d0906, getDoorway(x, y) * 1.4) : target;
};

function createMoundGeometry(): THREE.BufferGeometry {
  return createShapedSphere(46, 28, (p) => {
    getMoundPoint(Math.atan2(p.x, p.z), Math.asin(clamp(p.y, -1, 1)) / (Math.PI / 2), p);
    const lumps = noise2D(p.x * 6 + 30, p.z * 6 + p.y * 4 + 30) - 0.5;
    p.y += lumps * 0.09;
    // Der Eingang ist eine Höhle im Hügel
    if (p.z > 0) p.z -= getDoorway(p.x, p.y) * 0.45;
  });
}

/** Ein Ast; beide Enden sind hell und spitz genagt */
function addStick(
  builder: ModelBuilder,
  rng: () => number,
  center: THREE.Vector3,
  direction: THREE.Vector3,
  length: number,
  thickness: number
): void {
  const isPeeled = rng() < 0.16;
  const color = isPeeled ? PEELED : BARKS[Math.floor(rng() * BARKS.length)];
  const shade = randRange(rng, 0, isPeeled ? 0.25 : 0.4);
  const bark: Coat = (_x, _y, _z, target) => blend(target.setHex(color), 0x3d2d1e, shade);
  const addPart = (geometry: THREE.BufferGeometry, coat: number | Coat, along: number, side = 1): void => {
    const { x, y, z } = new THREE.Euler().setFromQuaternion(
      new THREE.Quaternion().setFromUnitVectors(up, direction.clone().multiplyScalar(side))
    );
    const { x: px, y: py, z: pz } = center.clone().addScaledVector(direction, along * side);
    builder.add(geometry, coat, { position: [px, py, pz], rotation: [x, y, z] });
  };
  addPart(new THREE.CylinderGeometry(thickness * 0.75, thickness, length, 6, 1, true), bark, 0);
  for (const side of [-1, 1]) {
    const radius = thickness * (side > 0 ? 0.75 : 1);
    addPart(new THREE.ConeGeometry(radius, radius * 1.8, 6, 1, true), GNAWED, length / 2 + radius * 0.9, side);
  }
}

/** Kreuz und quer aufgeschichtete Äste, die dem Hügel folgen */
function addPile(builder: ModelBuilder, rng: () => number): void {
  const center = new THREE.Vector3();
  const beside = new THREE.Vector3();
  const above = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const point = new THREE.Vector3();
  for (let i = 0; i < STICK_COUNT; i++) {
    const angle = i * 2.39996 + randRange(rng, -0.3, 0.3);
    // Gleichmäßig über die Fläche verteilt: außen liegen mehr als auf der Kuppe
    const height = Math.min(0.92, 1.05 - Math.sqrt((i + rng()) / STICK_COUNT) * 1.13);
    const length = randRange(rng, 0.38, 1) * lerp(1, 0.7, clamp(height, 0, 1));
    getMoundPoint(angle, height, center);
    getMoundPoint(angle + 0.05, height, beside).sub(center).normalize();
    getMoundPoint(angle, height + 0.05, above).sub(center).normalize();
    const lean = randRange(rng, -1.4, 1.4);
    direction.copy(above).multiplyScalar(Math.cos(lean)).addScaledVector(beside, Math.sin(lean)).normalize();
    const outward = above.cross(beside).normalize();
    if (outward.dot(center) < 0) outward.negate();
    center.addScaledVector(outward, randRange(rng, 0, 0.055));
    // Vor dem Eingang bleibt es frei
    const blocksDoor = [-0.5, -0.25, 0, 0.25, 0.5].some((t) => {
      point.copy(center).addScaledVector(direction, length * t);
      return point.z > 0.4 && Math.abs(point.x) < DOOR_WIDTH + 0.05 && point.y < DOOR_HEIGHT + 0.06;
    });
    if (!blocksDoor) addStick(builder, rng, center, direction, length, randRange(rng, 0.017, 0.04));
  }
}

/** Ein Bogen aus kräftigen Ästen fasst den Eingang ein */
function addDoorFrame(builder: ModelBuilder, rng: () => number): void {
  const at = (share: number): THREE.Vector3 => {
    const turn = lerp(-1.75, 1.75, share);
    const x = Math.sin(turn) * (DOOR_WIDTH + 0.02);
    const y = Math.cos(turn) * (DOOR_HEIGHT + 0.03);
    const slope = LODGE_RADIUS * (1 - Math.max(0, y) / LODGE_HEIGHT) ** (1 / SLOPE);
    return new THREE.Vector3(x, y, Math.sqrt(slope * slope - x * x) + 0.03);
  };
  for (let i = 0; i < FRAME_STICKS; i++) {
    const [a, b] = [at((i - 0.12) / FRAME_STICKS), at((i + 1.12) / FRAME_STICKS)];
    const direction = b.clone().sub(a);
    const length = direction.length();
    addStick(builder, rng, a.add(b).multiplyScalar(0.5), direction.normalize(), length, randRange(rng, 0.03, 0.038));
  }
}

/** Ein paar frische Zweige stecken noch mit Laub im Dach */
function addFreshLeaves(builder: ModelBuilder, rng: () => number): void {
  const spot = new THREE.Vector3();
  for (let i = 0; i < 5; i++) {
    const angle = rng() * Math.PI * 2;
    getMoundPoint(angle, randRange(rng, 0.45, 0.85), spot);
    for (let k = 0; k < 5; k++) {
      const leaf = createShapedSphere(8, 5, (p) => {
        p.set(p.x * 0.028 * (1 - 0.4 * p.z * p.z), p.y * 0.004, p.z * 0.06 + 0.06);
      });
      builder.add(leaf, k % 2 ? 0x6f9c3c : 0x86b04a, {
        position: [spot.x * 1.05, spot.y + 0.05, spot.z * 1.05],
        rotation: [randRange(rng, -0.9, -0.1), angle + randRange(rng, -1.3, 1.3), 0]
      });
    }
  }
}

function createLodgeGeometry(rng: () => number): THREE.BufferGeometry {
  const builder = new ModelBuilder().add(createMoundGeometry(), mud);
  addPile(builder, rng);
  addDoorFrame(builder, rng);
  addFreshLeaves(builder, rng);
  return builder.build();
}

/** Der Eingang schaut dorthin, wo Platz im Wasser ist, am liebsten nach vorn zum Betrachter */
function chooseDoorHeading(x: number, z: number, radius: number, { water }: ObjectSceneContext): number {
  let best = 0;
  let bestScore = -Infinity;
  for (let i = 0; i < 16; i++) {
    const heading = (i / 16) * Math.PI * 2;
    const reach = radius + 0.7;
    const room = water?.getShoreDistance(x + Math.sin(heading) * reach, z + Math.cos(heading) * reach) ?? 0;
    const score = Math.min(room, 0.8) + Math.cos(heading) * 0.3;
    if (score > bestScore) {
      bestScore = score;
      best = heading;
    }
  }
  return best;
}

function buildLodgeInstance(
  id: string,
  seed: number,
  data: SerializedLodgeData,
  ctx: ObjectSceneContext
): PlacedObjectInstance {
  const geometry = createLodgeGeometry(createRng(seed));
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 });
  applyTopSnowShader(material, ctx.snowUniform, { maxCover: 0.9 });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = id;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.position.set(data.x, data.y, data.z);
  mesh.rotation.y = data.facingY;
  mesh.scale.setScalar(data.scale ?? 1);

  return {
    id,
    pluginId: 'beaver-lodge',
    seed,
    object3D: mesh,
    anchorPosition: mesh.position,
    data: data as unknown as Record<string, unknown>,
    dispose() {
      geometry.dispose();
      material.dispose();
    }
  };
}

export const BeaverLodgePlugin: SceneObjectPlugin = {
  id: 'beaver-lodge',
  label: 'Biberburg',
  hint: 'Tippe auf das Wasser. Ein längerer Strich baut eine größere Burg.',
  icon: '🪵',
  category: 'water',
  placementMode: 'surface-paint',
  movement: 'ground',
  waterHabit: 'lives',
  canTurn: true,

  createFromPlacement(id: string, seed: number, payload: PlacementPayload, ctx: ObjectSceneContext) {
    const hits = payload.surfaceHits ?? [];
    if (hits.length === 0) return null;
    const start = hits[0].position;
    const end = hits[hits.length - 1].position;
    const length = Math.hypot(end.x - start.x, end.z - start.z);
    const point = start.clone().lerp(end, 0.5);
    const scale = length > LARGE_STROKE ? clampScale(Math.min(1.6, length / LARGE_STROKE)) : undefined;
    return buildLodgeInstance(
      id,
      seed,
      {
        x: point.x,
        y: getFloatHeight(point, ctx),
        z: point.z,
        facingY: chooseDoorHeading(point.x, point.z, LODGE_RADIUS * (scale ?? 1), ctx),
        ...(scale === undefined ? {} : { scale })
      },
      ctx
    );
  },

  createFromData(id: string, seed: number, data: Record<string, unknown>, ctx: ObjectSceneContext) {
    return buildLodgeInstance(
      id,
      seed,
      {
        x: Number(data.x ?? 0),
        y: Number(data.y ?? 0),
        z: Number(data.z ?? 9),
        facingY: Number(data.facingY ?? 0),
        scale: readScale(data)
      },
      ctx
    );
  }
};
