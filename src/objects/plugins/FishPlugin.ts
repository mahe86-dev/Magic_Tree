import * as THREE from 'three';
import { WATER_LEVEL } from '../../environment/WaterMap';
import { createRng, noise2D, randRange } from '../../utils/rng';
import { getFloatHeight } from '../groundFollow';
import { blend, createShapedSphere, ModelBuilder, type Coat } from '../modelParts';
import { readScale } from '../objectPose';
import { createRippleRings } from '../rippleRings';
import { Swimmer, type SwimStyle } from '../swimming';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';

interface SerializedFishData {
  x: number;
  y: number;
  z: number;
  count: number;
  scale?: number;
}

interface Fish {
  swimmer: Swimmer;
  size: number;
  /** Wie tief er schwimmt, als Anteil der Wassertiefe */
  depth: number;
  /** Stand des Schwanzschlags */
  beat: number;
}

interface Jump {
  fish: Fish;
  time: number;
  height: number;
  from: { x: number; z: number };
  to: { x: number; z: number };
}

const SWIM_STYLE: SwimStyle = {
  range: 2.2,
  margin: 0.28,
  speed: 0.4,
  turnRate: 1.7,
  rest: [0.6, 3.5],
  elbowRoom: 0.4,
  isDiving: true
};
const MIN_FISH = 3;
const MAX_FISH = 8;
const JUMP_SECONDS = 0.85;
const JUMP_DISTANCE = 0.6;
const RING_SECONDS = 1.5;
/** Weiß, Gold und Orange wie Zierkarpfen; gefleckt sind alle (siehe `scales`) */
const TINTS = [0xfffaf0, 0xffb347, 0xff7a2a, 0xfff1dc];
const { smoothstep } = THREE.MathUtils;

const VERTEX_PARS = /* glsl */ `
  #include <common>
  attribute float aBeat;
  varying float vUnder;
  varying vec3 vFishPos;
`;

/** Der Schwanz schlägt am stärksten aus, der Kopf kaum */
const WIGGLE = /* glsl */ `
  #include <begin_vertex>
  float rear = clamp((0.13 - position.z) / 0.33, 0.0, 1.0);
  transformed.x += sin(aBeat - position.z * 13.0) * 0.032 * rear * rear;
`;

/**
 * Die Wasseroberfläche würde Fische darunter verdecken. Deshalb rückt jeder Punkt entlang des Blicks bis
 * knapp über sie: Auf dem Bild bleibt er genau, wo er ist, wird aber erst nach dem Wasser gezeichnet.
 */
const PROJECT = /* glsl */ `
  vec4 fishPosition = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
  vUnder = ${WATER_LEVEL.toFixed(3)} - fishPosition.y;
  vFishPos = fishPosition.xyz;
  float eyeHeight = cameraPosition.y - (${WATER_LEVEL.toFixed(3)});
  if (vUnder > 0.0 && eyeHeight > 0.2) {
    float lift = 0.012 + 0.1 * max(0.0, 0.6 - vUnder);
    fishPosition.xyz = mix(cameraPosition, fishPosition.xyz, (eyeHeight - lift) / (eyeHeight + vUnder));
  }
  vec4 mvPosition = viewMatrix * fishPosition;
  gl_Position = projectionMatrix * mvPosition;
`;

const FRAGMENT_PARS = /* glsl */ `
  #include <common>
  uniform float uSnowAmount;
  varying float vUnder;
  varying vec3 vFishPos;
`;

/** Je tiefer und je flacher der Blick aufs Wasser, desto weniger ist von ihnen zu sehen */
const FADE = /* glsl */ `
  #include <color_fragment>
  float under = max(0.0, vUnder);
  float isUnder = smoothstep(0.0, 0.02, vUnder);
  float facing = clamp(normalize(cameraPosition - vFishPos).y, 0.0, 1.0);
  float mirror = 0.04 + 0.8 * pow(1.0 - facing, 3.5);
  float ice = smoothstep(0.25, 0.9, uSnowAmount);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.2, 0.2), isUnder * min(0.6, 0.04 + under * 0.8));
  diffuseColor.a *= mix(1.0, (1.0 - mirror) * exp(-under * 0.9) * (1.0 - ice * 0.82), isUnder);
`;

function createFishGeometry(): THREE.BufferGeometry {
  // Weiße Grundfarbe, die je Fisch eingefärbt wird, mit kräftigen orangen Flecken
  const scales: Coat = (x, y, z, target) => {
    const patch = noise2D(x * 16 + 50, z * 21 + y * 8 + 47.3);
    target.setHex(0xfaf4ea);
    blend(target, 0xe8480c, smoothstep(patch, 0.42, 0.5) * smoothstep(y, -0.025, 0.005));
    return blend(target, 0xffffff, smoothstep(-y, 0.02, 0.04));
  };
  return new ModelBuilder()
    .add(
      createShapedSphere(16, 12, (p) => {
        const rear = Math.max(0, -p.z);
        const slim = 1 - Math.pow(rear, 1.4) * 0.72;
        p.set(p.x * 0.036 * slim, p.y * 0.047 * slim, p.z * 0.135);
      }),
      scales
    )
    .add(new THREE.SphereGeometry(1, 8, 6), 0xf3e4cd, {
      position: [0, 0.012, -0.166],
      rotation: [0.5, 0, 0],
      scale: [0.005, 0.028, 0.048]
    })
    .add(new THREE.SphereGeometry(1, 8, 6), 0xf3e4cd, {
      position: [0, -0.014, -0.16],
      rotation: [-0.5, 0, 0],
      scale: [0.005, 0.024, 0.042]
    })
    .add(new THREE.SphereGeometry(1, 8, 6), 0xf0dcc0, {
      position: [0, 0.047, -0.01],
      rotation: [0.15, 0, 0],
      scale: [0.004, 0.018, 0.045]
    })
    .addPair(() => new THREE.SphereGeometry(1, 8, 6), 0xf3e4cd, {
      position: [0.047, -0.012, 0.052],
      rotation: [0, -0.75, -0.25],
      scale: [0.028, 0.004, 0.015]
    })
    .addPair(() => new THREE.SphereGeometry(0.007, 6, 5), 0x15120f, { position: [0.026, 0.013, 0.1] })
    .build();
}

function buildFishInstance(
  id: string,
  seed: number,
  data: SerializedFishData,
  ctx: ObjectSceneContext
): PlacedObjectInstance {
  const rng = createRng(seed);
  const size = data.scale ?? 1;
  const root = new THREE.Group();
  root.name = id;
  root.position.set(data.x, data.y, data.z);
  root.scale.setScalar(size);

  const geometry = createFishGeometry();
  const beats = new THREE.InstancedBufferAttribute(new Float32Array(data.count), 1);
  geometry.setAttribute('aBeat', beats);
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, transparent: true });
  const snow = ctx.snowUniform ?? { value: 0 };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowAmount = snow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', VERTEX_PARS)
      .replace('#include <begin_vertex>', WIGGLE)
      .replace('#include <project_vertex>', PROJECT);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', FRAGMENT_PARS)
      .replace('#include <color_fragment>', FADE);
  };
  const mesh = new THREE.InstancedMesh(geometry, material, data.count);
  mesh.name = 'Fish';
  mesh.frustumCulled = false;
  root.add(mesh);
  const rings = createRippleRings(2);
  root.add(rings.mesh);

  const style = { ...SWIM_STYLE, margin: Math.min(0.5, SWIM_STYLE.margin * size) };
  const school = Array.from({ length: data.count }, (_, i): Fish => {
    const swimmer = new Swimmer(data, rng() * Math.PI * 2, style, rng, ctx.water);
    // Zu Beginn locker verteilt, soweit dort Wasser ist
    for (let tries = 0; tries < 5; tries++) {
      const x = data.x + randRange(rng, -0.9, 0.9);
      const z = data.z + randRange(rng, -0.9, 0.9);
      if ((ctx.water?.getSwimRoom(x, z, true) ?? 0) < style.margin) continue;
      swimmer.x = x;
      swimmer.z = z;
      break;
    }
    mesh.setColorAt(i, new THREE.Color(TINTS[Math.floor(rng() * TINTS.length)]));
    return { swimmer, size: randRange(rng, 0.85, 1.25), depth: randRange(rng, 0.3, 0.6), beat: rng() * 6 };
  });

  let jumpTimer = randRange(rng, 5, 16);
  let jump: Jump | null = null;
  const splashes: Array<{ x: number; z: number; age: number }> = [];

  const place = new THREE.Object3D();
  place.rotation.order = 'YXZ';
  /** Schreibt Lage und Schwanzschlag aller Fische, gerechnet vom Platz des Schwarms aus */
  const arrange = (): void => {
    school.forEach((fish, i) => {
      const { swimmer } = fish;
      const ground = ctx.getGroundHeight?.(swimmer.x, swimmer.z) ?? data.y - 0.6;
      const deep = THREE.MathUtils.clamp((data.y - ground) * fish.depth, 0.05, 0.34);
      let { x, z } = swimmer;
      let y = -deep;
      let pitch = 0;
      if (jump?.fish === fish) {
        const t = Math.min(1, jump.time);
        x = jump.from.x + (jump.to.x - jump.from.x) * t;
        z = jump.from.z + (jump.to.z - jump.from.z) * t;
        y = -deep + 4 * (jump.height + deep) * t * (1 - t);
        pitch = -Math.atan2(4 * (jump.height + deep) * (1 - 2 * t), JUMP_DISTANCE);
      }
      place.position.set((x - data.x) / size, y / size, (z - data.z) / size);
      place.rotation.set(pitch, swimmer.heading, 0);
      place.scale.setScalar(fish.size);
      place.updateMatrix();
      mesh.setMatrixAt(i, place.matrix);
      beats.setX(i, fish.beat);
    });
    mesh.instanceMatrix.needsUpdate = true;
    beats.needsUpdate = true;
    // Beim Antippen und Auswählen neu berechnen lassen
    mesh.boundingBox = null;
    mesh.boundingSphere = null;
  };
  arrange();

  const startJump = (scene: ObjectSceneContext): void => {
    const fish = school[Math.floor(rng() * school.length)];
    const { x, z, heading } = fish.swimmer;
    const to = { x: x + Math.sin(heading) * JUMP_DISTANCE, z: z + Math.cos(heading) * JUMP_DISTANCE };
    if ((scene.water?.getSwimRoom(to.x, to.z, false) ?? 0) < style.margin) return;
    jump = { fish, time: 0, height: randRange(rng, 0.3, 0.5) * size, from: { x, z }, to };
    splashes.push({ x, z, age: 0 });
  };

  return {
    id,
    pluginId: 'fish',
    seed,
    object3D: root,
    anchorPosition: root.position,
    data: data as unknown as Record<string, unknown>,
    getTouchPoints: () => school.map(({ swimmer }) => new THREE.Vector3(swimmer.x, data.y, swimmer.z)),
    update(dt: number, elapsed: number, scene: ObjectSceneContext) {
      const isFrozen = snow.value > 0.5;
      // Unter dem Eis werden sie träge
      const pace = isFrozen ? 0.4 : 1;
      for (const fish of school) {
        if (jump?.fish !== fish) fish.swimmer.update(dt * pace);
        fish.beat += dt * pace * (3.2 + fish.swimmer.speed * 17);
      }

      jumpTimer -= dt;
      if (jumpTimer <= 0 && !jump && !isFrozen) {
        startJump(scene);
        jumpTimer = jump ? randRange(rng, 9, 24) : 1.5;
      }
      if (jump) {
        jump.time += dt / JUMP_SECONDS;
        if (jump.time >= 1) {
          Object.assign(jump.fish.swimmer, jump.to);
          splashes.push({ ...jump.to, age: 0 });
          scene.playSound?.('splash');
          jump = null;
        }
      }
      for (let i = 0; i < 2; i++) {
        const splash = splashes[i];
        if (splash) {
          splash.age += dt / RING_SECONDS;
          rings.set(i, (splash.x - data.x) / size, (splash.z - data.z) / size, 0.75, 1.15, Math.min(1, splash.age));
        } else {
          rings.set(i, 0, 0, 0, 0);
        }
      }
      while (splashes.length > 0 && splashes[0].age >= 1) splashes.shift();
      rings.update(elapsed, isFrozen);
      arrange();
    },
    dispose() {
      for (const { swimmer } of school) swimmer.leave();
      rings.dispose();
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    }
  };
}

const clampCount = (count: number): number =>
  Number.isFinite(count) ? THREE.MathUtils.clamp(Math.round(count), 1, MAX_FISH) : MIN_FISH;

export const FishPlugin: SceneObjectPlugin = {
  id: 'fish',
  label: 'Fische',
  hint: 'Tippe auf das Wasser. Je länger der Strich, desto mehr Fische — ab und zu springt einer.',
  icon: '🐟',
  category: 'water',
  placementMode: 'surface-paint',
  movement: 'ground',
  waterHabit: 'lives',
  canTurn: false,

  createFromPlacement(id: string, seed: number, payload: PlacementPayload, ctx: ObjectSceneContext) {
    const hits = payload.surfaceHits ?? [];
    if (hits.length === 0) return null;
    const center = new THREE.Vector3();
    for (const { position } of hits) center.add(position);
    center.divideScalar(hits.length);
    const length = hits[0].position.distanceTo(hits[hits.length - 1].position);
    return buildFishInstance(
      id,
      seed,
      {
        x: center.x,
        y: getFloatHeight(center, ctx),
        z: center.z,
        count: clampCount(MIN_FISH + length / 0.9)
      },
      ctx
    );
  },

  createFromData(id: string, seed: number, data: Record<string, unknown>, ctx: ObjectSceneContext) {
    return buildFishInstance(
      id,
      seed,
      {
        x: Number(data.x ?? 0),
        y: Number(data.y ?? WATER_LEVEL),
        z: Number(data.z ?? 8),
        count: clampCount(Number(data.count ?? MIN_FISH)),
        scale: readScale(data)
      },
      ctx
    );
  }
};
