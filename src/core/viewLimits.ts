import * as THREE from 'three';

/** Baummitte: Um sie dreht sich die Kamera, solange man sie nicht verschiebt */
export const TREE_CENTER = new THREE.Vector3(0, 4.2, 0);

/** So weit vom Baum entfernt darf der Blickpunkt liegen: bis dorthin lassen sich Tiere und Pflanzen setzen */
const MAX_TARGET_RADIUS = 20;
const MAX_TARGET_Y = 11;
const TARGET_ABOVE_GROUND = 0.25;
/** Weiter draußen wäre der Rand der Wiese zu sehen */
const MAX_CAMERA_RADIUS = 38;
const CAMERA_ABOVE_GROUND = 0.58;

/** Näher an der Baummitte stünde die Kamera mitten im Laub */
const MIN_DISTANCE_CENTERED = 6.5;
/** Nah genug, um sich Tür, Fenster und Tiere anzusehen */
const MIN_DISTANCE_SHIFTED = 2;

/** Ab hier gilt der Blick als verschoben */
const SHIFT_TOLERANCE = 0.2;

type GroundHeight = (x: number, z: number) => number;

/** Hält Kamera und Blickpunkt über der Wiese. true = es wurde etwas korrigiert */
export function limitView(position: THREE.Vector3, target: THREE.Vector3, getGroundHeight: GroundHeight): boolean {
  const { x, y, z } = target;
  const targetRadius = Math.hypot(x, z);
  if (targetRadius > MAX_TARGET_RADIUS) {
    target.x *= MAX_TARGET_RADIUS / targetRadius;
    target.z *= MAX_TARGET_RADIUS / targetRadius;
  }
  target.y = THREE.MathUtils.clamp(y, getGroundHeight(target.x, target.z) + TARGET_ABOVE_GROUND, MAX_TARGET_Y);
  // Die Kamera geht mit, damit der Blick am Rand stehen bleibt statt zu kippen
  position.x += target.x - x;
  position.y += target.y - y;
  position.z += target.z - z;
  let isLimited = !target.equals(_before.set(x, y, z));

  if (Math.hypot(position.x, position.z) > MAX_CAMERA_RADIUS) {
    position.lerp(target, getShareToRadius(position, target, MAX_CAMERA_RADIUS));
    isLimited = true;
  }

  const minY = getGroundHeight(position.x, position.z) + CAMERA_ABOVE_GROUND;
  if (position.y < minY) {
    position.y = minY;
    isLimited = true;
  }
  return isLimited;
}

const _before = new THREE.Vector3();

/** Anteil des Wegs von außen zum Blickpunkt (innen), nach dem der Kreis um den Baum erreicht ist */
function getShareToRadius(outside: THREE.Vector3, inside: THREE.Vector3, radius: number): number {
  const dx = inside.x - outside.x;
  const dz = inside.z - outside.z;
  const a = dx * dx + dz * dz;
  const b = outside.x * dx + outside.z * dz;
  const c = outside.x * outside.x + outside.z * outside.z - radius * radius;
  return (-b - Math.sqrt(Math.max(0, b * b - a * c))) / a;
}

export function isViewShifted(target: THREE.Vector3): boolean {
  return target.distanceTo(TREE_CENTER) > SHIFT_TOLERANCE;
}

/** So nah darf die Kamera heran. Wer schon näher ist, bleibt dort, statt nach hinten zu springen. */
export function getMinDistance(position: THREE.Vector3, target: THREE.Vector3): number {
  if (isViewShifted(target)) return MIN_DISTANCE_SHIFTED;
  return THREE.MathUtils.clamp(position.distanceTo(target), MIN_DISTANCE_SHIFTED, MIN_DISTANCE_CENTERED);
}

/** Kameraplatz für den Blick auf die Baummitte: gleiche Richtung, aber weit genug weg für den ganzen Baum */
export function getCenteredPosition(position: THREE.Vector3, target: THREE.Vector3, minDistance: number): THREE.Vector3 {
  const offset = position.clone().sub(target);
  return offset.setLength(Math.max(offset.length(), minDistance)).add(TREE_CENTER);
}
