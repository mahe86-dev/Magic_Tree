import * as THREE from 'three';
import type { BranchSegment, TreeSkeleton } from '../tree/types';
import { findClosestSkeletonSegment, type SurfaceSpot } from './treeAttachment';

/** Wie eine Tür oder ein Fenster am Stamm sitzen soll */
export interface TrunkMount {
  /** Halbmesser der Öffnung an einem dicken Stamm, in Metern */
  radius: number;
  /** Anteil der Stammdicke, den die Öffnung höchstens einnimmt */
  maxShare: number;
  /** An dünneren Ästen hält nichts mehr */
  minLimbRadius: number;
  /** Türen stehen am Stammfuß zwischen den Wurzeln auf dem Boden, statt knapp darüber zu schweben */
  standsOnGround: boolean;
}

/** Platz am Stamm samt passender Größe */
export interface TrunkPlace {
  point: THREE.Vector3;
  /** Waagerecht vom Stamm weg */
  facing: THREE.Vector3;
  radius: number;
  /** Halbmesser des Stamms an dieser Stelle */
  limbRadius: number;
}

interface Limb {
  axis: THREE.Vector3;
  radius: number;
}

type HeightAt = (x: number, z: number) => number;

/** Auch stark vergrößert soll der Stamm noch hinter der Öffnung hervorschauen */
const LARGEST_SHARE = 0.92;
/** So weit neben dem Finger darf der Stamm liegen, wenn eine Wurzel getroffen wurde */
const REACH_FROM_ROOT = 1.6;
/** Die Rinde ist eckig und liegt deshalb nicht überall genau auf dem gerechneten Halbmesser */
const BARK_TOLERANCE = 0.09;
/** Ragt in einer Astgabel mehr als dieser Anteil der Öffnung davor heraus, wäre sie verdeckt */
const MAX_BULGE = 0.6;
/** Schwebt eine Tür weniger als so viele Meter über dem Boden, rutscht sie ganz hinunter */
const GROUND_PULL = 0.4;
/** Äußerer Rand der Einfassung im Verhältnis zur Öffnung */
export const FRAME_SIZE = 1.2;

/** Wurzeln laufen dicht über dem Boden aus dem Stamm; zusätzlich gezeichnete Stämme führen gleich nach oben */
const isRoot = (seg: BranchSegment): boolean => seg.isTrunk && seg.depth >= 1 && seg.end.y < 0.2;

const along = new THREE.Vector3();
const nearest = new THREE.Vector3();

/** Nächster Punkt auf der Mittellinie; liefert die Dicke an dieser Stelle */
function projectOnSegment(seg: BranchSegment, point: THREE.Vector3, target: THREE.Vector3): number {
  along.subVectors(seg.end, seg.start);
  const t = THREE.MathUtils.clamp(
    target.subVectors(point, seg.start).dot(along) / Math.max(1e-8, along.lengthSq()),
    0,
    1
  );
  target.copy(seg.start).addScaledVector(along, t);
  return THREE.MathUtils.lerp(seg.radiusStart, seg.radiusEnd, t);
}

/** Abstand zur Rinde, im Holz negativ */
function getBarkDistance(point: THREE.Vector3, segments: readonly BranchSegment[]): number {
  let best = Infinity;
  for (const seg of segments) {
    const radius = projectOnSegment(seg, point, nearest);
    best = Math.min(best, point.distanceTo(nearest) - radius);
  }
  return best;
}

function findLimb(point: THREE.Vector3, skeleton: TreeSkeleton, minRadius: number): Limb | null {
  let best: Limb | null = null;
  let bestDist = Infinity;
  for (const seg of skeleton.segments) {
    if (isRoot(seg)) continue;
    const radius = projectOnSegment(seg, point, nearest);
    const dist = Math.abs(point.distanceTo(nearest) - radius);
    if (radius < minRadius || dist >= bestDist) continue;
    bestDist = dist;
    best = { axis: nearest.clone(), radius };
  }
  return best;
}

/** Geht waagerecht von außen auf den Stamm zu und liefert, wie weit vor (+) oder hinter (−) `origin` er beginnt. */
function probeBark(
  origin: THREE.Vector3,
  facing: THREE.Vector3,
  segments: readonly BranchSegment[],
  from: number,
  to: number
): number | null {
  const point = new THREE.Vector3();
  let offset = from;
  for (let i = 0; i < 40 && offset >= to; i++) {
    const dist = getBarkDistance(point.copy(origin).addScaledVector(facing, offset), segments);
    if (dist < 0.004) return offset;
    offset -= dist * 0.92;
  }
  return null;
}

function getOpeningRadius(mount: TrunkMount, limbRadius: number, scale: number): number {
  return Math.min(
    Math.min(mount.radius, limbRadius * mount.maxShare) * scale,
    limbRadius * LARGEST_SHARE
  );
}

/** Dreht die Blickrichtung so weit in die Lücke zwischen zwei Wurzeln, dass keine davon vor der Tür liegt. */
function turnBetweenRoots(facing: THREE.Vector3, skeleton: TreeSkeleton, limb: Limb, radius: number): boolean {
  const angle = Math.atan2(facing.x, facing.z);
  let left = { gap: Infinity, clearance: 0 };
  let right = { gap: Infinity, clearance: 0 };
  for (const seg of skeleton.segments) {
    // Nur das Stück, mit dem die Wurzel aus dem Stamm kommt, und nur an dem Stamm, an dem die Tür sitzt
    if (!isRoot(seg) || seg.depth !== 1) continue;
    if (Math.hypot(seg.start.x - limb.axis.x, seg.start.z - limb.axis.z) > limb.radius) continue;
    const root = Math.atan2(seg.end.x - seg.start.x, seg.end.z - seg.start.z);
    const gap = THREE.MathUtils.euclideanModulo(root - angle, Math.PI * 2);
    const clearance = Math.asin(
      Math.min(1, (radius * 0.45 + seg.radiusEnd * 0.8) / (limb.radius + 0.35))
    );
    if (gap < right.gap) right = { gap, clearance };
    if (Math.PI * 2 - gap < left.gap) left = { gap: Math.PI * 2 - gap, clearance };
  }
  if (!Number.isFinite(left.gap)) return false;
  const [lowest, highest] = [left.clearance - left.gap, right.gap - right.clearance];
  const turn = lowest > highest ? (lowest + highest) / 2 : THREE.MathUtils.clamp(0, lowest, highest);
  if (Math.abs(turn) < 1e-3) return false;
  facing.set(Math.sin(angle + turn), 0, Math.cos(angle + turn));
  return true;
}

/**
 * Sucht die Stelle am Stamm oder an einem dicken Ast, an der eine Tür oder ein Fenster sitzt.
 * null = zu dünn, daneben oder von anderen Ästen verdeckt.
 * @param keepFacing Blickrichtung beibehalten, wenn unter dem Objekt ein neuer Baum gewachsen ist
 */
export function findTrunkPlace(
  spot: SurfaceSpot,
  mount: TrunkMount,
  scale: number,
  skeleton: TreeSkeleton,
  heightAt?: HeightAt,
  keepFacing = false
): TrunkPlace | null {
  const point = new THREE.Vector3(spot.x, spot.y, spot.z);
  let limb = findLimb(point, skeleton, mount.minLimbRadius);
  if (!limb) return null;
  if (!keepFacing) {
    const touched = findClosestSkeletonSegment(point, skeleton);
    const reach = touched && isRoot(touched.seg) ? REACH_FROM_ROOT : BARK_TOLERANCE;
    if (point.distanceTo(limb.axis) - limb.radius > reach) return null;
  }

  const facing = new THREE.Vector3();
  const face = ({ axis, radius }: Limb): void => {
    facing.set(point.x - axis.x, 0, point.z - axis.z);
    // Genau von oben oder unten getroffen: Dann zählt, wohin die Rinde dort zeigt
    if (keepFacing || facing.length() < radius * 0.2) facing.set(spot.nx, 0, spot.nz);
    if (facing.lengthSq() < 1e-6) facing.set(0, 0, 1);
    facing.normalize();
  };
  face(limb);

  let isStanding = false;
  if (heightAt) {
    const front = limb.axis.clone().addScaledVector(facing, limb.radius + 0.1);
    const ground = heightAt(front.x, front.z);
    const share = mount.standsOnGround ? 1.08 : FRAME_SIZE + 0.3;
    const lowest = ground + getOpeningRadius(mount, limb.radius, scale) * share;
    // Die Größe zählt hier nicht mit, damit eine Tür beim Vergrößern nicht plötzlich herunterfällt
    const pull = ground + getOpeningRadius(mount, limb.radius, 1) * share + GROUND_PULL;
    if (point.y < (mount.standsOnGround ? Math.max(lowest, pull) : lowest)) {
      point.y = lowest;
      isStanding = mount.standsOnGround;
      limb = findLimb(point, skeleton, mount.minLimbRadius) ?? limb;
      face(limb);
      // Weiter unten ist der Stamm dicker und die Öffnung darum etwas größer
      const radius = getOpeningRadius(mount, limb.radius, scale);
      point.y = ground + radius * share;
      if (isStanding && turnBetweenRoots(facing, skeleton, limb, radius)) {
        point.x = limb.axis.x + facing.x * limb.radius;
        point.z = limb.axis.z + facing.z * limb.radius;
      }
    }
  }

  const segments = skeleton.segments.filter((seg) => !isRoot(seg));
  // An schrägen Ästen liegt der nächste Punkt der Mittellinie seitlich versetzt. Dieser Versatz bleibt
  // erhalten, sonst wanderte das Fenster mit jedem neu gewachsenen Baum ein Stück am Ast entlang
  const maxShift = limb.radius * 0.5;
  const shift = (point.x - limb.axis.x) * facing.z - (point.z - limb.axis.z) * facing.x;
  const side = THREE.MathUtils.clamp(shift, -maxShift, maxShift);
  const axis = new THREE.Vector3(limb.axis.x + facing.z * side, point.y, limb.axis.z - facing.x * side);
  const offset = probeBark(axis, facing, segments, limb.radius + 0.6, 0) ?? limb.radius;
  const place: TrunkPlace = {
    point: axis.addScaledVector(facing, offset),
    facing,
    radius: getOpeningRadius(mount, limb.radius, scale),
    limbRadius: limb.radius
  };
  if (keepFacing) return place;
  const { front } = measureBark(place, skeleton, isStanding ? 0.1 : -1.1);
  return front > place.radius * MAX_BULGE ? null : place;
}

/** Dünne Zweige vor dem Stamm sind kein Hindernis; an allem Dickeren entscheidet sich, ob es passt */
export function isThinTwig(spot: SurfaceSpot, { minLimbRadius }: TrunkMount, skeleton: TreeSkeleton): boolean {
  const touched = findClosestSkeletonSegment(new THREE.Vector3(spot.x, spot.y, spot.z), skeleton);
  return touched !== null && !isRoot(touched.seg) && touched.radius < minLimbRadius;
}

/** Wie weit die Rinde rund um die Öffnung vor- und zurückspringt, gemessen von ihrer Mitte aus */
export function measureBark(
  { point, facing, radius, limbRadius }: TrunkPlace,
  skeleton: TreeSkeleton,
  /** Nur was höher sitzt, zählt als Vorsprung: Den unteren Rand dürfen Wurzeln umschließen */
  lowest = -0.6
): { front: number; back: number } {
  const reach = radius * FRAME_SIZE;
  const segments = skeleton.segments.filter((seg) => {
    const thickness = projectOnSegment(seg, point, nearest);
    return point.distanceTo(nearest) - thickness < reach + 0.5;
  });
  const side = new THREE.Vector3(facing.z, 0, -facing.x);
  const origin = new THREE.Vector3();
  // Ist der Stamm schmaler als die Einfassung, endet sie kurz vor seiner Mitte
  const deepest = -limbRadius * 0.7;
  let front = 0;
  let back = 0;
  for (const share of [0.55, 1, FRAME_SIZE]) {
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      origin.copy(point).addScaledVector(side, Math.cos(angle) * radius * share);
      origin.y += Math.sin(angle) * radius * share;
      const offset = probeBark(origin, facing, segments, 0.5, deepest);
      if (offset !== null && share <= 1 && Math.sin(angle) > lowest) front = Math.max(front, offset);
      back = Math.min(back, offset ?? deepest);
    }
  }
  return { front, back };
}
