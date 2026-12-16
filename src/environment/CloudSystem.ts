import * as THREE from 'three';
import type { CloudStrokeData } from '../core/AppState';
import type { WindSystem } from '../core/WindSystem';
import { createRng, randRange } from '../utils/rng';
import { averageAzimuth } from './skyMath';
import { SKY_RADIUS } from './SkySystem';

export const CLOUD_SPHERE_RADIUS = SKY_RADIUS * 0.72;
export const CELESTIAL_SPHERE_RADIUS = SKY_RADIUS * 0.84;

interface CloudClusterEntry {
  id: string;
  pivot: THREE.Group;
  baseAzimuth: number;
  baseElevation: number;
  driftSpeed: number;
  swayPhase: number;
  swayAmplitude: number;
  materials: THREE.MeshStandardMaterial[];
}

/**
 * Verwandelt im 2D-Edit-Mode gemalte Wolkenstriche in weiche, stilisierte 3D-Wolkenfelder
 * auf der Himmelskuppel, die vom Sonnen-/Mondlicht gefärbt werden und sanft im Wind treiben.
 */
export class CloudSystem {
  public readonly group = new THREE.Group();
  private clusters: CloudClusterEntry[] = [];
  private puffGeometry = new THREE.IcosahedronGeometry(1, 2);

  constructor(scene: THREE.Scene) {
    this.group.name = 'CloudSystem';
    scene.add(this.group);
  }

  public syncClouds(
    strokes: CloudStrokeData[],
    palette: { tint: THREE.Color; shadow: THREE.Color; celestialDir: THREE.Vector3 }
  ): void {
    this.clear();

    for (const stroke of strokes) {
      if (stroke.points.length === 0) continue;
      this.buildCloudFromStroke(stroke, palette);
    }
  }

  public updatePalette(palette: {
    tint: THREE.Color;
    shadow: THREE.Color;
    celestialDir: THREE.Vector3;
  }): void {
    for (const entry of this.clusters) {
      const dir = this.sphericalToVec(entry.baseAzimuth, entry.baseElevation, 1);
      const sunDot = THREE.MathUtils.clamp(dir.dot(palette.celestialDir) * 0.5 + 0.5, 0, 1);
      const mixedColor = palette.shadow.clone().lerp(palette.tint, 0.45 + sunDot * 0.55);
      const emissive = palette.tint.clone().multiplyScalar(0.18 + sunDot * 0.16);
      for (const mat of entry.materials) {
        mat.color.copy(mixedColor);
        mat.emissive.copy(emissive);
      }
    }
  }

  public update(dt: number, wind: WindSystem): void {
    const speedScale = 0.16 + wind.strength * 0.24;
    const ampScale = 0.65 + wind.strength * 0.5;
    for (const entry of this.clusters) {
      entry.swayPhase += dt * speedScale * entry.driftSpeed;
      // Sanftes, begrenztes Schweben im kleinen Radius um die gezeichnete Position
      entry.pivot.rotation.y = Math.sin(entry.swayPhase) * entry.swayAmplitude * ampScale;
      entry.pivot.position.y = Math.cos(entry.swayPhase * 0.72) * 0.65 * ampScale;
    }
  }

  /** Aktuelle Verschiebung durch das sanfte Schweben (für den Radiergummi) */
  public getDrift(id: string): THREE.Matrix4 | null {
    return this.clusters.find((c) => c.id === id)?.pivot.matrixWorld ?? null;
  }

  public clear(): void {
    for (const entry of this.clusters) {
      for (const mat of entry.materials) mat.dispose();
      this.group.remove(entry.pivot);
    }
    this.clusters = [];
  }

  private buildCloudFromStroke(
    stroke: CloudStrokeData,
    palette: { tint: THREE.Color; shadow: THREE.Color; celestialDir: THREE.Vector3 }
  ): void {
    const rng = createRng(stroke.seed);
    const pivot = new THREE.Group();
    const materials: THREE.MeshStandardMaterial[] = [];

    // Mittlere Position für Lichtberechnung
    const avgAz = averageAzimuth(stroke.points);
    let avgEl = 0;
    for (const p of stroke.points) avgEl += p.elevation;
    avgEl /= stroke.points.length;

    const cloudDist = CLOUD_SPHERE_RADIUS;
    const mat = new THREE.MeshStandardMaterial({
      color: palette.tint.clone(),
      emissive: palette.tint.clone().multiplyScalar(0.22),
      roughness: 0.96,
      metalness: 0.0,
      transparent: true,
      opacity: 0.84,
      fog: false
    });
    materials.push(mat);

    // Strich ausdünnen, sodass gleichmäßige weiche Wolkenbänder entstehen
    const sampled = this.resampleStroke(stroke.points, 14);
    for (let i = 0; i < sampled.length; i++) {
      const pt = sampled[i];
      const t = sampled.length > 1 ? i / (sampled.length - 1) : 0.5;
      // Enden des Wolkenfelds laufen sanft spitzer/kleiner aus
      const taper = 0.55 + Math.sin(t * Math.PI) * 0.65;
      const basePos = this.sphericalToVec(pt.azimuth, pt.elevation, cloudDist + randRange(rng, -4, 4));

      const puffCount = 2 + Math.floor(rng() * 3);
      for (let j = 0; j < puffCount; j++) {
        const mesh = new THREE.Mesh(this.puffGeometry, mat);
        const rx = randRange(rng, 4.2, 8.8) * taper;
        const ry = randRange(rng, 2.0, 4.2) * taper;
        const rz = randRange(rng, 3.6, 7.2) * taper;
        mesh.scale.set(rx, ry, rz);

        // Tangential zur Himmelskugel leicht streuen
        mesh.position.copy(basePos);
        mesh.position.x += randRange(rng, -4.5, 4.5);
        mesh.position.y += randRange(rng, -1.6, 1.9);
        mesh.position.z += randRange(rng, -4.5, 4.5);
        mesh.rotation.set(randRange(rng, 0, 1), randRange(rng, 0, Math.PI), randRange(rng, 0, 0.5));
        pivot.add(mesh);
      }
    }

    this.group.add(pivot);
    const entry: CloudClusterEntry = {
      id: stroke.id,
      pivot,
      baseAzimuth: avgAz,
      baseElevation: avgEl,
      driftSpeed: randRange(rng, 0.75, 1.25),
      swayPhase: rng() * Math.PI * 2,
      swayAmplitude: randRange(rng, 0.022, 0.038),
      materials
    };
    this.clusters.push(entry);
    this.updatePalette(palette);
  }

  private resampleStroke(
    points: Array<{ azimuth: number; elevation: number }>,
    maxCount: number
  ): Array<{ azimuth: number; elevation: number }> {
    if (points.length <= maxCount) return points;
    const out: Array<{ azimuth: number; elevation: number }> = [];
    for (let i = 0; i < maxCount; i++) {
      const idx = Math.round((i / (maxCount - 1)) * (points.length - 1));
      out.push(points[idx]);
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

export function createDefaultClouds(): CloudStrokeData[] {
  return [
    {
      id: 'cloud-default-1',
      seed: 101,
      points: [
        { azimuth: -0.95, elevation: 0.34 },
        { azimuth: -0.78, elevation: 0.37 },
        { azimuth: -0.62, elevation: 0.35 },
        { azimuth: -0.48, elevation: 0.32 }
      ]
    },
    {
      id: 'cloud-default-2',
      seed: 202,
      points: [
        { azimuth: 0.42, elevation: 0.42 },
        { azimuth: 0.58, elevation: 0.45 },
        { azimuth: 0.76, elevation: 0.43 },
        { azimuth: 0.92, elevation: 0.39 }
      ]
    }
  ];
}
