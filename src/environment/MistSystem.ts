import * as THREE from 'three';
import type { MistStrokeData } from '../core/AppState';
import type { WindSystem } from '../core/WindSystem';
import { createRng, randRange } from '../utils/rng';

export const MIST_SPHERE_RADIUS = 52;

interface MistWispEntry {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  baseY: number;
  baseOpacity: number;
  bobPhase: number;
  bobSpeed: number;
}

interface MistRibbonCluster {
  id: string;
  pivot: THREE.Group;
  driftSpeed: number;
  swayPhase: number;
  swayAmplitude: number;
  wisps: MistWispEntry[];
}

/**
 * Erzeugt weiche, transparente, wie feine Wolkenbänder vorbeiziehende Nebelschwaden
 * aus rein prozeduralen Offscreen-Canvas-Wisp-Texturen.
 */
export class MistSystem {
  public readonly group = new THREE.Group();
  private clusters: MistRibbonCluster[] = [];
  private readonly wispTexture: THREE.CanvasTexture | null;

  constructor(scene: THREE.Scene) {
    this.group.name = 'MistSystem';
    this.wispTexture = this.createMistWispTexture();
    scene.add(this.group);
  }

  public syncMist(
    strokes: MistStrokeData[],
    palette: { tint: THREE.Color; shadow: THREE.Color }
  ): void {
    this.clear();
    for (const stroke of strokes) {
      if (stroke.points.length === 0) continue;
      this.buildMistFromStroke(stroke, palette);
    }
  }

  public updatePalette(palette: { tint: THREE.Color; shadow: THREE.Color }): void {
    const mistColor = palette.shadow.clone().lerp(palette.tint, 0.72).lerp(new THREE.Color(0xdff2ff), 0.28);
    for (const cluster of this.clusters) {
      for (const w of cluster.wisps) {
        w.mat.color.copy(mistColor);
      }
    }
  }

  public update(dt: number, elapsed: number, wind: WindSystem): void {
    const speedScale = 0.22 + wind.strength * 0.32;
    const ampScale = 0.65 + wind.strength * 0.55;
    for (const cluster of this.clusters) {
      cluster.swayPhase += dt * speedScale * cluster.driftSpeed;
      // Begrenztes, ruhiges Hin- und Herschweben im kleinen Radius
      cluster.pivot.rotation.y = Math.sin(cluster.swayPhase) * cluster.swayAmplitude * ampScale;
      for (const w of cluster.wisps) {
        w.sprite.position.y = w.baseY + Math.sin(elapsed * w.bobSpeed + w.bobPhase) * 0.45;
        w.mat.opacity = w.baseOpacity * (0.82 + 0.18 * Math.sin(elapsed * 0.6 + w.bobPhase));
      }
    }
  }

  /** Aktuelle Verschiebung durch das sanfte Schweben (für den Radiergummi) */
  public getDrift(id: string): THREE.Matrix4 | null {
    return this.clusters.find((c) => c.id === id)?.pivot.matrixWorld ?? null;
  }

  public clear(): void {
    for (const c of this.clusters) {
      for (const w of c.wisps) w.mat.dispose();
      this.group.remove(c.pivot);
    }
    this.clusters = [];
  }

  private buildMistFromStroke(
    stroke: MistStrokeData,
    palette: { tint: THREE.Color; shadow: THREE.Color }
  ): void {
    const rng = createRng(stroke.seed);
    const pivot = new THREE.Group();
    const wisps: MistWispEntry[] = [];

    const mistColor = palette.shadow.clone().lerp(palette.tint, 0.72).lerp(new THREE.Color(0xdff2ff), 0.28);
    const sampled = this.resample(stroke.points, 12);

    for (let i = 0; i < sampled.length; i++) {
      const pt = sampled[i];
      const t = sampled.length > 1 ? i / (sampled.length - 1) : 0.5;
      const taper = 0.58 + Math.sin(t * Math.PI) * 0.52;

      const r = MIST_SPHERE_RADIUS + randRange(rng, -5, 5);
      const basePos = this.sphericalToVec(pt.azimuth, pt.elevation, r);

      // Pro Stützpunkt 2-3 sanft überlagerte, langgezogene Schwaden-Schichten
      const layers = 2 + Math.floor(rng() * 2);
      for (let l = 0; l < layers; l++) {
        const baseOpacity = randRange(rng, 0.14, 0.26) * taper;
        const mat = new THREE.SpriteMaterial({
          map: this.wispTexture ?? undefined,
          color: mistColor.clone(),
          transparent: true,
          opacity: baseOpacity,
          depthWrite: false,
          fog: false
        });
        const sprite = new THREE.Sprite(mat);
        sprite.position.copy(basePos);
        sprite.position.x += randRange(rng, -3.2, 3.2);
        sprite.position.y += randRange(rng, -1.2, 1.4);
        sprite.position.z += randRange(rng, -3.2, 3.2);

        // Langgestreckte, sanfte Nebelschwaden (deutlich breiter als hoch)
        const w = randRange(rng, 14, 26) * taper;
        const h = randRange(rng, 4.2, 8.0) * taper;
        sprite.scale.set(w, h, 1);
        pivot.add(sprite);

        wisps.push({
          sprite,
          mat,
          baseY: sprite.position.y,
          baseOpacity,
          bobPhase: rng() * Math.PI * 2,
          bobSpeed: randRange(rng, 0.35, 0.75)
        });
      }
    }

    this.group.add(pivot);
    this.clusters.push({
      id: stroke.id,
      pivot,
      driftSpeed: randRange(rng, 0.75, 1.3),
      swayPhase: rng() * Math.PI * 2,
      swayAmplitude: randRange(rng, 0.032, 0.055),
      wisps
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

  /**
   * Erzeugt rein per Code eine samtige, wolkig ausfransende Nebelschwaden-Textur.
   */
  private createMistWispTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const w = 256;
    const h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.clearRect(0, 0, w, h);

    // Mehrere weich überlappende horizontale Nebel-Ovale ergeben eine organische Schwade
    const blobs = [
      [0.24, 0.54, 0.22, 0.34, 0.42],
      [0.42, 0.46, 0.28, 0.42, 0.62],
      [0.58, 0.52, 0.28, 0.4, 0.58],
      [0.76, 0.56, 0.21, 0.32, 0.38],
      [0.5, 0.62, 0.36, 0.26, 0.36]
    ];

    for (const [cx, cy, rx, ry, alpha] of blobs) {
      ctx.save();
      ctx.translate(cx * w, cy * h);
      ctx.scale(1, ry / rx);
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx * w);
      grad.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
      grad.addColorStop(0.55, `rgba(255, 255, 255, ${alpha * 0.42})`);
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, rx * w, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
}
