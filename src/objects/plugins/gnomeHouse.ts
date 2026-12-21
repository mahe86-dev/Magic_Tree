import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyTopSnowShader, type SnowUniform } from '../../environment/snowShader';
import { SPECIES_CONFIGS } from '../../tree/species';
import { createRng, noise2D, randRange } from '../../utils/rng';
import { blend, ModelBuilder, type Coat } from '../modelParts';
import { readScale } from '../objectPose';
import { toSurfaceSpot, type SurfaceSpot } from '../treeAttachment';
import { findTrunkPlace, FRAME_SIZE, isThinTwig, measureBark, type TrunkMount, type TrunkPlace } from '../trunkFit';
import type { ObjectSceneContext, PlacedObjectInstance, SceneObjectPlugin } from '../types';

type Rng = () => number;

/** Bauteile, die gleich stark leuchten; ihre Form trägt Farben an den Eckpunkten */
export interface GlowLayer {
  geometry: THREE.BufferGeometry;
  /** 0 = leuchtet nie, 1 = helle Scheibe; als Funktion für Licht, das von einer Lampe auf das Holz fällt */
  glow: number | GlowAt;
}

type GlowAt = (x: number, y: number, z: number) => number;

export interface GnomeModel {
  layers: GlowLayer[];
  /** Blüten, die im Winter fehlen */
  blossoms?: THREE.BufferGeometry;
}

/** Alles, was ein Bauteil über seinen Platz wissen muss. Längen sind Vielfache der Öffnung. */
export interface GnomeSite {
  rng: Rng;
  /** Bis hierhin reicht die Einfassung in den Stamm hinein */
  back: number;
  /** Hier liegt die Rinde hinter der Mitte: Neben Wurzeln steht die Öffnung weiter vor */
  wall: number;
  /** So breit läuft die Rinde rund um die Einfassung am Stamm aus */
  rim: number;
  bark: { base: number; dark: number; accent: number };
  /** Höhe des Waldbodens vor dem Stamm; ohne Boden in der Nähe `null` */
  groundAt: ((x: number, z: number) => number) | null;
}

export interface GnomePart extends TrunkMount {
  id: string;
  label: string;
  hint: string;
  icon: string;
  build(site: GnomeSite): GnomeModel;
}

const DAY_GLOW = 0.3;
const NIGHT_GLOW = 1.25;
/** Vorderkante der Einfassung vor der Rinde */
export const FRAME_FRONT = 0.32;
/** Schwebt die Einfassung höher als so viele Meter über dem Boden, gibt es keine Trittsteine mehr */
const MAX_STEP_GAP = 0.1;

const TAU = Math.PI * 2;

const hexOf = (color: string): number => new THREE.Color(color).getHex();

/** Dreht eine um die Hochachse gebaute Form so, dass sie nach vorn (+Z) schaut */
function createRing(profile: Array<[radius: number, z: number]>, segments: number, start = 0, length = TAU) {
  return new THREE.LatheGeometry(
    profile.map(([r, z]) => new THREE.Vector2(r, z)),
    segments,
    start,
    length
  ).rotateX(Math.PI / 2);
}

/** Runde Einfassung aus Holzklötzen, die aus der Rinde herauswächst */
export function addRoundFrame(builder: ModelBuilder, site: GnomeSite, wood: number): void {
  const { rng, back, wall, rim, bark } = site;
  const front = FRAME_FRONT;
  const offset = rng() * 50;
  /** Rindenfurchen laufen von der Einfassung zum Stamm: 0 = Grat, 1 = tiefe Furche */
  const getFurrow = (x: number, y: number, z: number): number => {
    const around = Math.atan2(y, x) * 4.6 + offset;
    return THREE.MathUtils.smoothstep(noise2D(around + noise2D(z * 2.2, offset) * 0.7, z * 0.8), 0.25, 0.75);
  };
  // Von hinten nach vorn; die Reihen 2 bis 7 bekommen ihre Trichterform weiter unten
  const flare = Array.from({ length: 6 }, (_, i) => 1 - i / 5);
  const profile: Array<[number, number]> = [
    [0, back],
    [rim, back],
    ...flare.map((): [number, number] => [1.23, 0]),
    [1.17, front - 0.09],
    [1.1, front - 0.05],
    [1.0, front - 0.05],
    [0.985, 0.02]
  ];
  const collar = createRing(profile, 56);
  const points = collar.attributes.position;
  for (let i = 0; i < points.count; i++) {
    const row = i % profile.length;
    if (row === 0 || row > flare.length + 1) continue;
    const angle = Math.atan2(points.getY(i), points.getX(i));
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    // Seitlich weicht der runde Stamm zurück, oben läuft die Rinde wie eine Augenbraue in ihm aus
    const depth = THREE.MathUtils.lerp(Math.max(wall - 0.25, back), back, cos * cos);
    const widest = rim + Math.max(sin, 0) ** 2 * 0.3;
    const share = row === 1 ? 1 : flare[row - 2];
    const z = row === 1 ? back : THREE.MathUtils.lerp(front * 0.35, depth, share);
    const knot = (noise2D(cos * 3.1 + offset, sin * 3.1) - 0.5) * 0.15;
    const relief = (0.5 - getFurrow(cos, sin, z)) * 0.075 * (0.4 + share);
    const r = THREE.MathUtils.lerp(1.23, widest, share ** 1.6) * (1 + knot + relief);
    points.setXYZ(i, cos * r, sin * r, z);
  }
  collar.computeVertexNormals();
  builder.add(collar, (x, y, z, target) => {
    if (Math.hypot(x, y) < 1.13) return target.setHex(0x3a2416);
    const patch = noise2D(x * 2.6 - offset, y * 2.6 + z);
    blend(target.setHex(bark.base), bark.accent, THREE.MathUtils.smoothstep(patch, 0.4, 0.8) * 0.8);
    return blend(target, bark.dark, getFurrow(x, y, z) * 0.6);
  });

  const blocks = 14;
  for (let i = 0; i < blocks; i++) {
    const size = 1 + randRange(rng, -0.012, 0.02);
    const lift = randRange(rng, -0.012, 0.014);
    const tone = randRange(rng, -0.16, 0.2);
    const block = createRing(
      [
        [1.19 * size, front - 0.2],
        [1.2 * size, front - 0.05 + lift],
        [1.165 * size, front - 0.01 + lift],
        [1.09, front + 0.012 + lift],
        [1.0, front - 0.012 + lift],
        [0.965, front - 0.05],
        [0.96, front - 0.2]
      ],
      4,
      (i / blocks) * TAU + 0.014,
      TAU / blocks - 0.028
    );
    builder.add(block, (x, y, _z, target) => {
      const grain = noise2D(Math.hypot(x, y) * 26 + i * 7, Math.atan2(y, x) * 3);
      return shade(target.setHex(wood), tone + (grain - 0.5) * 0.3);
    });
  }
}

/** Lichtschein rund um eine Lampe: Bei `reach` Abstand ist er auf ein gutes Drittel abgefallen */
export function getLampLight(
  lamp: readonly [x: number, y: number, z: number],
  reach: number,
  strength: number
): GlowAt {
  return (x, y, z) => {
    const distance = Math.hypot(x - lamp[0], y - lamp[1], z - lamp[2]) / reach;
    return strength * Math.exp(-distance * distance);
  };
}

/** Heller (+) oder dunkler (−) */
export function shade(target: THREE.Color, amount: number): THREE.Color {
  return target.multiplyScalar(1 + amount);
}

/** Runde Scheibe mit warmem Licht, in der Mitte am hellsten */
export function createGlowPane(radius: number, z: number): THREE.BufferGeometry {
  const glow: Coat = (x, y, _z, target) =>
    blend(target.setHex(0xffd27a), 0xe07a24, Math.hypot(x, y + radius * 0.15) / radius);
  return new ModelBuilder()
    .add(new THREE.RingGeometry(0, radius, 24, 3), glow, { position: [0, 0, z] })
    .build();
}

/** Hängt an jeden Eckpunkt an, wie stark er leuchtet. So reicht ein Zeichenaufruf für Holz, Stoff und Licht. */
function mergeLayers({ layers, blossoms }: GnomeModel): { geometry: THREE.BufferGeometry; bare: number } {
  const all = blossoms ? [...layers, { geometry: blossoms, glow: 0.16 }] : layers;
  const parts = all.map(({ geometry, glow }) => {
    const { color: rgb, position: p } = geometry.attributes;
    const colors = new Float32Array(rgb.count * 4);
    for (let i = 0; i < rgb.count; i++) {
      const strength = typeof glow === 'number' ? glow : glow(p.getX(i), p.getY(i), p.getZ(i));
      colors.set([rgb.getX(i), rgb.getY(i), rgb.getZ(i), strength], i * 4);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
    return geometry;
  });
  const geometry = mergeGeometries(parts);
  // Die Blüten stehen am Ende, damit sie sich im Winter einfach weglassen lassen
  const bare = geometry.index!.count - (blossoms?.index!.count ?? 0);
  for (const part of parts) part.dispose();
  return { geometry, bare };
}

function createMaterial(glow: { value: number }, snow?: SnowUniform): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.02 });
  material.customProgramCacheKey = () => 'gnome_house';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGlow = glow;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uGlow;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * vColor.a * uGlow;'
      );
  };
  applyTopSnowShader(material, snow, {
    maxCover: 0.9,
    minSlopeY: 0.45,
    maxSlopeY: 0.85,
    cacheTag: 'gnome_house_snow'
  });
  return material;
}

const readSpot = (data: Record<string, unknown>): SurfaceSpot | null => {
  const [spot] = Array.isArray(data.spots) ? (data.spots as SurfaceSpot[]) : [];
  return spot ?? null;
};

const toSpot = ({ point, facing }: TrunkPlace): SurfaceSpot => ({
  x: point.x,
  y: point.y,
  z: point.z,
  nx: facing.x,
  ny: 0,
  nz: facing.z
});

function buildInstance(
  part: GnomePart,
  id: string,
  seed: number,
  data: Record<string, unknown>,
  ctx: ObjectSceneContext
): PlacedObjectInstance | null {
  const spot = readSpot(data);
  if (!spot) return null;
  const rng = createRng(seed);
  const skeleton = ctx.getSkeleton();
  const scale = readScale(data) ?? 1;
  const { radius, limbRadius } = (skeleton &&
    findTrunkPlace(spot, part, scale, skeleton, undefined, true)) ?? {
    radius: part.radius * scale,
    limbRadius: part.radius * scale * 2
  };
  const point = new THREE.Vector3(spot.x, spot.y, spot.z);
  const facing = new THREE.Vector3(spot.nx, 0, spot.nz).normalize();
  const { front, back } = skeleton
    ? measureBark({ point, facing, radius, limbRadius }, skeleton)
    : { front: 0, back: -radius * 0.3 };
  // Nach einem Baumwechsel kann ein Ast davor liegen; so weit hinaus soll die Einfassung nicht ragen
  const bulge = Math.min(front, radius * 0.6);
  const { barkBaseColor, barkDarkColor, barkAccentColor } = SPECIES_CONFIGS[skeleton?.species ?? 'oak'];

  const { getGroundHeight } = ctx;
  const heightBelow = getGroundHeight && point.y - getGroundHeight(point.x + facing.x * 0.3, point.z + facing.z * 0.3);
  const isNearGround = heightBelow !== undefined && heightBelow < radius * FRAME_SIZE + MAX_STEP_GAP;
  const origin = point.clone().addScaledVector(facing, bulge);
  const model = part.build({
    rng,
    back: (back - bulge - 0.12) / radius,
    wall: -bulge / radius,
    rim: THREE.MathUtils.clamp((limbRadius / radius) * 0.84, 1.3, 1.7),
    bark: { base: hexOf(barkBaseColor), dark: hexOf(barkDarkColor), accent: hexOf(barkAccentColor) },
    groundAt: isNearGround
      ? (x, z) => {
          const [side, out] = [x * radius, z * radius];
          return (
            (getGroundHeight!(
              origin.x + facing.z * side + facing.x * out,
              origin.z - facing.x * side + facing.z * out
            ) -
              origin.y) /
            radius
          );
        }
      : null
  });

  const { geometry, bare } = mergeLayers(model);
  const glow = { value: ctx.isNight() ? NIGHT_GLOW : DAY_GLOW };
  const material = createMaterial(glow, ctx.snowUniform);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const group = new THREE.Group();
  group.name = id;
  group.position.copy(origin);
  group.rotation.y = Math.atan2(facing.x, facing.z);
  group.scale.setScalar(radius);
  group.add(mesh);

  const phase = rng() * TAU;
  let light = glow.value;
  return {
    id,
    pluginId: part.id,
    seed,
    object3D: group,
    anchorPosition: point,
    data,
    update(dt, elapsed, { isNight, snowUniform }) {
      light = THREE.MathUtils.damp(light, isNight() ? NIGHT_GLOW : DAY_GLOW, 2.5, dt);
      // Flackert leicht wie eine Kerze
      const flicker = Math.sin(elapsed * 2.3 + phase) * 0.05 + Math.sin(elapsed * 7.1 + phase * 2) * 0.03;
      glow.value = light * (1 + flicker);
      geometry.setDrawRange(0, (snowUniform?.value ?? 0) < 0.5 ? Infinity : bare);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    }
  };
}

/** Macht aus dem Bauplan einer Tür oder eines Fensters ein Baukasten-Element, das am Stamm sitzt. */
export function createGnomePlugin(part: GnomePart): SceneObjectPlugin {
  const { id: pluginId, label, hint, icon } = part;
  const fitToTrunk: NonNullable<SceneObjectPlugin['fitToTrunk']> = (touched, scale, skeleton, heightAt) => {
    const spot = touched.find((s) => !isThinTwig(s, part, skeleton));
    const place = spot && findTrunkPlace(spot, part, scale, skeleton, heightAt);
    return place ? toSpot(place) : null;
  };
  return {
    id: pluginId,
    label,
    hint,
    icon,
    category: 'magic',
    placementMode: 'surface-paint',
    movement: 'bark',
    canTurn: false,
    fitToTrunk,

    createFromPlacement(id, seed, { surfaceHits = [] }, ctx) {
      const skeleton = ctx.getSkeleton();
      const spot = skeleton && fitToTrunk(surfaceHits.map(toSurfaceSpot), 1, skeleton, ctx.getGroundHeight);
      return spot && buildInstance(part, id, seed, { spots: [spot] }, ctx);
    },

    createFromData(id, seed, data, ctx) {
      return buildInstance(part, id, seed, data, ctx);
    },

    adaptDataToTree(data, _seed, { previous, current, getGroundHeight }) {
      const spot = readSpot(data);
      if (!spot || previous === current) return null;
      const place = findTrunkPlace(spot, part, readScale(data) ?? 1, current, getGroundHeight, true);
      // Auch am selben Platz kann der neue Stamm dicker oder dünner sein
      return place && { ...data, spots: [toSpot(place)] };
    }
  };
}
