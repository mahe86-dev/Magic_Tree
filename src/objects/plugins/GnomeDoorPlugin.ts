import * as THREE from 'three';
import { noise2D, randRange } from '../../utils/rng';
import { blend, createShapedSphere, ModelBuilder } from '../modelParts';
import type { SceneObjectPlugin } from '../types';
import {
  addRoundFrame,
  createGlowPane,
  createGnomePlugin,
  getLampLight,
  FRAME_FRONT,
  shade,
  type GnomeModel,
  type GnomeSite
} from './gnomeHouse';

/** Türblatt und Einfassung passen farblich zusammen */
const STYLES = [
  { planks: 0x6f8f4e, frame: 0xa9743f }, // Moosgrün
  { planks: 0xcb8748, frame: 0x7d4f30 }, // Honigholz
  { planks: 0xa8503a, frame: 0xb58450 }, // Ziegelrot
  { planks: 0x4f8791, frame: 0xa9743f } // Teichblau
];
const IRON = 0x3b3a40;
const BRASS = 0xf0a63a;
const STONE = 0x8d9089;
const MOSS = 0x6d8a45;

const LANTERN = [1.5, 0.42, FRAME_FRONT + 0.06] as const;
const PEEPHOLE = { y: 0.46, radius: 0.24 };

const PLANKS = 5;
/** Höhe des Türblatts vor der Rinde */
const LEAF = 0.16;

/** Rundes Türblatt aus senkrechten Brettern mit Fugen dazwischen */
function createPlankLeaf(rng: () => number, color: number): THREE.BufferGeometry {
  // Spalten je Brett: Die beiden Kanten fallen in die Fuge ab
  const columns = [0, 0.09, 0.2, 0.36, 0.5, 0.64, 0.8, 0.91];
  const rows = 20;
  const boards = Array.from({ length: PLANKS }, () => ({
    tone: randRange(rng, -0.2, 0.16),
    lift: randRange(rng, -0.012, 0.012),
    grain: rng() * 40,
    knot: { x: randRange(rng, 0.3, 0.7), y: randRange(rng, -0.75, 0.75) }
  }));
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const tint = new THREE.Color();
  const columnCount = PLANKS * columns.length + 1;
  for (let c = 0; c < columnCount; c++) {
    const board = boards[Math.min(PLANKS - 1, Math.floor(c / columns.length))];
    const share = c === columnCount - 1 ? 1 : columns[c % columns.length];
    const isGroove = c % columns.length === 0;
    const x = ((Math.min(PLANKS - 1, Math.floor(c / columns.length)) + share) / PLANKS) * 2 - 1;
    const half = Math.sqrt(Math.max(0, 1 - x * x));
    for (let r = 0; r <= rows; r++) {
      const y = (r / rows) * 2 * half - half;
      positions.push(x, y, isGroove ? LEAF - 0.07 : LEAF + board.lift);
      const grain = noise2D(share * 11 + board.grain, y * 2.1 + board.grain);
      const knot = Math.hypot((share - board.knot.x) * 1.4, (y - board.knot.y) * 3);
      shade(tint.setHex(color), board.tone + (grain - 0.5) * 0.5);
      shade(tint, -0.4 * Math.max(0, 1 - knot * 2.6));
      if (isGroove) shade(tint, -0.72);
      colors.push(tint.r, tint.g, tint.b);
      if (c === 0 || r === 0) continue;
      const i = c * (rows + 1) + r;
      const left = i - rows - 1;
      indices.push(left - 1, i - 1, i, left - 1, i, left);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Eisenband, das von der Türangel links bis zu einer runden Spitze reicht */
function addHinge(builder: ModelBuilder, y: number, end: number): void {
  const start = -Math.sqrt(1 - y * y) + 0.02;
  const z = LEAF + 0.022;
  builder
    .add(new THREE.BoxGeometry(end - start, 0.075, 0.03), IRON, { position: [(start + end) / 2, y, z] })
    .add(new THREE.CylinderGeometry(0.075, 0.08, 0.03, 12), IRON, {
      position: [end, y, z],
      rotation: [Math.PI / 2, 0, 0]
    })
    .add(new THREE.CapsuleGeometry(0.042, 0.13, 3, 8), IRON, { position: [start, y, z + 0.02] });
  for (const x of [start + 0.14, (start + end) / 2 + 0.05, end]) {
    builder.add(new THREE.SphereGeometry(0.02, 6, 5), 0x66656c, { position: [x, y, z + 0.018] });
  }
}

/** Kleine Laterne an einem geschwungenen Eisenarm rechts neben der Tür */
function addLantern(iron: ModelBuilder, glass: ModelBuilder): void {
  const [x, y, z] = LANTERN;
  const arm = new THREE.CatmullRomCurve3([
    new THREE.Vector3(1.06, 0.56, FRAME_FRONT - 0.04),
    new THREE.Vector3(1.2, 0.74, z - 0.02),
    new THREE.Vector3(1.4, 0.8, z),
    new THREE.Vector3(x, 0.7, z)
  ]);
  iron
    .add(new THREE.TubeGeometry(arm, 12, 0.024, 6), IRON)
    .add(new THREE.TorusGeometry(0.035, 0.011, 5, 10), IRON, { position: [x, y + 0.24, z] })
    .add(new THREE.ConeGeometry(0.16, 0.13, 6), IRON, { position: [x, y + 0.15, z] })
    .add(new THREE.CylinderGeometry(0.105, 0.125, 0.04, 6), IRON, { position: [x, y - 0.15, z] });
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    iron.add(new THREE.CylinderGeometry(0.01, 0.01, 0.24, 4), IRON, {
      position: [x + Math.sin(angle) * 0.108, y - 0.02, z + Math.cos(angle) * 0.108]
    });
  }
  glass.add(new THREE.CylinderGeometry(0.1, 0.09, 0.22, 6), 0xffc765, { position: [x, y - 0.02, z] });
}

function addDoorstep(builder: ModelBuilder, { rng, groundAt, barkAt }: GnomeSite, wood: number): void {
  if (groundAt) {
    // Trittsteine, die vor der Tür im Waldboden liegen
    for (const { z, width, depth } of [
      { z: 0.52, width: 0.62, depth: 0.3 },
      { z: 1.12, width: 0.44, depth: 0.25 },
      { z: 1.62, width: 0.33, depth: 0.2 }
    ]) {
      const x = randRange(rng, -0.12, 0.12) * z;
      const wobble = rng() * 20;
      const slab = createShapedSphere(14, 8, (p) => {
        const r = 1 + (noise2D(p.x * 1.6 + wobble, p.z * 1.6) - 0.5) * 0.35;
        p.set(p.x * width * r, Math.sign(p.y) * Math.sqrt(Math.abs(p.y)) * 0.075, p.z * depth * r);
      });
      builder.add(slab, (px, py, pz, target) => {
        const patch = noise2D(px * 7 + wobble, pz * 7);
        shade(target.setHex(STONE), (patch - 0.5) * 0.35);
        return blend(target, MOSS, py < 0.03 ? 0.6 : (patch - 0.6) * 1.8);
      }, { position: [x, groundAt(x, z) + 0.035, z], rotation: [0, randRange(rng, -0.4, 0.4), 0] });
    }
    return;
  }
  // Hoch oben am Stamm: kleiner Holztritt auf zwei Streben. Er beginnt dort, wo die Rinde aufhört
  const start = Math.max(0.1, barkAt(0, -1.3));
  const plank = (x: number, _y: number, z: number, target: THREE.Color): THREE.Color =>
    shade(target.setHex(wood), (noise2D(x * 3, z * 16) - 0.5) * 0.5);
  for (let i = 0; i < 3; i++) {
    builder.add(new THREE.BoxGeometry(1.5 - i * 0.16, 0.075, 0.2, 6, 1, 1), plank, {
      position: [0, -1.17 + randRange(rng, -0.01, 0.01), start + 0.1 + i * 0.215]
    });
  }
  const end = start + 0.52;
  const depth = end + 0.1 - Math.max(barkAt(0.5, -1.7), -0.9);
  builder.addPair(() => new THREE.BoxGeometry(0.09, 0.09, Math.hypot(depth, 0.55)), wood, {
    position: [0.5, -1.2 - 0.275, end - depth / 2],
    rotation: [-Math.atan2(0.55, depth), 0, 0]
  });
}

function buildDoor(site: GnomeSite): GnomeModel {
  const { rng } = site;
  const style = STYLES[Math.floor(rng() * STYLES.length)];
  const solid = new ModelBuilder();
  const light = new ModelBuilder();
  addRoundFrame(solid, site, style.frame);
  addHinge(solid, 0.4, -0.38);
  addHinge(solid, -0.42, 0.05);

  // Runder Messingknauf genau in der Mitte, wie es sich für eine runde Tür gehört
  solid
    .add(new THREE.CylinderGeometry(0.115, 0.125, 0.03, 16), 0xc4812c, {
      position: [0.1, -0.06, LEAF + 0.02],
      rotation: [Math.PI / 2, 0, 0]
    })
    .add(new THREE.SphereGeometry(0.082, 12, 10), BRASS, { position: [0.1, -0.06, LEAF + 0.1] });

  // Rundes Guckfenster mit Sprossen
  solid
    .add(new THREE.TorusGeometry(PEEPHOLE.radius, 0.045, 8, 24), style.frame, {
      position: [0, PEEPHOLE.y, LEAF + 0.02]
    })
    .add(new THREE.BoxGeometry(PEEPHOLE.radius * 2, 0.035, 0.03), style.frame, {
      position: [0, PEEPHOLE.y, LEAF + 0.035]
    })
    .add(new THREE.BoxGeometry(0.035, PEEPHOLE.radius * 2, 0.03), style.frame, {
      position: [0, PEEPHOLE.y, LEAF + 0.035]
    });
  addLantern(solid, light);
  addDoorstep(solid, site, style.frame);

  const fromLantern = getLampLight(LANTERN, 1.15, 0.5);
  const fromInside = getLampLight([0, PEEPHOLE.y, LEAF], 0.5, 0.22);
  const glow = (x: number, y: number, z: number): number => fromLantern(x, y, z) + fromInside(x, y, z);
  return {
    layers: [
      { geometry: solid.build(), glow },
      { geometry: createPlankLeaf(rng, style.planks), glow },
      { geometry: light.build(), glow: 1 },
      { geometry: createGlowPane(PEEPHOLE.radius, LEAF + 0.02).translate(0, PEEPHOLE.y, 0), glow: 1 }
    ]
  };
}

export const GnomeDoorPlugin: SceneObjectPlugin = createGnomePlugin({
  id: 'gnome-door',
  label: 'Tür',
  hint: 'Auf den Stamm tippen: Dort zieht ein Wichtel ein, mit runder Holztür und Laterne.',
  icon: '🚪',
  radius: 0.36,
  maxShare: 0.58,
  minLimbRadius: 0.2,
  standsOnGround: true,
  build: buildDoor
});
