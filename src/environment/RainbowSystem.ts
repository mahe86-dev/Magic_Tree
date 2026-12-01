import * as THREE from 'three';
import type { RainbowData } from '../core/AppState';

export const RAINBOW_SPHERE_RADIUS = 80;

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
      e.mat.uniforms.uOpacity.value = isNight ? 0.54 : 0.74;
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
    // Kürzeste Winkeldifferenz zwischen Start- und End-Azimuth berechnen
    let deltaAz = rb.endAzimuth - rb.startAzimuth;
    while (deltaAz > Math.PI) deltaAz -= Math.PI * 2;
    while (deltaAz < -Math.PI) deltaAz += Math.PI * 2;
    if (Math.abs(deltaAz) < 0.25) {
      deltaAz = deltaAz >= 0 ? 0.9 : -0.9;
    }

    const centerAz = rb.startAzimuth + deltaAz * 0.5;
    const halfSpanAz = Math.abs(deltaAz) * 0.5;
    const baseEl = THREE.MathUtils.clamp(rb.baseElevation, 0.02, 0.65);

    // Harmonischer, breiter Rundbogen (echte Halbkreis-Parametrisierung statt spitzer Sinus-Kuppe)
    const desiredHeight = Math.max(0.24, rb.peakElevation - baseEl);
    const maxRoundHeight = Math.max(0.32, halfSpanAz * 0.78);
    const archHeight = Math.min(desiredHeight, maxRoundHeight, 1.32 - baseEl);

    const segments = 72;
    const bandWidth = 7.4; // Breite des Spektralbands im 3D-Raum
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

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
      centerPts.push(this.sphericalToVec(az, el, RAINBOW_SPHERE_RADIUS));
    }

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

      pInner.copy(curr).addScaledVector(bandDir, -bandWidth * 0.5);
      pOuter.copy(curr).addScaledVector(bandDir, bandWidth * 0.5);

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
      blending: THREE.AdditiveBlending,
      fog: false,
      uniforms: {
        uOpacity: { value: this.isNight ? 0.54 : 0.74 },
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

        // Weiches 7-Farben-Regenbogen-Spektrum (v=0 innen Violett -> v=1 außen Rot)
        vec3 spectrum(float v) {
          vec3 violet = vec3(0.56, 0.30, 0.98);
          vec3 blue   = vec3(0.24, 0.56, 1.00);
          vec3 cyan   = vec3(0.22, 0.88, 0.92);
          vec3 green  = vec3(0.32, 0.92, 0.44);
          vec3 yellow = vec3(1.00, 0.92, 0.28);
          vec3 orange = vec3(1.00, 0.58, 0.18);
          vec3 red    = vec3(0.98, 0.26, 0.30);

          if (v < 0.166) return mix(violet, blue, v / 0.166);
          if (v < 0.333) return mix(blue, cyan, (v - 0.166) / 0.167);
          if (v < 0.500) return mix(cyan, green, (v - 0.333) / 0.167);
          if (v < 0.666) return mix(green, yellow, (v - 0.500) / 0.166);
          if (v < 0.833) return mix(yellow, orange, (v - 0.666) / 0.167);
          return mix(orange, red, (v - 0.833) / 0.167);
        }

        void main() {
          // Weiches Ausblenden an Innen-/Außenrand des Bandes
          float bandMask = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.82, vUv.y);
          // Kräftige Farben bis weit hinunter – nur ganz am Fußpunkt sanft ausblenden
          float endMask = smoothstep(0.0, 0.055, vUv.x) * smoothstep(1.0, 0.945, vUv.x);
          // Sanfter märchenhafter Schimmer
          float shimmer = 0.93 + 0.07 * sin(uTime * 0.9 + vUv.x * 8.0);

          vec3 col = spectrum(clamp(vUv.y, 0.0, 1.0));
          float alpha = bandMask * endMask * uOpacity * shimmer;
          gl_FragColor = vec4(col * alpha, alpha);
        }
      `
    });

    const mesh = new THREE.Mesh(geom, mat);
    mesh.renderOrder = -4;
    this.group.add(mesh);
    this.entries.push({ mesh, mat, geom });
  }

  private sphericalToVec(azimuth: number, elevation: number, radius: number): THREE.Vector3 {
    const cosEl = Math.cos(elevation);
    return new THREE.Vector3(
      Math.sin(azimuth) * cosEl * radius,
      Math.sin(elevation) * radius,
      -Math.cos(azimuth) * cosEl * radius
    );
  }
}
