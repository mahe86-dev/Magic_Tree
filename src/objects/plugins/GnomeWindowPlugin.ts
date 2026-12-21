import * as THREE from 'three';
import { noise2D, randRange } from '../../utils/rng';
import { blend, ModelBuilder } from '../modelParts';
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

interface Fabric {
  cloth: number;
  trim: number;
}

const FABRICS: Fabric[] = [
  { cloth: 0xdc5a50, trim: 0xfff3e0 }, // Rot
  { cloth: 0x6d9bd6, trim: 0xfdf8ec }, // Himmelblau
  { cloth: 0xf0bf4d, trim: 0xfff6e2 }, // Sonnengelb
  { cloth: 0xe58aa6, trim: 0xfff2f0 }, // Rosa
  { cloth: 0x86b268, trim: 0xfdf8e6 } // Apfelgrün
];
const BLOSSOMS = [0xf26d6d, 0xffd257, 0xf59ac1, 0xffffff, 0xb08ae8];
const FRAME_WOODS = [0xa9743f, 0x8a5a34, 0xb98a55];

/** Hier hält das Band den Stoff zur Seite */
const TIE_Y = -0.12;
const FOLDS = 5;

/** Innere Kante eines Vorhangs: oben fast in der Mitte, am Band ganz außen, darunter wieder etwas weiter */
function getInnerEdge(y: number): number {
  const { smoothstep } = THREE.MathUtils;
  const open = smoothstep(0.86 - y, 0, 0.86 - TIE_Y);
  const above = 0.05 + 0.65 * Math.pow(open, 1.35);
  return y >= TIE_Y ? above : 0.7 - 0.2 * smoothstep(TIE_Y - y, 0, 0.5);
}

/** Ein geraffter Vorhang; `side` = −1 links, +1 rechts */
function createCurtain(side: number, { cloth, trim }: Fabric): THREE.BufferGeometry {
  const [columns, rows] = [22, 22];
  const [top, bottom] = [0.9, -0.86];
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const tint = new THREE.Color();
  for (let r = 0; r <= rows; r++) {
    const y = top + (bottom - top) * (r / rows);
    const outer = Math.sqrt(1 - y * y);
    const inner = Math.min(outer - 0.02, getInnerEdge(y));
    // Je enger gerafft, desto tiefer die Falten
    const depth = 0.028 + 0.05 * (1 - (outer - inner));
    for (let c = 0; c <= columns; c++) {
      const u = c / columns;
      const wave = Math.cos(u * FOLDS * Math.PI * 2);
      positions.push(side * (inner + (outer - inner) * u), y, 0.12 + wave * depth);
      const isTrim = u < 0.1;
      // Punkte aufs Muster: jede zweite Falte versetzt
      const dot = Math.cos(u * FOLDS * Math.PI * 2) * Math.cos((r / rows) * Math.PI * 10 + Math.floor(u * FOLDS) * Math.PI);
      tint.setHex(isTrim ? trim : cloth);
      if (!isTrim) blend(tint, trim, dot > 0.55 ? 0.75 : 0);
      shade(tint, wave * 0.16 - 0.08);
      colors.push(tint.r, tint.g, tint.b);
      if (r === 0 || c === 0) continue;
      const i = r * (columns + 1) + c;
      const up = i - columns - 1;
      if (side > 0) indices.push(up - 1, i - 1, i, up - 1, i, up);
      else indices.push(up - 1, i, i - 1, up - 1, up, i);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Schabracke: schmaler Volant mit runden Bögen, der dem Rahmen oben folgt */
function createValance({ cloth, trim }: Fabric): THREE.BufferGeometry {
  const columns = 40;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const tint = new THREE.Color();
  for (let c = 0; c <= columns; c++) {
    const x = -0.8 + (c / columns) * 1.6;
    const top = Math.sqrt(1 - x * x);
    const scallop = Math.abs(Math.sin((c / columns) * Math.PI * 8));
    const drop = 0.13 + scallop * 0.08;
    const z = 0.19 + scallop * 0.02;
    [top, top - drop * 0.72, top - drop].forEach((y, k) => {
      positions.push(x, y, z + k * 0.008);
      shade(tint.setHex(k === 0 ? cloth : trim), (scallop - 0.7) * 0.2);
      if (k === 1) blend(tint, cloth, 0.7);
      colors.push(tint.r, tint.g, tint.b);
    });
    if (c === 0) continue;
    const i = c * 3;
    for (const k of [0, 1]) indices.push(i - 3 + k, i - 2 + k, i + 1 + k, i - 3 + k, i + 1 + k, i + k);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Fensterbank, meist mit Blumenkasten; liefert die Blüten getrennt, weil sie im Winter fehlen */
function addWindowSill(builder: ModelBuilder, { rng, barkAt }: GnomeSite, wood: number): THREE.BufferGeometry | undefined {
  // Die Bank liegt auf dem Rindenwulst auf
  const [y, z] = [-1.14, FRAME_FRONT + 0.02 + THREE.MathUtils.clamp(barkAt(0, -1.3) - 0.2, 0, 0.4)];
  const plank = (x: number, _y: number, pz: number, target: THREE.Color): THREE.Color =>
    shade(target.setHex(wood), (noise2D(x * 3, pz * 14) - 0.4) * 0.45);
  builder
    .add(new THREE.BoxGeometry(1.95, 0.1, 0.5, 8, 1, 3), plank, { position: [0, y, z] })
    .addPair(() => new THREE.BoxGeometry(0.1, 0.24, 0.3), wood, { position: [0.62, y - 0.15, z - 0.08] });
  if (rng() < 0.25) return undefined;

  const box = { width: 1.5, height: 0.25, y: y + 0.17, z: z + 0.06 };
  builder.add(
    new THREE.BoxGeometry(box.width, box.height, 0.3, 8, 1, 2),
    (x, by, _z, target) =>
      shade(blend(target.setHex(wood), 0xf0c48c, 0.3), (noise2D(x * 3, by * 12) - 0.5) * 0.35),
    { position: [0, box.y, box.z] }
  );
  const flowers = new ModelBuilder();
  const first = Math.floor(rng() * BLOSSOMS.length);
  const count = 9;
  for (let i = 0; i < count; i++) {
    const x = ((i + 0.5) / count - 0.5) * (box.width - 0.08) + randRange(rng, -0.03, 0.03);
    const top = box.y + box.height / 2 + randRange(rng, 0.05, 0.14);
    const out = box.z + randRange(rng, -0.05, 0.1);
    const bush = randRange(rng, 0.1, 0.13);
    builder.add(new THREE.IcosahedronGeometry(bush, 1), (_x, by, _z, target) =>
      blend(target.setHex(0x3f7034), 0x7fae4c, by / bush * 0.5 + 0.5), {
      position: [x, top - 0.06, out - 0.02],
      scale: [1, 0.85, 0.9]
    });
    // Fünf runde Blütenblätter um eine gelbe Mitte
    const color = BLOSSOMS[(first + (i % 3)) % BLOSSOMS.length];
    const [fy, fz] = [top + 0.03, out + bush * 0.85];
    for (let k = 0; k < 5; k++) {
      const angle = (k / 5) * Math.PI * 2 + i;
      flowers.add(new THREE.SphereGeometry(0.032, 6, 4), color, {
        position: [x + Math.sin(angle) * 0.036, fy + Math.cos(angle) * 0.036, fz],
        scale: [1, 1, 0.4]
      });
    }
    flowers.add(new THREE.SphereGeometry(0.02, 6, 5), 0xf2b632, { position: [x, fy, fz + 0.01] });
  }
  return flowers.build();
}

function buildWindow(site: GnomeSite): GnomeModel {
  const { rng } = site;
  const wood = FRAME_WOODS[Math.floor(rng() * FRAME_WOODS.length)];
  const fabric = FABRICS[Math.floor(rng() * FABRICS.length)];
  const solid = new ModelBuilder();
  addRoundFrame(solid, site, wood);

  // Sprossenkreuz vor den Vorhängen
  const bar = FRAME_FRONT - 0.07;
  solid
    .add(new THREE.CapsuleGeometry(0.034, 1.94, 3, 8), wood, { position: [0, 0, bar] })
    .add(new THREE.CapsuleGeometry(0.034, 1.94, 3, 8), wood, {
      position: [0, 0.02, bar],
      rotation: [0, 0, Math.PI / 2]
    });

  // Schleifenbänder, die den Stoff zur Seite raffen
  const ties = new ModelBuilder();
  for (const side of [-1, 1]) {
    ties
      .add(new THREE.TorusGeometry(0.15, 0.028, 6, 14), fabric.trim, {
        position: [side * 0.845, TIE_Y, 0.12],
        rotation: [Math.PI / 2 - 0.25, 0, side * 0.2],
        scale: [1, 0.62, 1]
      })
      .add(new THREE.SphereGeometry(0.045, 8, 6), fabric.trim, { position: [side * 0.74, TIE_Y - 0.01, 0.215] });
  }
  const blossoms = addWindowSill(solid, site, wood);

  return {
    layers: [
      { geometry: solid.build(), glow: getLampLight([0, 0, FRAME_FRONT], 1.05, 0.32) },
      { geometry: createCurtain(-1, fabric), glow: 0.3 },
      { geometry: createCurtain(1, fabric), glow: 0.3 },
      { geometry: createValance(fabric), glow: 0.2 },
      { geometry: ties.build(), glow: 0.25 },
      { geometry: createGlowPane(0.99, 0.03), glow: 1 }
    ],
    blossoms
  };
}

export const GnomeWindowPlugin: SceneObjectPlugin = createGnomePlugin({
  id: 'gnome-window',
  label: 'Fenster',
  hint: 'Auf den Stamm oder einen dicken Ast tippen: rundes Fenster mit gerafften Vorhängen.',
  icon: '🪟',
  radius: 0.23,
  maxShare: 0.42,
  minLimbRadius: 0.14,
  standsOnGround: false,
  build: buildWindow
});
