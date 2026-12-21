import * as THREE from 'three';
import type { BranchSegment, TreeSkeleton } from '../tree/types';

/**
 * Beschreibt den Wechsel auf einen neu gewachsenen Baum, damit Pflanzen & Pilze
 * ihre gespeicherten Positionen auf die neue Rinde übertragen können.
 */
export interface TreeChange {
  /** Skelett, auf dem die Objekte bisher saßen (null = unbekannt) */
  previous: TreeSkeleton | null;
  current: TreeSkeleton;
  getGroundHeight?: (x: number, z: number) => number;
}

export interface SegmentMatch {
  seg: BranchSegment;
  t: number;
  closestOnAxis: THREE.Vector3;
  radius: number;
  distToSurface: number;
}

export interface SurfaceSpot {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

/** Getroffene Stelle in der Form, in der sie gespeichert wird */
export function toSurfaceSpot(hit: { position: THREE.Vector3; normal: THREE.Vector3 }): SurfaceSpot {
  const { position: p, normal: n } = hit;
  return { x: p.x, y: p.y, z: p.z, nx: n.x, ny: n.y, nz: n.z };
}

/**
 * Bis zu diesem Abstand zur Rinde gilt ein gemalter Punkt als "am Baum". Das Rindenmesh ist nur
 * 5- bis 8-eckig und liegt deshalb stellenweise etwas innerhalb des runden Astradius.
 */
const BARK_TOLERANCE = 0.14;
/** Punkte knapp über dem Waldboden gehören zum Boden, auch wenn eine Wurzel danebenliegt. */
const GROUND_TOLERANCE = 0.06;

/** Findet das nächstgelegene Ast-/Stammsegment zu einem 3D-Punkt (samt Projektionsfaktor t und Distanz). */
export function findClosestSkeletonSegment(
  point: THREE.Vector3,
  skeleton: TreeSkeleton
): SegmentMatch | null {
  let best: SegmentMatch | null = null;
  const ab = new THREE.Vector3();
  const ap = new THREE.Vector3();
  const proj = new THREE.Vector3();

  for (const seg of skeleton.segments) {
    ab.subVectors(seg.end, seg.start);
    const lenSq = ab.lengthSq();
    if (lenSq < 1e-5) continue;
    ap.subVectors(point, seg.start);
    const t = THREE.MathUtils.clamp(ap.dot(ab) / lenSq, 0, 1);
    proj.copy(seg.start).addScaledVector(ab, t);
    const radius = THREE.MathUtils.lerp(seg.radiusStart, seg.radiusEnd, t);
    const dist = Math.abs(point.distanceTo(proj) - radius);
    if (!best || dist < best.distToSurface) {
      best = {
        seg,
        t,
        closestOnAxis: proj.clone(),
        radius,
        distToSurface: dist
      };
    }
  }
  return best;
}

/**
 * Überträgt einen Punkt auf der alten Rinde auf die nächstgelegene Rindenstelle des neuen Baums.
 * Liefert null, wenn der Punkt gar nicht am Baum saß (Waldboden, Stein).
 *
 * @param onlyOnTree Objekt kann ausschließlich am Baum wachsen -> immer übertragen
 */
export function reattachSurfaceSpot<T extends SurfaceSpot>(
  spot: T,
  change: TreeChange,
  onlyOnTree = false
): T | null {
  const pos = new THREE.Vector3(spot.x, spot.y, spot.z);
  const ground = change.getGroundHeight;

  if (!onlyOnTree && ground && spot.y <= ground(spot.x, spot.z) + GROUND_TOLERANCE) return null;

  const oldMatch = change.previous ? findClosestSkeletonSegment(pos, change.previous) : null;
  const wasOnBark = oldMatch !== null && oldMatch.distToSurface <= BARK_TOLERANCE;
  if (!wasOnBark && !onlyOnTree) return null;

  const match = findClosestSkeletonSegment(pos, change.current);
  if (!match) return null;

  const normal = new THREE.Vector3(spot.nx, spot.ny, spot.nz);
  if (normal.lengthSq() < 1e-8) normal.set(0, 1, 0);
  normal.normalize();

  const radial = pos.clone().sub(match.closestOnAxis);
  if (radial.lengthSq() < 1e-8) radial.copy(normal);
  radial.normalize();

  // Abstand zur Rinde beibehalten (z. B. leicht abstehende Ranken)
  const offset =
    oldMatch && wasOnBark ? pos.distanceTo(oldMatch.closestOnAxis) - oldMatch.radius : 0;
  const next = match.closestOnAxis.clone().addScaledVector(radial, match.radius + offset);

  // Normale so mitdrehen, wie sich die Rinde unter dem Objekt gedreht hat
  if (oldMatch && wasOnBark) {
    const oldRadial = pos.clone().sub(oldMatch.closestOnAxis);
    if (oldRadial.lengthSq() > 1e-8) {
      normal
        .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(oldRadial.normalize(), radial))
        .normalize();
    }
  } else {
    normal.copy(radial);
  }

  // Wurzeln verlaufen teils unter der Erde -> dort wächst das Objekt auf dem Boden weiter
  if (ground) {
    const groundY = ground(next.x, next.z);
    if (next.y < groundY) {
      next.y = groundY;
      normal.set(0, 1, 0);
    }
  }

  return { ...spot, x: next.x, y: next.y, z: next.z, nx: normal.x, ny: normal.y, nz: normal.z };
}

/**
 * Überträgt eine ganze Liste gemalter Punkte. Liefert null, wenn sich nichts (sichtbar) bewegt hat,
 * damit das Objekt nicht unnötig neu aufgebaut wird.
 */
export function reattachSurfaceSpots<T extends SurfaceSpot>(
  spots: T[],
  change: TreeChange,
  onlyOnTree = false
): T[] | null {
  let moved = false;
  const next = spots.map((spot) => {
    const mapped = reattachSurfaceSpot(spot, change, onlyOnTree);
    if (!mapped) return spot;
    if (Math.hypot(mapped.x - spot.x, mapped.y - spot.y, mapped.z - spot.z) < 1e-4) return spot;
    moved = true;
    return mapped;
  });
  return moved ? next : null;
}

/**
 * Nächstgelegener Punkt auf der Mittellinie eines tragfähigen Astes (Aufhängepunkt für Lianen).
 * `keepAwayFrom` hält die beiden Enden einer Girlande auseinander.
 */
export function findNearestBranchPoint(
  point: THREE.Vector3,
  skeleton: TreeSkeleton,
  keepAwayFrom?: { point: THREE.Vector3; minDist: number }
): THREE.Vector3 | null {
  const branches = skeleton.segments.filter((s) => !s.isTrunk && s.end.y > 1.3);
  const candidates = branches.length > 0 ? branches : skeleton.segments;
  const line = new THREE.Line3();
  const proj = new THREE.Vector3();
  let best: THREE.Vector3 | null = null;
  let bestDist = Infinity;

  for (const seg of candidates) {
    line.set(seg.start, seg.end);
    line.closestPointToPoint(point, true, proj);
    if (keepAwayFrom && proj.distanceTo(keepAwayFrom.point) < keepAwayFrom.minDist) continue;
    const d = proj.distanceToSquared(point);
    if (d < bestDist) {
      bestDist = d;
      best = proj.clone();
    }
  }
  return best;
}
