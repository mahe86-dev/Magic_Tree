import * as THREE from 'three';
import type { WindSystem } from '../core/WindSystem';
import type { Season } from '../tree/types';
import { createRng, fbm2D, randRange } from '../utils/rng';
import { createFootprintTest } from './footprints';
import type { StoneFootprint } from './GroundClearing';
import type { SnowUniform } from './snowShader';
import type { TerrainRegion } from './TerrainMap';

/** Farbe der Halmspitzen; die Farbvielfalt der einzelnen Büschel wird daraufmultipliziert */
const SEASON_BLADES: Record<Season, THREE.Color> = {
  spring: new THREE.Color(0x7dbb40),
  summer: new THREE.Color(0x5a9a3c),
  autumn: new THREE.Color(0xb3924c),
  winter: new THREE.Color(0x8d9477)
};

const TUFT_COUNT = 1800;
const BLADES_PER_TUFT = 7;
const INNER_RADIUS = 1.35;
const OUTER_RADIUS = 20;
/** So tief stecken die Büschel im Boden, damit am Hang kein Halm in der Luft beginnt */
const ROOT_DEPTH = 0.03;
/** Höhe von Büscheln, die neben kleinen Tieren und Blumen stehen */
const SHORT_GRASS = 0.45;

/**
 * Wie üppig das Gras an einer Stelle wächst (0 = kaum, 1 = dicht): Es steht in Gruppen und läuft
 * zum Rand der Lichtung hin aus.
 */
export function grassDensityAt(x: number, z: number): number {
  const patches = THREE.MathUtils.smoothstep(fbm2D(x * 0.34 + 5, z * 0.34 + 9, 2), 0.32, 0.66);
  const rim = 1 - THREE.MathUtils.smoothstep(Math.hypot(x, z), 10, OUTER_RADIUS);
  return (0.18 + patches * 0.82) * rim;
}

/** Umkreis, in dem das Gras kurz bleibt, damit kleine Objekte zu sehen sind */
export interface ShortGrassSpot {
  x: number;
  z: number;
  radius: number;
}

export interface GrassFieldOptions {
  wind: WindSystem;
  snow: SnowUniform;
  /** Aktuelle Jahreszeit-Färbung des Waldbodens (wird laufend verändert) */
  groundTint: THREE.Color;
  getHeightAt: (x: number, z: number) => number;
  getGroundColorAt: (x: number, z: number, target: THREE.Color) => THREE.Color;
  /** Wie viel nackte Erde zu sehen ist (0–1); an steilen Hängen hält sich kein Gras */
  getBareness: (x: number, z: number) => number;
}

/** Ein Büschel aus schmalen, nach außen gebogenen Halmen (je 3 Dreiecke) */
function createTuftGeometry(): THREE.BufferGeometry {
  const rng = createRng(4711);
  const positions: number[] = [];
  const normals: number[] = [];
  const index: number[] = [];
  const normal = new THREE.Vector3();

  for (let b = 0; b < BLADES_PER_TUFT; b++) {
    const angle = ((b + randRange(rng, -0.3, 0.3)) / BLADES_PER_TUFT) * Math.PI * 2;
    const outX = Math.cos(angle);
    const outZ = Math.sin(angle);
    const root = randRange(rng, 0.01, 0.09);
    const height = randRange(rng, 0.28, 0.52);
    const lean = randRange(rng, 0.06, 0.24);
    const halfWidth = randRange(rng, 0.017, 0.026);
    // Halme stehen leicht verdreht, damit aus jeder Richtung genug Fläche zu sehen ist
    const twist = angle + Math.PI / 2 + randRange(rng, -0.6, 0.6);
    const sideX = Math.cos(twist) * halfWidth;
    const sideZ = Math.sin(twist) * halfWidth;

    const first = positions.length / 3;
    const addPoint = (t: number, width: number) => {
      const out = root + lean * t * t;
      positions.push(outX * out + sideX * width, height * t, outZ * out + sideZ * width);
      // Am Fuß zeigt die Normale wie beim Boden nach oben, damit beide gleich hell sind
      normal.set(outX * 0.4 * t, 1, outZ * 0.4 * t).normalize();
      normals.push(normal.x, normal.y, normal.z);
    };
    addPoint(0, -0.7);
    addPoint(0, 0.7);
    addPoint(0.5, -0.9);
    addPoint(0.5, 0.9);
    addPoint(1, 0);
    index.push(first, first + 1, first + 3, first, first + 3, first + 2, first + 2, first + 3, first + 4);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setIndex(index);
  return geom;
}

/**
 * Wiegende Grasbüschel rund um den Baum. Am Fuß haben die Halme die Farbe des Bodens und gehen
 * nach oben in die Farbe der Jahreszeit über. Unter Steinen wird das Gras ausgeblendet.
 */
export class GrassField {
  public readonly mesh: THREE.InstancedMesh;
  private readonly bladeColor = new THREE.Color().copy(SEASON_BLADES.summer);
  /** Lage aller Büschel, unabhängig davon, ob gerade ein Stein darauf liegt */
  private readonly restMatrices: Float32Array;
  /** Wie hoch jedes Büschel gerade steht: 0 = verschwunden, 1 = ungestört */
  private readonly sizeByObjects = new Float32Array(TUFT_COUNT).fill(1);
  private readonly sizeBySlope = new Float32Array(TUFT_COUNT).fill(1);

  constructor(private readonly options: GrassFieldOptions) {
    const geom = createTuftGeometry();
    // Gleiche Oberfläche wie der Waldboden, sonst wären die Halme am Fuß als Kante zu sehen
    const mat = new THREE.MeshStandardMaterial({
      side: THREE.DoubleSide,
      roughness: 0.95,
      metalness: 0.02
    });
    // Das Material teilt sich die Farbe, damit `update` sie ohne Umweg ändern kann
    mat.color = this.bladeColor;
    this.applyShader(mat, options);

    this.mesh = new THREE.InstancedMesh(geom, mat, TUFT_COUNT);
    this.mesh.name = 'GrassField';
    this.mesh.receiveShadow = true;
    this.plant(options);
    this.restMatrices = (this.mesh.instanceMatrix.array as Float32Array).slice();
  }

  public update(season: Season, blend: number): void {
    this.bladeColor.lerp(SEASON_BLADES[season], blend);
  }

  /** Springt ohne Übergang in die Farbe der Jahreszeit */
  public settle(season: Season): void {
    this.bladeColor.copy(SEASON_BLADES[season]);
  }

  /**
   * Blendet Büschel unter Steinen aus und kürzt sie neben kleinen Objekten. Geht immer von der
   * ursprünglichen Wiese aus, damit das Gras nachwächst, sobald ein Objekt weg ist.
   */
  public updateFootprints(footprints: StoneFootprint[], shortSpots: ShortGrassSpot[] = []): void {
    const isCovered = createFootprintTest(footprints);
    for (let i = 0; i < TUFT_COUNT; i++) {
      const x = this.restMatrices[i * 16 + 12];
      const z = this.restMatrices[i * 16 + 14];
      const isShort = shortSpots.some((s) => (s.x - x) ** 2 + (s.z - z) ** 2 < s.radius ** 2);
      this.sizeByObjects[i] = isCovered(x, z) ? 0 : isShort ? SHORT_GRASS : 1;
      this.writeTuft(i);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Der Boden hat sich geändert: Büschel mitnehmen, an steilen Hängen ausdünnen, Fußfarbe angleichen */
  public followGround(region: TerrainRegion): void {
    const { getHeightAt, getGroundColorAt, getBareness } = this.options;
    const roots = this.mesh.geometry.getAttribute('aGround') as THREE.InstancedBufferAttribute;
    const color = new THREE.Color();
    for (let i = 0; i < TUFT_COUNT; i++) {
      const x = this.restMatrices[i * 16 + 12];
      const z = this.restMatrices[i * 16 + 14];
      if (x < region.minX || x > region.maxX || z < region.minZ || z > region.maxZ) continue;
      this.restMatrices[i * 16 + 13] = getHeightAt(x, z) - ROOT_DEPTH;
      this.sizeBySlope[i] = 1 - getBareness(x, z);
      getGroundColorAt(x, z, color).toArray(roots.array, i * 3);
      this.writeTuft(i);
    }
    roots.needsUpdate = true;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  private writeTuft(i: number): void {
    const matrices = this.mesh.instanceMatrix.array as Float32Array;
    const size = this.sizeByObjects[i] * this.sizeBySlope[i];
    const o = i * 16;
    // Nur die Achsen verkleinern: Das Büschel schrumpft an Ort und Stelle
    for (let k = o; k < o + 12; k++) matrices[k] = this.restMatrices[k] * size;
    matrices[o + 13] = this.restMatrices[o + 13];
  }

  private plant({ getHeightAt, getGroundColorAt }: GrassFieldOptions): void {
    const rng = createRng(777);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const groundColors = new Float32Array(TUFT_COUNT * 3);

    for (let i = 0; i < TUFT_COUNT; ) {
      const r = INNER_RADIUS + (OUTER_RADIUS - INNER_RADIUS) * Math.pow(rng(), 0.75);
      const angle = rng() * Math.PI * 2;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;

      const density = grassDensityAt(x, z);
      if (rng() > density) continue;

      // Am Stamm bleibt es kurz, damit Pilze und Tiere dort gut zu sehen sind
      const trunkFade = THREE.MathUtils.smoothstep(r, 1.2, 4.5);
      const size = (0.62 + trunkFade * 0.38) * (0.65 + density * 0.6) * randRange(rng, 0.8, 1.2);

      dummy.position.set(x, getHeightAt(x, z) - ROOT_DEPTH, z);
      dummy.rotation.set(
        randRange(rng, -0.12, 0.12),
        rng() * Math.PI * 2,
        randRange(rng, -0.12, 0.12)
      );
      dummy.scale.set(size * 1.15, size * randRange(rng, 0.85, 1.2), size * 1.15);
      dummy.updateMatrix();
      this.mesh.setMatrixAt(i, dummy.matrix);

      // Leichte Farbunterschiede zwischen gelblichen und kühleren Büscheln
      const warm = randRange(rng, -0.12, 0.16);
      const light = randRange(rng, 0.78, 1.14);
      this.mesh.setColorAt(i, color.setRGB(light * (1 + warm), light, light * (1 - warm)));
      getGroundColorAt(x, z, color).toArray(groundColors, i * 3);
      i++;
    }

    this.mesh.geometry.setAttribute('aGround', new THREE.InstancedBufferAttribute(groundColors, 3));
  }

  private applyShader(mat: THREE.MeshStandardMaterial, options: GrassFieldOptions): void {
    const { wind, snow, groundTint } = options;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = wind.uniforms.uTime;
      shader.uniforms.uWindStrength = wind.uniforms.uWindStrength;
      shader.uniforms.uWindDir = wind.uniforms.uWindDir;
      shader.uniforms.uSnowAmount = snow;
      shader.uniforms.uGroundTint = { value: groundTint };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          attribute vec3 aGround;
          uniform float uTime;
          uniform float uWindStrength;
          uniform vec2 uWindDir;
          uniform float uSnowAmount;
          varying float vTip;
          varying vec3 vGround;
        `
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          vTip = clamp(position.y / 0.45, 0.0, 1.0);
          vGround = aGround;
          // Unter Schnee schauen nur noch die oberen Halme heraus
          transformed.y *= 1.0 - 0.4 * uSnowAmount;

          // Böen laufen sichtbar als Wellen in Windrichtung über die Lichtung
          vec2 tuftPos = instanceMatrix[3].xz;
          float wave = sin(dot(tuftPos, vec2(0.62, 0.3)) - uTime * 1.7) * 0.5 + 0.5;
          float flutter = sin(uTime * 4.6 + tuftPos.x * 5.1 + tuftPos.y * 3.7 + position.x * 9.0);
          float bend = uWindStrength * (0.05 + 0.17 * wave + 0.025 * flutter) * vTip * vTip;
          // Windrichtung in das gedrehte Büschel umrechnen, damit sich alle gleich neigen
          mat3 tuft = mat3(instanceMatrix);
          vec3 axisSq = vec3(dot(tuft[0], tuft[0]), dot(tuft[1], tuft[1]), dot(tuft[2], tuft[2]));
          vec3 windLocal = (vec3(uWindDir.x, -0.35 * bend, uWindDir.y) * tuft) / max(axisSq, vec3(1e-5));
          transformed += windLocal * bend;
        `
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uSnowAmount;
          uniform vec3 uGroundTint;
          varying float vTip;
          varying vec3 vGround;
        `
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          #include <color_fragment>
          diffuseColor.rgb = mix(vGround * uGroundTint, diffuseColor.rgb, smoothstep(0.0, 0.85, vTip));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.91, 0.97), uSnowAmount * (0.3 + vTip * 0.45));
        `
        )
        .replace(
          '#include <normal_fragment_begin>',
          /* glsl */ `
          #include <normal_fragment_begin>
          // Rückseiten genauso beleuchten wie Vorderseiten, sonst wären sie fast schwarz
          normal *= faceDirection;
        `
        );
    };
  }
}
