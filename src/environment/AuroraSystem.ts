import * as THREE from 'three';
import type { AuroraPaletteId, AuroraStrokeData } from '../core/AppState';

export const AURORA_SPHERE_RADIUS = 88;
/** So hoch hängt der Lichtvorhang über dem gemalten Strich */
export const AURORA_CURTAIN_HEIGHT = 25;

export interface AuroraPaletteDef {
  id: AuroraPaletteId;
  label: string;
  icon: string;
  previewCss: string;
  bottom: THREE.Color;
  mid: THREE.Color;
  top: THREE.Color;
}

export const AURORA_PALETTES: Record<AuroraPaletteId, AuroraPaletteDef> = {
  emerald: {
    id: 'emerald',
    label: 'Smaragd',
    icon: '💚',
    previewCss: 'rgba(64, 245, 168, 0.72)',
    bottom: new THREE.Color(0x36ff9f),
    mid: new THREE.Color(0x1cd4d8),
    top: new THREE.Color(0x7a4cff)
  },
  violet: {
    id: 'violet',
    label: 'Violett',
    icon: '💜',
    previewCss: 'rgba(182, 102, 255, 0.72)',
    bottom: new THREE.Color(0xd94cff),
    mid: new THREE.Color(0x7f4dff),
    top: new THREE.Color(0x388bff)
  },
  ice: {
    id: 'ice',
    label: 'Eisblau',
    icon: '🩵',
    previewCss: 'rgba(102, 224, 255, 0.72)',
    bottom: new THREE.Color(0x64f0ff),
    mid: new THREE.Color(0x3a9cff),
    top: new THREE.Color(0xc2e6ff)
  },
  rose: {
    id: 'rose',
    label: 'Polar-Rosa',
    icon: '🩷',
    previewCss: 'rgba(255, 118, 186, 0.72)',
    bottom: new THREE.Color(0xff5ea8),
    mid: new THREE.Color(0xffaa54),
    top: new THREE.Color(0x9b5cff)
  }
};

export const AURORA_PALETTE_LIST: AuroraPaletteDef[] = [
  AURORA_PALETTES.emerald,
  AURORA_PALETTES.violet,
  AURORA_PALETTES.ice,
  AURORA_PALETTES.rose
];

interface AuroraEntry {
  mesh: THREE.Mesh;
  geom: THREE.BufferGeometry;
  mat: THREE.ShaderMaterial;
  seedOffset: number;
}

/**
 * Erzeugt lebendige, wie seidene Lichtvorhänge über den Himmel tanzende 3D-Nordlichter
 * per prozeduralem GLSL-Shader mit 4 wählbaren Farbpaletten.
 */
export class AuroraSystem {
  public readonly group = new THREE.Group();
  private entries: AuroraEntry[] = [];
  private isNight = true;

  constructor(scene: THREE.Scene) {
    this.group.name = 'AuroraSystem';
    scene.add(this.group);
  }

  public syncAuroras(auroras: AuroraStrokeData[], isNight: boolean): void {
    this.isNight = isNight;
    this.clear();
    for (const stroke of auroras) {
      if (stroke.points.length < 2) continue;
      this.addAuroraRibbon(stroke);
    }
  }

  public setNightMode(isNight: boolean): void {
    this.isNight = isNight;
    for (const e of this.entries) {
      e.mat.uniforms.uIntensity.value = isNight ? 0.88 : 0.42;
    }
  }

  public update(elapsed: number): void {
    for (const e of this.entries) {
      e.mat.uniforms.uTime.value = elapsed + e.seedOffset;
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

  private addAuroraRibbon(stroke: AuroraStrokeData): void {
    const palette = AURORA_PALETTES[stroke.palette] ?? AURORA_PALETTES.emerald;

    const rawPts = this.resample(stroke.points, 18).map((p) =>
      this.sphericalToVec(p.azimuth, p.elevation, AURORA_SPHERE_RADIUS)
    );
    if (rawPts.length < 2) return;

    const curve = new THREE.CatmullRomCurve3(rawPts);
    const segments = 64;

    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const up = new THREE.Vector3(0, 1, 0);
    const radial = new THREE.Vector3();
    const skyUp = new THREE.Vector3();
    const pBottom = new THREE.Vector3();
    const pTop = new THREE.Vector3();

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const basePt = curve.getPoint(t);

      // Vertikale Richtung tangential zur Himmelskugel nach oben
      radial.copy(basePt).normalize();
      skyUp.copy(up).addScaledVector(radial, -up.dot(radial));
      if (skyUp.lengthSq() < 0.01) {
        skyUp.set(0, 1, 0);
      } else {
        skyUp.normalize();
      }

      // Sanfte Vorhang-Welle für räumliche Tiefe
      const waveOffset = Math.sin(t * Math.PI * 3.5 + stroke.seed * 0.01) * 3.2;
      pBottom.copy(basePt).addScaledVector(radial, waveOffset);
      pTop.copy(pBottom).addScaledVector(skyUp, AURORA_CURTAIN_HEIGHT);

      positions.push(pBottom.x, pBottom.y, pBottom.z);
      uvs.push(t, 0);

      positions.push(pTop.x, pTop.y, pTop.z);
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
        uTime: { value: 0 },
        uIntensity: { value: this.isNight ? 0.88 : 0.42 },
        uColorBottom: { value: palette.bottom.clone() },
        uColorMid: { value: palette.mid.clone() },
        uColorTop: { value: palette.top.clone() }
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 displaced = position;
          // Sanftes Wehen des oberen Lichtvorhangs
          float sway = sin(uv.x * 9.0 + uTime * 0.65) * 1.4 + cos(uv.x * 16.0 - uTime * 0.45) * 0.7;
          displaced.x += sway * (0.25 + uv.y * 0.85);
          displaced.z += cos(uv.x * 7.5 + uTime * 0.5) * 1.1 * uv.y;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uIntensity;
        uniform vec3 uColorBottom;
        uniform vec3 uColorMid;
        uniform vec3 uColorTop;
        varying vec2 vUv;

        void main() {
          float u = vUv.x;
          float v = vUv.y;

          // Fließende vertikale Nordlicht-Falten & Strahlen
          float rays1 = 0.5 + 0.5 * sin(u * 32.0 + uTime * 0.85 + sin(u * 9.0 - uTime * 0.4) * 2.2);
          float rays2 = 0.5 + 0.5 * sin(u * 58.0 - uTime * 1.15 + v * 1.4);
          float rays3 = 0.5 + 0.5 * sin(u * 14.0 + uTime * 0.42);
          float curtain = pow(rays1 * 0.55 + rays2 * 0.3 + rays3 * 0.15, 1.45);

          // Typisches Aurora-Höhenprofil: unten intensiver leuchtender Saum, nach oben samtig auslaufend
          float bottomEdge = smoothstep(0.0, 0.14, v);
          float topFade = pow(clamp(1.0 - v, 0.0, 1.0), 1.65);
          float verticalMask = bottomEdge * topFade;

          // Weiches Ausblenden an beiden Strich-Enden
          float endMask = smoothstep(0.0, 0.14, u) * smoothstep(1.0, 0.86, u);

          // Dreistufiger Farbverlauf der gewählten Palette
          vec3 col = mix(uColorBottom, uColorMid, smoothstep(0.08, 0.48, v));
          col = mix(col, uColorTop, smoothstep(0.42, 0.92, v));

          // Zusätzlicher heller Saum unten
          float lowerRim = exp(-pow((v - 0.14) * 7.5, 2.0)) * 0.45;
          float alpha = (curtain * verticalMask + lowerRim * rays1 * endMask) * endMask * uIntensity;
          alpha = clamp(alpha, 0.0, 0.92);

          gl_FragColor = vec4(col * alpha * 1.15, alpha);
        }
      `
    });

    const mesh = new THREE.Mesh(geom, mat);
    mesh.renderOrder = -5;
    this.group.add(mesh);
    this.entries.push({
      mesh,
      geom,
      mat,
      seedOffset: (stroke.seed % 1000) * 0.13
    });
  }

  private resample(
    pts: Array<{ azimuth: number; elevation: number }>,
    maxCount: number
  ): Array<{ azimuth: number; elevation: number }> {
    if (pts.length <= maxCount) return pts;
    const out: Array<{ azimuth: number; elevation: number }> = [];
    for (let i = 0; i < maxCount; i++) {
      const idx = Math.round((i / (maxCount - 1)) * (pts.length - 1));
      out.push(pts[idx]);
    }
    return out;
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
