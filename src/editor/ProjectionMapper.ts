import * as THREE from 'three';
import type { Point2D, PerchPoint, TreeSkeleton } from '../tree/types';

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface BranchAnchorHit {
  position: THREE.Vector3;
  segmentId: number;
  dropLength: number;
}

export interface SurfaceHit {
  position: THREE.Vector3;
  normal: THREE.Vector3;
}

export interface VolumeZoneHit {
  center: THREE.Vector3;
  radiusX: number;
  radiusY: number;
  radiusZ: number;
}

export interface SkySphericalCoord {
  azimuth: number;
  elevation: number;
}

const raycaster = new THREE.Raycaster();
const ndcVec = new THREE.Vector2();
const tmpVec = new THREE.Vector3();
const tmpVec2 = new THREE.Vector3();

export function screenToNdc(pt: ScreenPoint, width: number, height: number): THREE.Vector2 {
  return new THREE.Vector2(
    (pt.x / Math.max(1, width)) * 2 - 1,
    -(pt.y / Math.max(1, height)) * 2 + 1
  );
}

export function projectWorldToScreen(
  worldPos: THREE.Vector3,
  camera: THREE.Camera,
  width: number,
  height: number
): { x: number; y: number; z: number } {
  tmpVec.copy(worldPos).project(camera);
  return {
    x: (tmpVec.x * 0.5 + 0.5) * width,
    y: (-tmpVec.y * 0.5 + 0.5) * height,
    z: tmpVec.z
  };
}

/**
 * Projiziert einen 2D-Bildschirmpunkt auf die vertikale Baum-Zeichenebene (z = 0).
 */
export function screenToTree2D(
  pt: ScreenPoint,
  camera: THREE.Camera,
  width: number,
  height: number
): Point2D | null {
  ndcVec.copy(screenToNdc(pt, width, height));
  raycaster.setFromCamera(ndcVec, camera);
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const hit = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(plane, hit)) return null;
  return {
    x: THREE.MathUtils.clamp(hit.x, -6.5, 6.5),
    y: THREE.MathUtils.clamp(hit.y, 0, 10.5)
  };
}

/**
 * Projiziert einen 2D-Punkt auf die vertikale Ebene, die zur aktuellen Edit-Kamera ausgerichtet ist.
 */
export function screenToEditPlane(
  pt: ScreenPoint,
  camera: THREE.Camera,
  width: number,
  height: number,
  editAngleRad: number
): THREE.Vector3 | null {
  ndcVec.copy(screenToNdc(pt, width, height));
  raycaster.setFromCamera(ndcVec, camera);
  const normal = new THREE.Vector3(Math.sin(editAngleRad), 0, Math.cos(editAngleRad)).normalize();
  const plane = new THREE.Plane(normal, 0);
  const hit = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(plane, hit)) return null;
  return hit;
}

/**
 * Ordnet einen 2D-Strich (z. B. für Lianen) den nächstgelegenen 3D-Astsegmenten des Baums zu.
 */
export function mapStrokeToBranchAnchors(
  stroke: ScreenPoint[],
  skeleton: TreeSkeleton,
  camera: THREE.Camera,
  width: number,
  height: number
): BranchAnchorHit[] {
  if (stroke.length === 0 || skeleton.segments.length === 0) return [];

  // Alle Astsegmente (ohne Stamm) in 2D-Screen-Space projizieren
  const candidateSegs = skeleton.segments.filter((s) => !s.isTrunk && s.end.y > 1.4);
  const segsToUse = candidateSegs.length > 0 ? candidateSegs : skeleton.segments;

  const projectedSegs = segsToUse.map((seg) => {
    const a = projectWorldToScreen(seg.start, camera, width, height);
    const b = projectWorldToScreen(seg.end, camera, width, height);
    return { seg, a, b };
  });

  // Vertikale Strich-Ausdehnung nutzen, falls der Nutzer vom Ast nach unten gezogen hat
  let minScreenY = Infinity;
  let maxScreenY = -Infinity;
  for (const p of stroke) {
    if (p.y < minScreenY) minScreenY = p.y;
    if (p.y > maxScreenY) maxScreenY = p.y;
  }
  const verticalPullRatio = (maxScreenY - minScreenY) / Math.max(1, height);
  const suggestedDrop = THREE.MathUtils.clamp(1.2 + verticalPullRatio * 5.2, 1.1, 4.2);

  // Strich ausdünnen auf max. 8 Anker-Abfragen
  const sampleCount = Math.min(8, Math.max(1, Math.ceil(stroke.length / 4)));
  const anchors: BranchAnchorHit[] = [];
  const maxPixelDist = Math.max(38, Math.min(width, height) * 0.085);

  for (let i = 0; i < sampleCount; i++) {
    const idx = sampleCount === 1 ? 0 : Math.round((i / (sampleCount - 1)) * (stroke.length - 1));
    const sp = stroke[idx];

    let bestScore = Infinity;
    let bestHit: BranchAnchorHit | null = null;

    for (const item of projectedSegs) {
      const { dist, t } = pointToSeg2D(sp.x, sp.y, item.a.x, item.a.y, item.b.x, item.b.y);
      if (dist > maxPixelDist) continue;
      // Bevorzuge näher zur Kamera liegende Äste (kleineres NDC z)
      const zDepth = item.a.z * (1 - t) + item.b.z * t;
      const score = dist + zDepth * 14;
      if (score < bestScore) {
        bestScore = score;
        const pos = item.seg.start.clone().lerp(item.seg.end, t);
        const maxLen = Math.max(0.7, pos.y - 0.35);
        bestHit = {
          position: pos,
          segmentId: item.seg.id,
          dropLength: Math.min(maxLen, suggestedDrop)
        };
      }
    }

    if (bestHit) {
      const duplicate = anchors.some((a) => a.position.distanceToSquared(bestHit!.position) < 0.28 * 0.28);
      if (!duplicate) anchors.push(bestHit);
    }
  }

  return anchors;
}

/**
 * Raycastet einen 2D-Pinselstrich exakt gegen Rinde und/oder Waldboden (für Moos, Pilze & Blumen).
 */
export function mapStrokeToSurfaceHits(
  stroke: ScreenPoint[],
  targets: THREE.Object3D[],
  camera: THREE.Camera,
  width: number,
  height: number
): SurfaceHit[] {
  if (stroke.length === 0 || targets.length === 0) return [];

  const sampleCount = Math.min(14, Math.max(1, Math.ceil(stroke.length / 3)));
  const hits: SurfaceHit[] = [];

  for (let i = 0; i < sampleCount; i++) {
    const idx = sampleCount === 1 ? 0 : Math.round((i / (sampleCount - 1)) * (stroke.length - 1));
    ndcVec.copy(screenToNdc(stroke[idx], width, height));
    raycaster.setFromCamera(ndcVec, camera);

    const intersections = raycaster.intersectObjects(targets, true);
    if (intersections.length === 0) continue;

    const first = intersections[0];
    const normal = first.face
      ? first.face.normal.clone().transformDirection(first.object.matrixWorld).normalize()
      : new THREE.Vector3(0, 1, 0);

    const pos = first.point.clone();
    const tooClose = hits.some((h) => h.position.distanceToSquared(pos) < 0.22 * 0.22);
    if (!tooClose) {
      hits.push({ position: pos, normal });
    }
  }

  return hits;
}

/**
 * Findet den nächstgelegenen Sitzpunkt (PerchPoint) am Baum für eine 2D-Markierung (Eule / Spatz).
 */
export function mapTapToPerchPoint(
  pt: ScreenPoint,
  skeleton: TreeSkeleton,
  camera: THREE.Camera,
  width: number,
  height: number,
  preferUnoccupied = true
): PerchPoint | null {
  if (skeleton.perchPoints.length === 0) return null;

  const findBest = (onlyFree: boolean): { perch: PerchPoint; dist: number } | null => {
    let best: PerchPoint | null = null;
    let bestScore = Infinity;
    let bestDist = Infinity;

    for (const perch of skeleton.perchPoints) {
      if (onlyFree && perch.occupiedBy !== null) continue;
      const proj = projectWorldToScreen(perch.position, camera, width, height);
      const dist = Math.hypot(proj.x - pt.x, proj.y - pt.y);
      const score = dist + proj.z * 10;
      if (score < bestScore) {
        bestScore = score;
        best = perch;
        bestDist = dist;
      }
    }
    return best ? { perch: best, dist: bestDist } : null;
  };

  const freeResult = preferUnoccupied ? findBest(true) : null;
  if (freeResult) return freeResult.perch;
  const anyResult = findBest(false);
  return anyResult ? anyResult.perch : null;
}

/**
 * Wandelt eine 2D-gemalte Zone in eine 3D-Raumzone um (z. B. für Glühwürmchen-Schwärme).
 */
export function mapStrokeToVolumeZone(
  stroke: ScreenPoint[],
  camera: THREE.Camera,
  width: number,
  height: number,
  editAngleRad: number
): VolumeZoneHit {
  const worldPts: THREE.Vector3[] = [];
  for (const sp of stroke) {
    const p = screenToEditPlane(sp, camera, width, height, editAngleRad);
    if (p) worldPts.push(p);
  }

  if (worldPts.length === 0) {
    return {
      center: new THREE.Vector3(0, 4.2, 0),
      radiusX: 2.2,
      radiusY: 1.8,
      radiusZ: 2.2
    };
  }

  const box = new THREE.Box3();
  for (const p of worldPts) box.expandByPoint(p);

  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);

  center.y = Math.max(0.9, center.y);
  const rx = Math.max(1.1, size.x * 0.65);
  const ry = Math.max(0.9, size.y * 0.65);
  const rz = Math.max(1.2, (rx + ry) * 0.55);

  return { center, radiusX: rx, radiusY: ry, radiusZ: rz };
}

/**
 * Wandelt einen 2D-Bildschirmpunkt per exaktem Strahl-Kugel-Schnitt in Kugelkoordinaten
 * (Azimuth & Höhe) auf der Ziel-Himmelskugel um.
 * Durch den Schnitt mit der echten Kugel (statt nur Ray-Direction) landen auch sehr hoch
 * gemalte Wolken oder Sonne/Mond pixelgenau dort, wo der Cursor/Finger zeigt.
 */
export function mapScreenToSkySpherical(
  pt: ScreenPoint,
  camera: THREE.Camera,
  width: number,
  height: number,
  sphereRadius = 97.2,
  minElevation = 0.08
): SkySphericalCoord {
  ndcVec.copy(screenToNdc(pt, width, height));
  raycaster.setFromCamera(ndcVec, camera);

  // Analytischer Schnitt Strahl (O + t*D) mit Kugel um (0,0,0) mit Radius R (Kamera liegt innerhalb der Kugel)
  const o = raycaster.ray.origin;
  const d = raycaster.ray.direction;
  const b = o.dot(d);
  const c = o.lengthSq() - sphereRadius * sphereRadius;
  const disc = Math.max(0, b * b - c);
  const t = -b + Math.sqrt(disc);

  tmpVec2.copy(o).addScaledVector(d, t).normalize();

  const elevation = THREE.MathUtils.clamp(
    Math.asin(THREE.MathUtils.clamp(tmpVec2.y, -1, 1)),
    minElevation,
    1.5
  );
  const azimuth = Math.atan2(tmpVec2.x, -tmpVec2.z);
  return { azimuth, elevation };
}

function pointToSeg2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): { dist: number; t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    return { dist: Math.hypot(px - ax, py - ay), t: 0 };
  }
  const t = THREE.MathUtils.clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return { dist: Math.hypot(px - cx, py - cy), t };
}
