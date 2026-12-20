import * as THREE from 'three';
import { createRng, randRange } from '../../utils/rng';
import { getFloatHeight } from '../groundFollow';
import { blend, ModelBuilder, type Coat } from '../modelParts';
import { readScale } from '../objectPose';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';

interface SerializedDragonflyData {
  cx: number;
  cy: number;
  cz: number;
  /** Halbmesser des Bereichs, in dem sie umherfliegen */
  radius: number;
  count: number;
  scale?: number;
}

interface Dragonfly {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  target: THREE.Vector3;
  heading: number;
  /** So lange steht sie noch in der Luft, bevor sie weiterschießt */
  hover: number;
  phase: number;
  size: number;
}

/** Schimmernde Farben heimischer Libellen: Azurjungfer, Prachtlibelle, Heidelibelle, Smaragdlibelle */
const TINTS = [0x2f9bff, 0x1fc7c0, 0xff4a36, 0x4bd166];
const HOVER_HEIGHT = 0.85;
const MIN_HEIGHT = 0.3;
const MAX_COUNT = 8;

function createBodyGeometry(): THREE.BufferGeometry {
  const abdomen: Coat = (_x, y, _z, target) =>
    blend(target.setHex(0xffffff), 0x20262b, Math.pow(Math.max(0, Math.sin(y * 92)), 6) * 0.85);
  return new ModelBuilder()
    .add(new THREE.CylinderGeometry(0.0085, 0.0065, 0.17, 8, 24), abdomen, {
      position: [0, 0, -0.085],
      rotation: [Math.PI / 2, 0, 0]
    })
    .add(new THREE.SphereGeometry(1, 10, 8), 0xdfe6ea, { position: [0, 0.004, 0.025], scale: [0.016, 0.018, 0.034] })
    .addPair(() => new THREE.SphereGeometry(0.0145, 10, 8), 0x6f8a94, { position: [0.0105, 0.006, 0.068] })
    .build();
}

/** Vier schmale Flügel, flach ausgebreitet; geschlagen wird im Shader */
function createWingGeometry(): THREE.BufferGeometry {
  const wing = (): THREE.BufferGeometry => {
    const shape = new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2);
    const points = shape.attributes.position;
    // Zur Wurzel hin schmaler
    for (let i = 0; i < points.count; i++) points.setZ(i, points.getZ(i) * (0.62 + points.getX(i) * 0.38));
    return shape;
  };
  const geometry = new ModelBuilder()
    .addPair(wing, 0xffffff, { position: [0.088, 0.014, 0.036], rotation: [0, 0.16, 0], scale: [0.082, 1, 0.02] })
    .addPair(wing, 0xffffff, { position: [0.082, 0.012, 0.004], rotation: [0, -0.2, 0], scale: [0.076, 1, 0.024] })
    .build();
  // Vorderes und hinteres Flügelpaar schlagen gegeneinander
  const { count } = geometry.attributes.position;
  const pairs = Float32Array.from({ length: count }, (_, i) => (i < count / 2 ? 1 : -1));
  geometry.setAttribute('aPair', new THREE.BufferAttribute(pairs, 1));
  return geometry;
}

function buildDragonflyInstance(
  id: string,
  seed: number,
  data: SerializedDragonflyData,
  ctx: ObjectSceneContext
): PlacedObjectInstance {
  const rng = createRng(seed);
  const size = data.scale ?? 1;
  const root = new THREE.Group();
  root.name = id;
  root.position.set(data.cx, data.cy, data.cz);
  root.scale.setScalar(size);

  const bodyGeometry = createBodyGeometry();
  const wingGeometry = createWingGeometry();
  const phases = new THREE.InstancedBufferAttribute(new Float32Array(data.count), 1);
  wingGeometry.setAttribute('aPhase', phases);
  const bodyMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.25 });
  const time = { value: 0 };
  const wingMaterial = new THREE.MeshStandardMaterial({
    color: 0xe6f6ff,
    roughness: 0.18,
    metalness: 0.1,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  wingMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uFlapTime = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPhase;\nattribute float aPair;\nuniform float uFlapTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        transformed.y += abs(position.x) * (0.1 + 0.34 * aPair * sin(uFlapTime * 47.0 + aPhase));`
      );
  };
  const bodies = new THREE.InstancedMesh(bodyGeometry, bodyMaterial, data.count);
  const wings = new THREE.InstancedMesh(wingGeometry, wingMaterial, data.count);
  for (const mesh of [bodies, wings]) mesh.frustumCulled = false;
  root.add(bodies, wings);

  /** Nächste Stelle im Bereich (in Metern um seine Mitte), nie unter Wasser oder im Boden */
  const findSpot = (): THREE.Vector3 => {
    const angle = rng() * Math.PI * 2;
    const distance = Math.sqrt(rng()) * data.radius * size;
    const spot = new THREE.Vector3(
      Math.sin(angle) * distance,
      randRange(rng, -0.45, 0.5) * size,
      Math.cos(angle) * distance
    );
    const world = new THREE.Vector3(data.cx + spot.x, 0, data.cz + spot.z);
    spot.y = Math.max(spot.y, getFloatHeight(world, ctx) + MIN_HEIGHT - data.cy);
    return spot;
  };

  const swarm = Array.from({ length: data.count }, (_, i): Dragonfly => {
    const position = findSpot();
    bodies.setColorAt(i, new THREE.Color(TINTS[Math.floor(rng() * TINTS.length)]));
    phases.setX(i, rng() * Math.PI * 2);
    return {
      position,
      velocity: new THREE.Vector3(),
      target: position.clone(),
      heading: rng() * Math.PI * 2,
      hover: randRange(rng, 0.3, 2.5),
      phase: rng() * Math.PI * 2,
      size: randRange(rng, 0.95, 1.3)
    };
  });

  const place = new THREE.Object3D();
  place.rotation.order = 'YXZ';
  const arrange = (elapsed: number): void => {
    swarm.forEach((fly, i) => {
      const { position, velocity, heading, phase } = fly;
      place.position.copy(position);
      place.position.y += Math.sin(elapsed * 2.3 + phase) * 0.03;
      place.position.x += Math.sin(elapsed * 1.4 + phase * 2) * 0.025;
      place.position.divideScalar(size);
      place.rotation.set(Math.min(0.35, velocity.length() * 0.1), heading, 0);
      place.scale.setScalar(fly.size);
      place.updateMatrix();
      bodies.setMatrixAt(i, place.matrix);
      wings.setMatrixAt(i, place.matrix);
    });
    for (const mesh of [bodies, wings]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.boundingBox = null;
      mesh.boundingSphere = null;
    }
  };
  arrange(0);

  return {
    id,
    pluginId: 'dragonfly',
    seed,
    object3D: root,
    anchorPosition: root.position,
    data: data as unknown as Record<string, unknown>,
    getTouchPoints: () => swarm.map(({ position }) => position.clone().add(root.position)),
    update(dt: number, elapsed: number) {
      time.value = elapsed;
      const step = Math.min(dt, 0.1);
      for (const fly of swarm) {
        fly.hover -= step;
        if (fly.hover <= 0) {
          fly.target = findSpot();
          fly.hover = randRange(rng, 0.9, 3.6);
        }
        // Schießt los und bremst kurz vor dem Ziel scharf ab
        const way = fly.target.clone().sub(fly.position);
        const speed = Math.min(3.4, way.length() * 4.5);
        fly.velocity.lerp(way.setLength(speed), 1 - Math.exp(-7 * step));
        fly.position.addScaledVector(fly.velocity, step);
        if (fly.velocity.lengthSq() > 0.05) {
          const turn = Math.atan2(fly.velocity.x, fly.velocity.z) - fly.heading;
          fly.heading += Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-9 * step));
        }
      }
      arrange(elapsed);
    },
    dispose() {
      for (const item of [bodyGeometry, wingGeometry, bodyMaterial, wingMaterial, bodies, wings]) item.dispose();
    }
  };
}

const clampCount = (count: number): number =>
  Number.isFinite(count) ? THREE.MathUtils.clamp(Math.round(count), 1, MAX_COUNT) : 3;

export const DragonflyPlugin: SceneObjectPlugin = {
  id: 'dragonfly',
  label: 'Libellen',
  hint: 'Über das Wasser oder die Wiese malen: Dort schwirren bunte Libellen umher.',
  // Für Libellen gibt es kein eigenes Symbol
  icon: '🪰',
  category: 'water',
  placementMode: 'surface-paint',
  movement: 'air',
  canTurn: false,

  createFromPlacement(id: string, seed: number, payload: PlacementPayload, ctx: ObjectSceneContext) {
    const hits = payload.surfaceHits ?? [];
    if (hits.length === 0) return null;
    const center = new THREE.Vector3();
    for (const { position } of hits) center.add(position);
    center.divideScalar(hits.length);
    const reach = Math.max(...hits.map(({ position }) => Math.hypot(position.x - center.x, position.z - center.z)));
    return buildDragonflyInstance(
      id,
      seed,
      {
        cx: center.x,
        cy: getFloatHeight(center, ctx) + HOVER_HEIGHT,
        cz: center.z,
        radius: THREE.MathUtils.clamp(reach * 1.2, 1.3, 5),
        count: clampCount(3 + reach)
      },
      ctx
    );
  },

  createFromData(id: string, seed: number, data: Record<string, unknown>, ctx: ObjectSceneContext) {
    return buildDragonflyInstance(
      id,
      seed,
      {
        cx: Number(data.cx ?? 0),
        cy: Number(data.cy ?? 1),
        cz: Number(data.cz ?? 8),
        radius: THREE.MathUtils.clamp(Number(data.radius ?? 1.5) || 1.5, 0.5, 5),
        count: clampCount(Number(data.count ?? 3)),
        scale: readScale(data)
      },
      ctx
    );
  }
};
