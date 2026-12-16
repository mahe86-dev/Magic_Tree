import * as THREE from 'three';
import type { SurfaceSpot } from './treeAttachment';

/** Grenzen, zwischen denen Objekte noch natürlich aussehen */
export const MIN_OBJECT_SCALE = 0.5;
export const MAX_OBJECT_SCALE = 2;

/** Platz, Blickrichtung und Größe eines Objekts, unabhängig davon, wie es seine Daten speichert */
export interface ObjectPose {
  center: THREE.Vector3;
  rotY: number;
  scale: number;
}

/** Drehung & Größe gemalter Gruppen (Blumen, Pilze). Fehlt in älteren Speicherständen. */
export interface ClusterTurn {
  rotY?: number;
  scale?: number;
}

type ObjectData = Record<string, unknown>;
type Spot = Pick<SurfaceSpot, 'x' | 'y' | 'z'> & Partial<SurfaceSpot>;

/** Setzt einen Punkt samt Wuchsrichtung auf die Oberfläche, auf der das Objekt stehen darf */
export type SurfaceSnap = (
  point: THREE.Vector3,
  normal: THREE.Vector3
) => { point: THREE.Vector3; normal: THREE.Vector3 };

const UP = new THREE.Vector3(0, 1, 0);

export function clampScale(scale: number): number {
  return Math.round(THREE.MathUtils.clamp(scale, MIN_OBJECT_SCALE, MAX_OBJECT_SCALE) * 1000) / 1000;
}

/** undefined = nie verändert; der Wert wird dann auch nicht gespeichert */
export function readScale(data: ObjectData): number | undefined {
  const scale = Number(data.scale);
  return data.scale === undefined || !Number.isFinite(scale) ? undefined : clampScale(scale);
}

export function readClusterTurn(data: ObjectData): ClusterTurn {
  const rotY = Number(data.rotY);
  return {
    rotY: data.rotY === undefined || !Number.isFinite(rotY) ? undefined : rotY,
    scale: readScale(data)
  };
}

/** Dreht & vergrößert ein fertig gebautes Pflänzchen um die Stelle, an der seine Gruppe wächst. */
export function turnAroundSpot(
  object: THREE.Object3D,
  spot: { x: number; y: number; z: number },
  { rotY = 0, scale = 1 }: ClusterTurn
): void {
  if (rotY === 0 && scale === 1) return;
  const { position, rotation } = object;
  position.set(position.x - spot.x, position.y - spot.y, position.z - spot.z);
  position.multiplyScalar(scale).applyAxisAngle(UP, rotY);
  position.set(position.x + spot.x, position.y + spot.y, position.z + spot.z);
  object.scale.multiplyScalar(scale);
  // Aufrechte Pflanzen behalten eine reine Y-Drehung: Daraus liest der Wind ihre Längsachse
  if (rotation.x === 0 && rotation.z === 0) rotation.y += rotY;
  else object.rotateOnWorldAxis(UP, rotY);
}

export function readPose(data: ObjectData): ObjectPose {
  const center = new THREE.Vector3();
  if (Array.isArray(data.spots)) {
    const spots = data.spots as Spot[];
    for (const s of spots) center.add(new THREE.Vector3(s.x, s.y, s.z));
    center.divideScalar(Math.max(1, spots.length));
  } else if (data.cx !== undefined) {
    center.set(Number(data.cx), Number(data.cy), Number(data.cz));
  } else {
    center.set(Number(data.x), Number(data.y), Number(data.z));
  }
  return {
    center,
    rotY: Number(data.facingY ?? data.rotY ?? 0),
    scale: readScale(data) ?? 1
  };
}

/** Bewegung, die ein Objekt von einer Lage in die andere bringt */
export function getPoseMatrix(from: ObjectPose, to: ObjectPose): THREE.Matrix4 {
  const ratio = to.scale / from.scale;
  const { x, y, z } = from.center;
  return new THREE.Matrix4()
    .compose(
      to.center,
      new THREE.Quaternion().setFromAxisAngle(UP, to.rotY - from.rotY),
      new THREE.Vector3(ratio, ratio, ratio)
    )
    .multiply(new THREE.Matrix4().makeTranslation(-x, -y, -z));
}

export function moveSpot<T extends Spot>(
  spot: T,
  matrix: THREE.Matrix4,
  snap?: SurfaceSnap
): T {
  let point = new THREE.Vector3(spot.x, spot.y, spot.z).applyMatrix4(matrix);
  let normal = new THREE.Vector3(spot.nx ?? 0, spot.ny ?? 1, spot.nz ?? 0).transformDirection(matrix);
  if (snap) ({ point, normal } = snap(point, normal));
  return {
    ...spot,
    x: point.x,
    y: point.y,
    z: point.z,
    ...(spot.nx === undefined ? {} : { nx: normal.x, ny: normal.y, nz: normal.z })
  };
}

/**
 * Liefert die gespeicherten Daten für die neue Lage.
 * @param canTurn false = das Objekt bestimmt seine Richtung selbst, sie wird nicht gespeichert
 */
export function applyPose(
  data: ObjectData,
  from: ObjectPose,
  to: ObjectPose,
  canTurn: boolean,
  snap?: SurfaceSnap
): ObjectData {
  const next = { ...data };
  const { x, y, z } = to.center;
  if (Array.isArray(data.spots)) {
    const matrix = getPoseMatrix(from, to);
    next.spots = (data.spots as Spot[]).map((spot) => moveSpot(spot, matrix, snap));
  } else if (data.cx !== undefined) {
    Object.assign(next, { cx: x, cy: y, cz: z });
  } else {
    Object.assign(next, { x, y, z });
  }
  if (canTurn) next[data.facingY === undefined ? 'rotY' : 'facingY'] = to.rotY;
  next.scale = to.scale;
  return next;
}

/**
 * Teile, die nur gemeinsam mitwandern können, wenn ihr Stein bewegt wird:
 * jedes Moospolster für sich, jede Efeuranke als Ganzes.
 */
export function getAttachedGroups(data: ObjectData): SurfaceSpot[][] {
  if (Array.isArray(data.vines)) return (data.vines as Array<{ nodes: SurfaceSpot[] }>).map((v) => v.nodes);
  return Array.isArray(data.spots) ? (data.spots as SurfaceSpot[]).map((spot) => [spot]) : [];
}

export function moveAttachedGroups(
  data: ObjectData,
  isMoving: boolean[],
  matrix: THREE.Matrix4
): ObjectData {
  if (Array.isArray(data.vines)) {
    const vines = data.vines as Array<{ nodes: SurfaceSpot[] }>;
    return {
      ...data,
      vines: vines.map((vine, i) =>
        isMoving[i] ? { ...vine, nodes: vine.nodes.map((node) => moveSpot(node, matrix)) } : vine
      )
    };
  }
  const spots = data.spots as SurfaceSpot[];
  return { ...data, spots: spots.map((s, i) => (isMoving[i] ? moveSpot(s, matrix) : s)) };
}
