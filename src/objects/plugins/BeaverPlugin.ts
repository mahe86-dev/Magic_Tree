import * as THREE from 'three';
import type { Lodge, SceneWater } from '../../environment/GroundClearing';
import { WATER_LEVEL } from '../../environment/WaterMap';
import { createRng, noise2D, randRange } from '../../utils/rng';
import { getHeightOnStroke } from '../groundFollow';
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

interface SerializedBeaverData {
  x: number;
  y: number;
  z: number;
  facingY: number;
  scale?: number;
}

const SWIM_STYLE: SwimStyle = {
  range: 3.8,
  margin: 0.42,
  speed: 0.46,
  turnRate: 0.95,
  rest: [2, 7],
  elbowRoom: 1.1,
  isDiving: false
};

/** So tief taucht er höchstens; im flachen Wasser bleibt er oben */
const DIVE_DEPTH = 0.46;
const MIN_WATER_FOR_DIVE = 0.55;
/** Ein Schlag mit der Kelle: ausholen und klatschen (Sekunden) */
const SLAP_SECONDS = 0.75;
const SLAP_HIT = 0.62;

/** So weit entfernt findet er noch zu seiner Burg */
const LODGE_REACH = 8;
/** Vor dem Eingang hält er an, bevor er hineinschwimmt */
const DOORSTEP = 0.6;
const ENTER_SECONDS = 3;

const FUR = 0x7a4e2b;
const DARK_FUR = 0x55351c;
const LIGHT_FUR = 0xb48858;
const SKIN = 0x3b2d27;

const { smoothstep, lerp, clamp } = THREE.MathUtils;

const turnBy = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Dichtes Fell: feine Strähnen, dunkler Rücken, heller Bauch */
const fur: Coat = (x, y, z, target) => {
  const strands = noise2D(x * 70 + 30, z * 24 + y * 40 + 30);
  target.setHex(FUR);
  blend(target, DARK_FUR, smoothstep(y, 0.02, 0.15) * 0.65);
  blend(target, LIGHT_FUR, smoothstep(-y, 0.03, 0.14) * 0.75);
  return blend(target, DARK_FUR, smoothstep(strands, 0.48, 0.75) * 0.45);
};

/** Birnenförmiger Rumpf: hinten breit, zu den Schultern schmaler. z = vorn */
function createTorsoGeometry(): THREE.BufferGeometry {
  return new ModelBuilder()
    .add(
      createShapedSphere(30, 22, (p) => {
        const along = (p.z + 1) / 2;
        const radius = lerp(0.172, 0.122, smoothstep(along, 0.25, 1));
        p.set(p.x * radius * 1.04, p.y * radius * (p.y < 0 ? 1 : 0.94), -0.16 + along * 0.55);
      }),
      fur
    )
    .build();
}

function createHeadGeometry(): THREE.BufferGeometry {
  const face: Coat = (x, y, z, target) => {
    fur(x, y * 0.8, z, target);
    // Helle Backen und Schnauze
    return blend(target, LIGHT_FUR, smoothstep(z, 0.04, 0.12) * smoothstep(-y, -0.045, 0.02) * 0.8);
  };
  return (
    new ModelBuilder()
      .add(
        createShapedSphere(26, 20, (p) => {
          // Stumpfe, breite Schnauze
          const snout = smoothstep(p.z, 0.25, 1);
          p.set(
            p.x * (0.104 - snout * 0.012),
            p.y * (0.094 - snout * 0.012) - snout * 0.012,
            p.z * (p.z > 0 ? 0.13 : 0.1)
          );
        }),
        face
      )
      .addPair(() => new THREE.SphereGeometry(1, 14, 10), LIGHT_FUR, {
        position: [0.03, -0.03, 0.112],
        scale: [0.036, 0.03, 0.03]
      })
      .add(new THREE.SphereGeometry(1, 14, 10), 0x1d1512, {
        position: [0, 0.008, 0.13],
        scale: [0.03, 0.02, 0.02]
      })
      // Kleine runde Ohren
      .addPair(() => new THREE.SphereGeometry(1, 12, 10), DARK_FUR, {
        position: [0.076, 0.076, -0.018],
        rotation: [0, 0.35, -0.3],
        scale: [0.03, 0.032, 0.014]
      })
      .addPair(() => new THREE.SphereGeometry(1, 10, 8), 0x8c5f47, {
        position: [0.078, 0.075, -0.008],
        rotation: [0, 0.35, -0.3],
        scale: [0.019, 0.021, 0.009]
      })
      .addPair(() => new THREE.SphereGeometry(0.0155, 12, 10), 0x120d0b, { position: [0.071, 0.03, 0.066] })
      .addPair(() => new THREE.SphereGeometry(0.0052, 8, 6), 0xffffff, { position: [0.0745, 0.039, 0.0785] })
      // Die großen Nagezähne
      .addPair(() => new THREE.BoxGeometry(0.0155, 0.036, 0.009), 0xf3d79a, { position: [0.0083, -0.067, 0.126] })
      .build()
  );
}

/** Vorderbeine mit Händchen, nach vorn ausgestreckt; sie drehen sich um die Schultern */
function createArmsGeometry(): THREE.BufferGeometry {
  return new ModelBuilder()
    .addPair(() => new THREE.CapsuleGeometry(0.03, 0.105, 5, 10), fur, {
      position: [0.104, 0, 0.055],
      rotation: [Math.PI / 2, 0, 0.06]
    })
    .addPair(() => new THREE.SphereGeometry(1, 10, 8), SKIN, {
      position: [0.1, 0, 0.138],
      scale: [0.024, 0.021, 0.028]
    })
    .build();
}

/** Schenkel und große Füße mit Schwimmhäuten */
function createLegsGeometry(): THREE.BufferGeometry {
  const web: Coat = (x, _y, z, target) =>
    blend(target.setHex(SKIN), 0x6d5547, smoothstep(z, 0.01, 0.09) * (0.5 + 0.5 * Math.cos(x * 220)) * 0.6);
  return new ModelBuilder()
    .addPair(() => new THREE.SphereGeometry(1, 16, 12), FUR, {
      position: [0.13, -0.045, 0.03],
      rotation: [0.25, 0.2, -0.1],
      scale: [0.066, 0.098, 0.112]
    })
    .addPair(
      () =>
        createShapedSphere(18, 10, (p) => {
          p.set(p.x * (0.03 + 0.026 * smoothstep(p.z, -0.6, 0.8)), p.y * 0.017, p.z * 0.1);
        }),
      web,
      { position: [0.142, -0.137, 0.125], rotation: [0, 0.24, 0] }
    )
    .build();
}

/** Die Kelle: flach, breit und geschuppt; sie zeigt nach hinten */
function createTailGeometry(): THREE.BufferGeometry {
  const scales: Coat = (x, _y, z, target) => {
    const pattern = Math.abs(Math.sin(z * 120 + x * 90)) * Math.abs(Math.sin(z * 120 - x * 90));
    target.setHex(0x4a403c);
    blend(target, 0x2b2422, smoothstep(0.42 - pattern, 0, 0.42) * 0.75);
    return blend(target, DARK_FUR, smoothstep(z, -0.07, -0.02));
  };
  return new ModelBuilder()
    .add(
      createShapedSphere(30, 26, (p) => {
        const along = (1 - p.z) / 2;
        const width = lerp(0.052, 0.112, smoothstep(along, 0.08, 0.55));
        const height = lerp(0.044, 0.017, smoothstep(along, 0.02, 0.35));
        p.set(p.x * width, p.y * height, 0.04 - along * 0.42);
      }),
      scales
    )
    .build();
}

/** Ein frischer Zweig, in der Mitte schon blank genagt */
function createTwigGeometry(): THREE.BufferGeometry {
  const bark: Coat = (_x, y, _z, target) =>
    blend(target.setHex(0x6a5138), 0xe4cb95, smoothstep(0.075 - Math.abs(y), 0, 0.03));
  const builder = new ModelBuilder().add(new THREE.CylinderGeometry(0.0125, 0.0155, 0.44, 8, 16), bark, {
    rotation: [0, 0, Math.PI / 2]
  });
  const leaves: Array<[x: number, turn: number, tilt: number]> = [
    [-0.215, 0, 0],
    [-0.185, 0.9, 0.3],
    [-0.18, -0.9, -0.3],
    [-0.14, 0.8, 0.5]
  ];
  for (const [x, turn, tilt] of leaves) {
    const leaf = createShapedSphere(10, 6, (p) => {
      p.set(p.x * 0.046 - 0.046, p.y * 0.003 + p.x * p.x * 0.006, p.z * 0.02 * (1 - 0.45 * p.x * p.x));
    });
    builder.add(leaf, 0x74a83e, { position: [x, 0, 0], rotation: [tilt, turn, 0.15] });
  }
  return builder.build();
}

/** Platz vor dem Eingang der Burg */
const getDoorstep = ({ x, z, radius, heading }: Lodge): { x: number; z: number } => ({
  x: x + Math.sin(heading) * (radius + DOORSTEP),
  z: z + Math.cos(heading) * (radius + DOORSTEP)
});

interface LodgeVisit {
  lodge: Lodge;
  stage: 'approach' | 'enter' | 'inside' | 'leave';
  /** Anteil des Wegs durch den Eingang bzw. Restzeit in der Burg */
  time: number;
}

/** Regelt, wann der Biber in seiner Burg verschwindet und wieder herauskommt */
class LodgeVisits {
  private visit: LodgeVisit | null = null;
  private timer: number;

  constructor(
    private readonly swimmer: Swimmer,
    private readonly rng: () => number
  ) {
    this.timer = randRange(rng, 6, 16);
  }

  /** Auf dem Weg zur Burg oder darin */
  public get isBusy(): boolean {
    return this.visit !== null;
  }

  /** Am oder im Eingang: Hier schwimmt er nicht mehr frei umher */
  public get isAtDoor(): boolean {
    return this.visit !== null && this.visit.stage !== 'approach';
  }

  public get isInside(): boolean {
    return this.visit?.stage === 'inside';
  }

  public get isLeaving(): boolean {
    return this.visit?.stage === 'leave';
  }

  /** Vom Platz vor dem Eingang schwimmt er bis in die Mitte der Burg, wo ihn niemand mehr sieht */
  public getPosition(): { x: number; z: number } {
    const { visit, swimmer } = this;
    if (!visit || visit.stage === 'approach') return swimmer;
    const { lodge, stage, time } = visit;
    const share = smoothstep(stage === 'inside' ? 1 : stage === 'enter' ? time : 1 - time, 0, 1);
    return { x: lerp(swimmer.x, lodge.x, share), z: lerp(swimmer.z, lodge.z, share) };
  }

  public cancel(): void {
    this.visit = null;
  }

  public update(dt: number, water: SceneWater, isFree: boolean): void {
    const { swimmer, visit, rng } = this;
    if (!visit) {
      this.timer -= dt;
      if (this.timer > 0 || !isFree || !swimmer.isResting) return;
      this.timer = randRange(rng, 5, 10);
      const lodge = water.findLodge(swimmer.x, swimmer.z, LODGE_REACH);
      if (lodge && swimmer.headFor(getDoorstep(lodge))) this.visit = { lodge, stage: 'approach', time: 0 };
      return;
    }
    const { lodge } = visit;
    // Jemand hat die Burg versetzt, gedreht oder entfernt
    const now = water.findLodge(lodge.x, lodge.z, 0.02);
    if (!now || now.radius !== lodge.radius || now.heading !== lodge.heading) {
      this.visit = null;
      return;
    }
    if (visit.stage === 'approach') {
      if (!swimmer.isResting) return;
      const step = getDoorstep(lodge);
      if (Math.hypot(step.x - swimmer.x, step.z - swimmer.z) < 0.45) visit.stage = 'enter';
      else this.visit = null;
    } else if (visit.stage === 'enter') {
      const turn = turnBy(swimmer.heading, lodge.heading + Math.PI);
      swimmer.heading += Math.sign(turn) * Math.min(Math.abs(turn), SWIM_STYLE.turnRate * 1.3 * dt);
      if (Math.abs(turn) < 0.2) visit.time += dt / ENTER_SECONDS;
      if (visit.time < 1) return;
      this.visit = { lodge, stage: 'inside', time: randRange(rng, 5, 11) };
      Object.assign(swimmer, getDoorstep(lodge));
    } else if (visit.stage === 'inside') {
      visit.time -= dt;
      swimmer.heading = lodge.heading;
      if (visit.time <= 0) this.visit = { lodge, stage: 'leave', time: 0 };
    } else {
      visit.time += dt / ENTER_SECONDS;
      if (visit.time < 1) return;
      this.visit = null;
      this.timer = randRange(rng, 25, 55);
    }
  }
}

function buildBeaverInstance(
  id: string,
  seed: number,
  data: SerializedBeaverData,
  ctx: ObjectSceneContext
): PlacedObjectInstance {
  const rng = createRng(seed);
  const size = data.scale ?? 1;
  const root = new THREE.Group();
  root.name = id;
  root.position.set(data.x, data.y, data.z);
  root.rotation.y = data.facingY;
  root.scale.setScalar(size);

  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.02 });
  const geometries: THREE.BufferGeometry[] = [];
  const addMesh = (geometry: THREE.BufferGeometry, parent: THREE.Object3D): THREE.Mesh => {
    geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const addPivot = (parent: THREE.Object3D, ...position: [number, number, number]): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(...position);
    parent.add(pivot);
    return pivot;
  };

  const visual = new THREE.Group();
  visual.scale.setScalar(randRange(rng, 0.95, 1.06));
  root.add(visual);
  // Der Rumpf dreht sich um die Hüfte: So richtet er sich zum Nagen auf
  const hip = addPivot(visual, 0, 0, 0);
  const trunk = addPivot(hip, 0, 0, 0);
  addMesh(createTorsoGeometry(), trunk);
  const head = addPivot(trunk, 0, 0.05, 0.38);
  const headMesh = addMesh(createHeadGeometry(), head);
  headMesh.position.set(0, 0.02, 0.05);
  const twig = addMesh(createTwigGeometry(), head);
  const arms = addPivot(trunk, 0, -0.05, 0.3);
  addMesh(createArmsGeometry(), arms);
  const legs = addPivot(hip, 0, 0, 0);
  addMesh(createLegsGeometry(), legs);
  const tail = addPivot(hip, 0, 0, 0);
  addMesh(createTailGeometry(), tail);

  /** An Land sitzt er und nagt, im Wasser schwimmt er */
  const isInWater = ctx.water?.isWater(data.x, data.z) ?? false;
  const rings = isInWater ? createRippleRings(2) : null;
  if (rings) root.add(rings.mesh);
  const swimmer = new Swimmer(
    data,
    data.facingY,
    { ...SWIM_STYLE, margin: SWIM_STYLE.margin * size },
    rng,
    isInWater ? ctx.water : undefined
  );
  const visits = new LodgeVisits(swimmer, rng);
  const phase = rng() * Math.PI * 2;

  let sit = isInWater ? 0 : 1;
  let hasTwig = !isInWater || rng() < 0.5;
  let diveTimer = randRange(rng, 7, 18);
  /** Fortschritt des Schlags mit der Kelle; negativ = gerade keiner */
  let slap = -1;
  /** Restzeit unter Wasser */
  let submerged = 0;
  let sink = 0;
  let splashAge = 1;
  let lookTimer = randRange(rng, 0.8, 2.5);
  let lookYaw = 0;
  let headYaw = 0;
  let isGnawing = false;
  let gnawTimer = randRange(rng, 0.8, 2.5);
  let gnaw = 0;

  /** Schwimmen, tauchen und die Burg besuchen */
  const updateInWater = (dt: number, isFrozen: boolean, scene: ObjectSceneContext): void => {
    if (isFrozen) {
      visits.cancel();
      submerged = 0;
      slap = -1;
    }
    if (!visits.isAtDoor) swimmer.update(dt, isFrozen);

    const isIdle = !isFrozen && slap < 0 && submerged <= 0 && sink < 0.02;
    if (!isFrozen && scene.water) visits.update(dt, scene.water, isIdle);
    // Was er hineingetragen hat, ist jetzt verbaut
    if (visits.isLeaving) hasTwig = false;

    const depth = WATER_LEVEL - (scene.getGroundHeight?.(swimmer.x, swimmer.z) ?? WATER_LEVEL);
    diveTimer -= dt;
    if (diveTimer <= 0 && isIdle && swimmer.isResting && !visits.isBusy) {
      diveTimer = randRange(rng, 16, 38);
      if (depth > MIN_WATER_FOR_DIVE * size) slap = 0;
    }
    if (slap >= 0) {
      const before = slap;
      slap += dt / SLAP_SECONDS;
      if (before < SLAP_HIT && slap >= SLAP_HIT) {
        splashAge = 0;
        scene.playSound?.('slap');
      }
      if (slap >= 1) {
        slap = -1;
        submerged = randRange(rng, 3, 5.5);
        hasTwig = false;
        swimmer.setOff();
      }
    }
    if (submerged > 0) {
      submerged -= dt;
      // Von unten bringt er oft einen neuen Zweig mit
      if (submerged <= 0) hasTwig = rng() < 0.7;
    }
    const wanted = submerged > 0 ? clamp(depth / size - 0.22, 0, DIVE_DEPTH) : 0;
    sink += (wanted - sink) * (1 - Math.exp(-2.6 * dt));
    visual.rotation.x = clamp((wanted - sink) * 1.7, -0.45, 0.7);
  };

  const applyPose = (elapsed: number, isFrozen: boolean): void => {
    const isAfloat = isInWater && !isFrozen;
    const paddle = isAfloat ? 0.35 + Math.min(1, swimmer.speed * 2.2) * 0.65 : 0;
    const wave = isAfloat ? Math.sin(elapsed * 1.5 + phase) : 0;
    const breath = Math.sin(elapsed * 2.1 + phase) * 0.012;
    const mix = (swimming: number, sitting: number): number => lerp(swimming, sitting, sit);

    hip.position.y = mix(-0.062 + wave * 0.006, 0.152);
    visual.position.y = -sink;
    visual.rotation.z = Math.sin(elapsed * 4 + phase) * 0.025 * paddle * (1 - sit);
    trunk.rotation.x = mix(-0.14 + wave * 0.012, -1.02 + breath);

    // Beim Nagen zittert der Kopf schnell auf und ab
    const nibble = Math.sin(elapsed * 27 + phase) * 0.035 * gnaw;
    head.rotation.x = mix(0.06, 0.98 + gnaw * 0.1) + nibble;
    head.rotation.y = headYaw;
    twig.visible = hasTwig || sit > 0.5;
    twig.position.set(Math.sin(elapsed * 0.9 + phase) * 0.05 * gnaw * sit, mix(-0.035, -0.058), mix(0.176, 0.186));
    twig.rotation.x = Math.sin(elapsed * 1.7) * 0.4 * gnaw;

    arms.rotation.x = mix(1.9, 0.38) + nibble * 0.8;
    // Der Zweig dreht sich mit dem Kopf, die Pfoten folgen ihm
    arms.rotation.y = headYaw * sit;
    legs.position.set(0, mix(-0.03, 0), mix(-0.06, 0));
    legs.rotation.x = mix(2.1 + Math.sin(elapsed * 5 + phase) * 0.4 * paddle, 0);

    const lift =
      slap < 0
        ? 0
        : smoothstep(slap, 0, 0.42) * (1 - smoothstep(slap, SLAP_HIT - 0.06, SLAP_HIT + 0.02));
    // Die Kelle liegt flach auf dem Wasser
    tail.position.set(0, mix(0.07, -0.1), mix(-0.13, -0.14));
    tail.rotation.x = mix(0.02 + Math.sin(elapsed * 2.6 + phase) * 0.07 * paddle + lift * 1.05, -0.12);
    tail.rotation.y = Math.sin(elapsed * 1.9 + phase) * mix(0.16 * paddle, 0.05);
  };
  applyPose(0, false);

  return {
    id,
    pluginId: 'beaver',
    seed,
    object3D: root,
    anchorPosition: root.position,
    data: data as unknown as Record<string, unknown>,
    update(dt: number, elapsed: number, scene: ObjectSceneContext) {
      const isFrozen = (scene.snowUniform?.value ?? 0) > 0.5;
      const isSitting = !isInWater || isFrozen;
      if (isInWater) {
        updateInWater(dt, isFrozen, scene);
        const { x, z } = visits.getPosition();
        root.position.x = x;
        root.position.z = z;
        root.rotation.y = swimmer.heading;
        visual.visible = !visits.isInside;
      }
      sit += ((isSitting ? 1 : 0) - sit) * (1 - Math.exp(-3.2 * dt));

      gnawTimer -= dt;
      if (gnawTimer <= 0) {
        isGnawing = !isGnawing;
        gnawTimer = isGnawing ? randRange(rng, 2.6, 5) : randRange(rng, 1.8, 5);
        if (isGnawing && isSitting) scene.playSound?.('gnaw');
      }
      gnaw += ((isGnawing && isSitting ? 1 : 0) - gnaw) * (1 - Math.exp(-7 * dt));

      lookTimer -= dt;
      if (lookTimer <= 0) {
        lookTimer = randRange(rng, 1.2, 3.6);
        const reach = isSitting ? 0.45 : swimmer.isResting ? 0.55 : 0.18;
        lookYaw = randRange(rng, -reach, reach);
      }
      headYaw += (lookYaw * (1 - gnaw * 0.85) - headYaw) * (1 - Math.exp(-3.2 * dt));

      applyPose(elapsed, isFrozen);
      if (rings) {
        splashAge = Math.min(1, splashAge + dt / 1.3);
        const afloat = visits.isInside ? 0 : 1 - smoothstep(sink, 0.08, 0.3);
        rings.set(0, 0, 0.06, 0.78, (0.25 + swimmer.speed * 0.9) * afloat);
        rings.set(1, 0, -0.36, 0.95, splashAge < 1 ? 1.5 : 0, splashAge);
        rings.update(elapsed, isFrozen);
      }
    },
    dispose() {
      swimmer.leave();
      rings?.dispose();
      for (const g of geometries) g.dispose();
      material.dispose();
    }
  };
}

export const BeaverPlugin: SceneObjectPlugin = {
  id: 'beaver',
  label: 'Biber',
  hint: 'Im Wasser schwimmt und taucht er, am Ufer sitzt er und nagt. Eine Biberburg in der Nähe besucht er.',
  icon: '🦫',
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
    const hasDirection = length > 0.12;
    const point = hasDirection ? start.clone().lerp(end, 0.5) : start;
    const isInWater = ctx.water?.isWater(point.x, point.z) ?? false;
    return buildBeaverInstance(
      id,
      seed,
      {
        x: point.x,
        y: isInWater ? WATER_LEVEL : getHeightOnStroke('beaver', point, ctx.getGroundHeight),
        z: point.z,
        // Ohne Strich schaut er etwa zum Betrachter
        facingY: hasDirection
          ? Math.atan2(end.x - start.x, end.z - start.z)
          : Math.atan2(-point.x, 12 - point.z) + (createRng(seed)() - 0.5) * 0.9
      },
      ctx
    );
  },

  createFromData(id: string, seed: number, data: Record<string, unknown>, ctx: ObjectSceneContext) {
    return buildBeaverInstance(
      id,
      seed,
      {
        x: Number(data.x ?? 2),
        y: Number(data.y ?? 0),
        z: Number(data.z ?? 8),
        facingY: Number(data.facingY ?? 0),
        scale: readScale(data)
      },
      ctx
    );
  }
};
