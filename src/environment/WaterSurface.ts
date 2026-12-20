import * as THREE from 'three';
import type { WindSystem } from '../core/WindSystem';
import { createRng } from '../utils/rng';
import type { SnowUniform } from './snowShader';
import { getGridPoint, GRID_SIZE } from './TerrainMap';
import { WATER_LEVEL, type WaterMap } from './WaterMap';

const WAVE_TEXTURE_SIZE = 128;

/**
 * Nahtlos wiederholbares Wellenbild: Neigung in x und z (Rot, Grün) und Höhe (Blau), aus vielen
 * Wellen unterschiedlicher Richtung und Länge.
 */
function createWaveTexture(): THREE.DataTexture {
  const size = WAVE_TEXTURE_SIZE;
  const rng = createRng(2024);
  const waves = Array.from({ length: 26 }, (_, i) => {
    const length = 2 + i * 0.5;
    const angle = rng() * Math.PI * 2;
    // Nur ganze Wellen je Kachel schließen nahtlos aneinander an
    const kx = Math.round(Math.cos(angle) * length);
    const kz = Math.round(Math.sin(angle) * length);
    return { kx, kz, height: 1 / (Math.hypot(kx, kz) + 1), phase: rng() * Math.PI * 2 };
  });
  const values = new Float32Array(size * size * 3);
  for (let i = 0; i < size * size; i++) {
    const x = ((i % size) / size) * Math.PI * 2;
    const z = (Math.floor(i / size) / size) * Math.PI * 2;
    for (const { kx, kz, height, phase } of waves) {
      const angle = kx * x + kz * z + phase;
      values[i * 3] += kx * height * Math.cos(angle);
      values[i * 3 + 1] += kz * height * Math.cos(angle);
      values[i * 3 + 2] += height * Math.sin(angle);
    }
  }
  const peak = (channel: number): number => {
    let max = 0;
    for (let i = channel; i < values.length; i += 3) max = Math.max(max, Math.abs(values[i]));
    return max;
  };
  const peaks = [peak(0), peak(1), peak(2)];
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round((values[i * 3 + c] / peaks[c]) * 127 + 128);
    data[i * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

const VERTEX_SHADER = /* glsl */ `
  attribute float aDepth;
  attribute vec2 aFlow;
  varying float vDepth;
  varying vec2 vFlow;
  varying vec3 vPos;
  #include <common>
  #include <fog_pars_vertex>
  #include <shadowmap_pars_vertex>

  void main() {
    #include <beginnormal_vertex>
    #include <defaultnormal_vertex>
    #include <begin_vertex>
    #include <project_vertex>
    #include <worldpos_vertex>
    #include <shadowmap_vertex>
    #include <fog_vertex>
    vDepth = aDepth;
    vFlow = aFlow;
    vPos = (modelMatrix * vec4(position, 1.0)).xyz;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uHaloColor;
  uniform vec3 uCelestialDir;
  uniform sampler2D uWaves;
  uniform float uTime;
  uniform float uWindStrength;
  uniform float uSnowAmount;
  uniform float uRain;
  varying float vDepth;
  varying vec2 vFlow;
  varying vec3 vPos;
  #include <common>
  #include <packing>
  #include <fog_pars_fragment>
  #include <bsdfs>
  #include <lights_pars_begin>
  #include <shadowmap_pars_fragment>

  vec3 readWaves(vec2 p) {
    return texture2D(uWaves, p).xyz * 2.0 - 1.0;
  }

  // Derselbe Farbverlauf wie am Himmel (siehe SkySystem), samt Schein um Sonne oder Mond
  vec3 getSky(vec3 dir, float shine) {
    vec3 color = mix(uHorizon, uMid, smoothstep(0.0, 0.28, dir.y));
    color = mix(color, uZenith, smoothstep(0.24, 0.85, dir.y));
    float toward = max(dot(dir, uCelestialDir), 0.0);
    color += uHaloColor * pow(toward, 10.0) * 0.3;
    return color + uHaloColor * shine * (pow(toward, 90.0) * 0.5 + pow(toward, 900.0) * 9.0);
  }

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  // Je Feld ein Tropfen nach dem anderen, jeder an einer anderen Stelle
  float getRainRing(vec2 p) {
    vec2 cell = floor(p);
    float beat = uTime * 0.85 + hash(cell) * 9.0;
    float age = fract(beat);
    float drop = floor(beat);
    vec2 center = 0.3 + 0.4 * vec2(hash(cell + drop), hash(cell - drop - 7.0));
    float gap = abs(length(p - cell - center) - age * 0.28);
    return smoothstep(0.04, 0.0, gap) * (1.0 - age);
  }

  void main() {
    vec2 p = vPos.xz;
    float flow = length(vFlow);

    // Wellen: stehendes Wasser kräuselt der Wind, im Fluss wandern sie mit der Strömung
    vec3 ripples = readWaves(p * 0.11 + uTime * vec2(0.012, 0.006)) +
      readWaves(p.yx * 0.26 + uTime * vec2(-0.011, 0.017)) * 0.8;
    vec3 waves = ripples * (0.3 + 0.4 * uWindStrength);
    if (flow > 0.02) {
      // Zwei versetzte Abläufe blenden ineinander, sonst würde sich das Muster endlos verzerren
      vec2 phase = fract(uTime * 0.42 + vec2(0.0, 0.5));
      vec2 drift = vFlow * 0.52;
      vec3 a = readWaves(p * 0.3 - drift * phase.x);
      vec3 b = readWaves(p * 0.3 + 0.37 - drift * phase.y);
      waves = mix(waves, mix(a, b, abs(phase.x * 2.0 - 1.0)) * 1.15 + ripples * 0.2, min(1.0, flow * 1.4));
    }
    // Feines Plätschern: Die Uferlinie bewegt sich ein wenig
    float depth = vDepth + waves.z * 0.025;
    if (depth <= 0.0) discard;

    float rings = 0.0;
    if (uRain > 0.01) rings = (getRainRing(p * 1.5) + getRainRing(p * 2.1 + 5.3)) * uRain;

    // Das Eis wächst vom Ufer zur Mitte
    float ice = smoothstep(0.0, 0.18, uSnowAmount * 1.3 - min(vDepth, 0.9) * 1.1 - 0.02 - waves.z * 0.05);

    float steepness = mix(0.17, 0.02, ice);
    vec3 normal = normalize(vec3(-waves.x * steepness - rings * 0.1, 1.0, -waves.y * steepness));
    vec3 toEye = normalize(cameraPosition - vPos);
    float facing = max(dot(toEye, normal), 0.0);
    float mirror = 0.04 + 0.8 * pow(1.0 - facing, 3.5);

    // Licht: Sonne oder Mond samt Schatten des Baums, Aufhelllicht und Himmel
    vec3 viewNormal = normalize((viewMatrix * vec4(normal, 0.0)).xyz);
    float sunlit = 1.0;
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      DirectionalLightShadow shadow = directionalLightShadows[0];
      sunlit = getShadow(
        directionalShadowMap[0],
        shadow.shadowMapSize,
        shadow.shadowIntensity,
        shadow.shadowBias,
        shadow.shadowRadius,
        vDirectionalShadowCoord[0]
      );
    #endif
    vec3 light = ambientLightColor;
    #if NUM_HEMI_LIGHTS > 0
      light += getHemisphereLightIrradiance(hemisphereLights[0], viewNormal);
    #endif
    #if NUM_DIR_LIGHTS > 0
      light += directionalLights[0].color * max(dot(viewNormal, directionalLights[0].direction), 0.0) * sunlit;
    #endif
    #if NUM_DIR_LIGHTS > 1
      light += directionalLights[1].color * max(dot(viewNormal, directionalLights[1].direction), 0.0);
    #endif
    light *= RECIPROCAL_PI;

    vec3 reflected = reflect(-toEye, normal);
    reflected.y = abs(reflected.y);
    vec3 sky = getSky(reflected, sunlit * (1.0 - ice * 0.8));

    vec3 body = mix(vec3(0.13, 0.33, 0.29), vec3(0.02, 0.135, 0.17), smoothstep(0.05, 0.75, vDepth)) * light;
    body += light * (rings * 0.5 + flow * smoothstep(0.45, 0.9, waves.z) * 0.14);
    // Heller Saum, wo das Wasser an Land schwappt
    body += light * smoothstep(0.07, 0.015, depth) * 0.22;
    float cover = smoothstep(0.0, 0.55, vDepth) * 0.68 + 0.22;

    if (ice > 0.0) {
      vec3 grain = readWaves(p * 0.07 + 0.31);
      float cracks = smoothstep(0.05, 0.0, abs(grain.x + readWaves(p * 0.23).y * 0.12));
      vec3 iceColor = mix(vec3(0.36, 0.55, 0.64), vec3(0.6, 0.76, 0.84), grain.z * 0.5 + 0.5);
      iceColor = mix(iceColor, vec3(0.84, 0.91, 0.97), max(cracks * 0.55, smoothstep(0.15, 0.55, grain.y + grain.z * 0.4) * 0.8));
      body = mix(body, iceColor * light, ice);
      cover = mix(cover, 0.96, ice);
      mirror *= 1.0 - ice * 0.55;
    }

    float alpha = 1.0 - (1.0 - cover) * (1.0 - mirror);
    vec3 color = (body * cover * (1.0 - mirror) + sky * mirror) / alpha + light * rings * 0.16;
    // Am Ufer läuft das Wasser durchsichtig aus. Flach betrachtet geht der Blick durch mehr davon.
    float edge = smoothstep(0.0, 0.03, depth / max(toEye.y, 0.06) * 0.7);
    gl_FragColor = vec4(color, alpha * edge);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

export interface WaterSurfaceOptions {
  wind: WindSystem;
  snow: SnowUniform;
  /** Farben des Himmels, der sich im Wasser spiegelt (siehe `SkySystem.skyUniforms`) */
  sky: Record<string, THREE.IUniform>;
}

/**
 * Die sichtbare Oberfläche aller Seen und Flüsse in einem einzigen Netz. Sie spiegelt nur den Himmel,
 * nicht den Baum: Dafür müsste die ganze Szene in jedem Bild ein zweites Mal gezeichnet werden.
 */
export class WaterSurface {
  public readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private shownRevision = 0;
  private isRaining = false;

  constructor(
    scene: THREE.Scene,
    private readonly water: WaterMap,
    { wind, snow, sky }: WaterSurfaceOptions
  ) {
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights),
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        ...sky,
        uTime: wind.uniforms.uTime,
        uWindStrength: wind.uniforms.uWindStrength,
        uSnowAmount: snow,
        uRain: { value: 0 },
        uWaves: { value: null }
      },
      lights: true,
      fog: true,
      transparent: true
    });
    this.mesh = new THREE.Mesh(createGridGeometry(), material);
    this.mesh.name = 'WaterSurface';
    this.mesh.position.y = WATER_LEVEL;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    // Vor Nebel, Regen und Glühwürmchen zeichnen: Sie schweben alle darüber
    this.mesh.renderOrder = -1;
    scene.add(this.mesh);
  }

  public setRaining(isRaining: boolean): void {
    this.isRaining = isRaining;
  }

  public update(dt: number): void {
    const { uRain } = this.mesh.material.uniforms;
    const step = dt / 1.5;
    uRain.value = THREE.MathUtils.clamp(uRain.value + (this.isRaining ? step : -step), 0, 1);
    if (this.shownRevision === this.water.revision) return;
    this.shownRevision = this.water.revision;
    this.refresh();
  }

  private refresh(): void {
    const { water, mesh } = this;
    mesh.visible = water.hasWater;
    if (!water.hasWater) return;
    // Erst beim ersten Gewässer berechnen, die meisten Szenen brauchen es nicht
    mesh.material.uniforms.uWaves.value ??= createWaveTexture();

    const { aDepth, aFlow } = mesh.geometry.attributes as Record<string, THREE.BufferAttribute>;
    (aDepth.array as Float32Array).set(water.depths);
    (aFlow.array as Float32Array).set(water.flows);
    aDepth.needsUpdate = true;
    aFlow.needsUpdate = true;

    const index = mesh.geometry.index!;
    const triangles = index.array as Uint16Array;
    const bounds = new THREE.Box3();
    const point = new THREE.Vector3();
    let count = 0;
    for (let i = 0; i < GRID_SIZE * (GRID_SIZE - 1); i++) {
      if (i % GRID_SIZE === GRID_SIZE - 1) continue;
      const corners = [i, i + 1, i + GRID_SIZE, i + GRID_SIZE + 1];
      if (!corners.some((corner) => water.isWet(corner))) continue;
      const [a, b, c, d] = corners;
      // Dieselben Dreiecke wie der Boden darunter, sonst passte die Tiefe dazwischen nicht
      triangles.set([a, c, b, c, d, b], count);
      count += 6;
      const { x, z } = getGridPoint(i);
      bounds.expandByPoint(point.set(x, 0, z)).expandByPoint(point.set(x + 1, 0, z + 1));
    }
    index.needsUpdate = true;
    mesh.geometry.setDrawRange(0, count);
    mesh.geometry.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
  }
}

function createGridGeometry(): THREE.BufferGeometry {
  const count = GRID_SIZE * GRID_SIZE;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const { x, z } = getGridPoint(i);
    positions.set([x, 0, z], i * 3);
    normals[i * 3 + 1] = 1;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('aDepth', new THREE.BufferAttribute(new Float32Array(count), 1));
  geometry.setAttribute('aFlow', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  geometry.setIndex(new THREE.BufferAttribute(new Uint16Array((GRID_SIZE - 1) ** 2 * 6), 1));
  return geometry;
}
