import * as THREE from 'three';
import type { SkyStateData } from '../core/AppState';
import { AURORA_CURTAIN_HEIGHT, AURORA_SPHERE_RADIUS } from '../environment/AuroraSystem';
import { CLOUD_SPHERE_RADIUS } from '../environment/CloudSystem';
import { MIST_SPHERE_RADIUS } from '../environment/MistSystem';
import { computeRainbowArc, RAINBOW_BAND_WIDTH, sphericalToVec } from '../environment/RainbowSystem';
import type { ScreenPoint } from './ProjectionMapper';

export type SkyElementKind = 'clouds' | 'stormClouds' | 'mist' | 'rainbows' | 'auroras';

export const SKY_ELEMENT_LABELS: Record<SkyElementKind, string> = {
  clouds: 'Wolke',
  stormClouds: 'Gewitterwolke',
  mist: 'Nebelschwade',
  rainbows: 'Regenbogen',
  auroras: 'Nordlicht'
};

/** Mittellinie eines Himmels-Elements im 3D-Raum, samt sichtbarer Breite quer dazu */
export interface SkyElementPath {
  kind: SkyElementKind;
  /** Das Element selbst (Referenz in `sky[kind]`), damit genau dieses entfernt werden kann */
  element: object;
  points: THREE.Vector3[];
  halfWidth: number;
}

interface ProjectedPoint extends ScreenPoint {
  halfWidth: number;
}

/** Auch sehr schmale oder weit entfernte Elemente sollen sich mit dem Finger treffen lassen. */
const MIN_TOUCH_RADIUS = 22;

/**
 * @param getDrift Aktuelle Verschiebung schwebender Elemente, damit der Radiergummi dort trifft,
 * wo die Wolke gerade zu sehen ist.
 */
export function getSkyElementPaths(
  sky: SkyStateData,
  getDrift: (kind: SkyElementKind, id: string) => THREE.Matrix4 | null = () => null
): SkyElementPath[] {
  const paths: SkyElementPath[] = [];
  const addStrokes = (
    kind: 'clouds' | 'stormClouds' | 'mist' | 'auroras',
    radius: number,
    halfWidth: number,
    lift = 0
  ): void => {
    for (const element of sky[kind]) {
      const points = element.points.map((p) => sphericalToVec(p.azimuth, p.elevation + lift, radius));
      const drift = getDrift(kind, element.id);
      if (drift) for (const p of points) p.applyMatrix4(drift);
      paths.push({ kind, element, points, halfWidth });
    }
  };

  addStrokes('clouds', CLOUD_SPHERE_RADIUS, 5.5);
  addStrokes('stormClouds', CLOUD_SPHERE_RADIUS * 0.95, 6.5);
  addStrokes('mist', MIST_SPHERE_RADIUS, 4.5);
  // Nordlichter hängen über dem gemalten Strich: die Mittellinie liegt auf halber Vorhanghöhe
  const halfCurtain = AURORA_CURTAIN_HEIGHT * 0.5;
  addStrokes('auroras', AURORA_SPHERE_RADIUS, halfCurtain, Math.atan(halfCurtain / AURORA_SPHERE_RADIUS));
  for (const element of sky.rainbows) {
    paths.push({
      kind: 'rainbows',
      element,
      points: computeRainbowArc(element, 24),
      halfWidth: RAINBOW_BAND_WIDTH * 0.5
    });
  }
  return paths;
}

const viewPos = new THREE.Vector3();

/** Zerlegt die Mittellinie in ihre Abschnitte vor der Kamera (Teile hinter ihr wären gespiegelt). */
export function projectSkyPath(
  path: SkyElementPath,
  camera: THREE.Camera,
  width: number,
  height: number
): ProjectedPoint[][] {
  const runs: ProjectedPoint[][] = [];
  let run: ProjectedPoint[] = [];
  for (const point of path.points) {
    viewPos.copy(point).applyMatrix4(camera.matrixWorldInverse);
    const depth = -viewPos.z;
    if (depth < 1) {
      if (run.length > 0) runs.push(run);
      run = [];
      continue;
    }
    const unitsToPx = (camera.projectionMatrix.elements[5] * height * 0.5) / depth;
    viewPos.applyMatrix4(camera.projectionMatrix);
    run.push({
      x: (viewPos.x * 0.5 + 0.5) * width,
      y: (-viewPos.y * 0.5 + 0.5) * height,
      halfWidth: path.halfWidth * unitsToPx
    });
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

/** 0 = genau auf der Mittellinie, 1 = am Rand des Elements, darüber = daneben */
function relativeDistance(pt: ScreenPoint, runs: ProjectedPoint[][]): number {
  let best = Infinity;
  for (const run of runs) {
    for (let i = 0; i < run.length; i++) {
      const a = run[i];
      const b = run[Math.min(i + 1, run.length - 1)];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lenSq = dx * dx + dy * dy;
      const t = lenSq > 0 ? THREE.MathUtils.clamp(((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq, 0, 1) : 0;
      const dist = Math.hypot(pt.x - a.x - dx * t, pt.y - a.y - dy * t);
      best = Math.min(best, dist / Math.max(MIN_TOUCH_RADIUS, a.halfWidth));
    }
  }
  return best;
}

/**
 * Liefert die Elemente unter dem Radiergummi: an jeder Stelle des Strichs nur das nächstliegende.
 * So entfernt ein Tipp genau eines, auch wenn sich Wolken, Nebel und Regenbogen überlagern.
 */
export function pickSkyElements(
  stroke: ScreenPoint[],
  paths: SkyElementPath[],
  camera: THREE.Camera,
  width: number,
  height: number
): Set<SkyElementPath> {
  const projected = paths.map((path) => ({
    path,
    runs: projectSkyPath(path, camera, width, height)
  }));
  const hits = new Set<SkyElementPath>();
  for (const pt of stroke) {
    let nearest: SkyElementPath | null = null;
    let nearestDistance = 1;
    for (const { path, runs } of projected) {
      const distance = relativeDistance(pt, runs);
      if (distance <= nearestDistance) {
        nearest = path;
        nearestDistance = distance;
      }
    }
    if (nearest) hits.add(nearest);
  }
  return hits;
}
