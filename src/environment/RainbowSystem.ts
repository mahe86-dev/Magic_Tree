import * as THREE from 'three';
import type { RainbowData } from '../core/AppState';

export const RAINBOW_SPHERE_RADIUS = 80;
/** Breite des Spektralbands im 3D-Raum */
export const RAINBOW_BAND_WIDTH = 7.4;

interface RainbowEntry {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  geom: THREE.BufferGeometry;
}

/**
 * Erzeugt weich ausblendende, leuchtende 3D-Märchen-Regenbögen auf der Himmelskuppel
 * per GLSL-Spektralshader (inkl. sanftem Mondbogen-Schimmer bei Nacht).
 */
export class RainbowSystem {
  public readonly group = new THREE.Group();
  private entries: RainbowEntry[] = [];
  private isNight = false;

  constructor(scene: THREE.Scene) {
    this.group.name = 'RainbowSystem';
    scene.add(this.group);
  }

  public syncRainbows(rainbows: RainbowData[], isNight: boolean): void {
    this.isNight = isNight;
    this.clear();
    for (const rb of rainbows) {
      this.addRainbowMesh(rb);
    }
  }

  public setNightMode(isNight: boolean): void {
    this.isNight = isNight;
    for (const e of this.entries) {
      e.mat.uniforms.uOpacity.value = isNight ? 0.72 : 0.88;
    }
  }

  public update(elapsed: number): void {
    for (let i = 0; i < this.entries.length; i++) {
      this.entries[i].mat.uniforms.uTime.value = elapsed + i * 1.7;
    }
  }

  public clear(): void {
    for (const e of this.entries) {
      this.group.remove(e.mesh);
      e.geom.dispose();
      e.mat.dispose();
    }
    this.entries = [];
  }

  private addRainbowMesh(rb: RainbowData): void {
    const segments = 72;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const centerPts = computeRainbowArc(rb, segments);

    const tangent = new THREE.Vector3();
    const radialOut = new THREE.Vector3();
    const bandDir = new THREE.Vector3();
    const pInner = new THREE.Vector3();
    const pOuter = new THREE.Vector3();

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const curr = centerPts[i];
      const prev = centerPts[Math.max(0, i - 1)];
      const next = centerPts[Math.min(segments, i + 1)];
      tangent.subVectors(next, prev).normalize();

      // Radial nach außen auf der Himmelskugel (senkrecht zur Blickrichtung & zur Bogentangente)
      radialOut.copy(curr).normalize();
      bandDir.crossVectors(tangent, radialOut).normalize();
      // Sicherstellen, dass Außenkante (v=1) immer nach oben/außen zeigt
      if (bandDir.y < 0) bandDir.negate();

      pInner.copy(curr).addScaledVector(bandDir, -RAINBOW_BAND_WIDTH * 0.5);
      pOuter.copy(curr).addScaledVector(bandDir, RAINBOW_BAND_WIDTH * 0.5);

      positions.push(pInner.x, pInner.y, pInner.z);
      uvs.push(t, 0);

      positions.push(pOuter.x, pOuter.y, pOuter.z);
      uvs.push(t, 1);

      if (i < segments) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
      fog: false,
      uniforms: {
        uOpacity: { value: this.isNight ? 0.72 : 0.88 },
        uTime: { value: 0 }
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        uniform float uTime;
        varying vec2 vUv;

        // Kräftiges, sattes 7-Farben-Spektrum mit deutlich ausgeprägtem rotem Außenband
        vec3 spectrum(float v) {
          vec3 violet = vec3(0.56, 0.15, 1.00);
          vec3 blue   = vec3(0.10, 0.42, 1.00);
          vec3 cyan   = vec3(0.06, 0.84, 0.96);
          vec3 green  = vec3(0.16, 0.90, 0.32);
          vec3 yellow = vec3(1.00, 0.90, 0.06);
          vec3 orange = vec3(1.00, 0.44, 0.04);
          vec3 red    = vec3(1.00, 0.08, 0.14);

          if (v < 0.15) return violet;
          if (v < 0.28) return mix(violet, blue, (v - 0.15) / 0.13);
          if (v < 0.40) return mix(blue, cyan, (v - 0.28) / 0.12);
          if (v < 0.53) return mix(cyan, green, (v - 0.40) / 0.13);
          if (v < 0.66) return mix(green, yellow, (v - 0.53) / 0.13);
          if (v < 0.78) return mix(yellow, orange, (v - 0.66) / 0.12);
          if (v < 0.86) return mix(orange, red, (v - 0.78) / 0.08);
          return red;
        }

        void main() {
          // Weiches Ausblenden nur an den äußersten 8 % der Kanten -> volles Rot & Violett bleiben sichtbar!
          float bandMask = smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.92, vUv.y);
          // Volle Intensität bis ganz hinunter in den Horizont
          float endMask = smoothstep(0.0, 0.025, vUv.x) * smoothstep(1.0, 0.975, vUv.x);
          // Sanfter märchenhafter Schimmer
          float shimmer = 0.95 + 0.05 * sin(uTime * 0.9 + vUv.x * 8.0);

          vec3 col = spectrum(clamp(vUv.y, 0.0, 1.0)) * 1.12;
          float alpha = bandMask * endMask * uOpacity * shimmer;
          gl_FragColor = vec4(col, alpha);
        }
      `
    });

    const mesh = new THREE.Mesh(geom, mat);
    mesh.renderOrder = -4;
    this.group.add(mesh);
    this.entries.push({ mesh, mat, geom });
  }
}

/** Mittellinie des Bogens auf der Himmelskugel (auch für den Radiergummi) */
export function computeRainbowArc(rb: RainbowData, segments: number): THREE.Vector3[] {
  // Kürzeste Winkeldifferenz zwischen Start- und End-Azimuth berechnen
  let deltaAz = rb.endAzimuth - rb.startAzimuth;
  while (deltaAz > Math.PI) deltaAz -= Math.PI * 2;
  while (deltaAz < -Math.PI) deltaAz += Math.PI * 2;
  if (Math.abs(deltaAz) < 0.25) {
    deltaAz = deltaAz >= 0 ? 0.9 : -0.9;
  }

  const centerAz = rb.startAzimuth + deltaAz * 0.5;
  const halfSpanAz = Math.abs(deltaAz) * 0.5;
  // Bis deutlich unter den Horizont (-0.14 rad) zulassen; nahe am Horizont sauber bis hinter den Horizont ziehen
  let baseEl = THREE.MathUtils.clamp(rb.baseElevation, -0.14, 0.65);
  if (baseEl < 0.08) {
    baseEl = Math.min(baseEl, -0.09);
  }

  // Harmonischer, breiter Rundbogen (echte Halbkreis-Parametrisierung statt spitzer Sinus-Kuppe)
  const desiredHeight = Math.max(0.28, rb.peakElevation - baseEl);
  const maxRoundHeight = Math.max(0.36, halfSpanAz * 0.8);
  const archHeight = Math.min(desiredHeight, maxRoundHeight, 1.35 - baseEl);

  const centerPts: THREE.Vector3[] = [];
  const dirSign = deltaAz >= 0 ? 1 : -1;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const theta = t * Math.PI;
    // Echter Kreisbogen: horizontal per -cos(theta), vertikal per sin(theta) -> oben angenehm breit & rund!
    const el = baseEl + Math.sin(theta) * archHeight;
    // Leichter Ausgleich der Kugel-Verkürzung bei größerer Höhe, damit der Scheitel nicht spitz wirkt
    const sphereComp = 1 / Math.max(0.65, Math.cos(el * 0.75));
    const az = centerAz - Math.cos(theta) * halfSpanAz * dirSign * Math.min(1.22, sphereComp);
    centerPts.push(sphericalToVec(az, el, RAINBOW_SPHERE_RADIUS));
  }
  return centerPts;
}

export function sphericalToVec(azimuth: number, elevation: number, radius: number): THREE.Vector3 {
  const cosEl = Math.cos(elevation);
  return new THREE.Vector3(
    Math.sin(azimuth) * cosEl * radius,
    Math.sin(elevation) * radius,
    -Math.cos(azimuth) * cosEl * radius
  );
}
