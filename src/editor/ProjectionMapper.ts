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

export interface BranchArchHit {
  start: THREE.Vector3;
  end: THREE.Vector3;
  sag: number;
}

export interface LianaPlacementHits {
  anchors: BranchAnchorHit[];
  arches: BranchArchHit[];
}

export interface SurfaceHit {
  position: THREE.Vector3;
  normal: THREE.Vector3;
}

export interface VolumeZoneHit {
  center: THREE.Vector3;
  /** Halbe Breite entlang der gemalten Bildebene (bei rotY = 0 die Welt-X-Achse) */
  radiusX: number;
  radiusY: number;
  /** Halbe Tiefe in Blickrichtung */
  radiusZ: number;
  /** Drehung der Zone um die Hochachse, passend zur Edit-Ansicht */
  rotY?: number;
}

export interface StoneShapeHit {
  position: THREE.Vector3;
  radiusX: number;
  radiusY: number;
  radiusZ: number;
  rotY: number;
  profile?: number[];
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
 * Erkennt intelligent, ob der Nutzer mit dem Lianen-Werkzeug:
 * - wellen- oder bogenförmig zwischen mehreren Ästen gemalt hat -> Lianen-Bögen (Girlanden), oder
 * - senkrecht/kurz an Ästen gezogen hat -> klassische hängende Lianen.
 */
export function mapStrokeToLianaPlacement(
  stroke: ScreenPoint[],
  skeleton: TreeSkeleton,
  camera: THREE.Camera,
  width: number,
  height: number
): LianaPlacementHits {
  if (stroke.length < 2 || skeleton.segments.length === 0) {
    return {
      anchors: mapStrokeToBranchAnchors(stroke, skeleton, camera, width, height),
      arches: []
    };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of stroke) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const isHorizontalOrWavy = spanX > Math.max(45, spanY * 0.72);

  if (!isHorizontalOrWavy) {
    return {
      anchors: mapStrokeToBranchAnchors(stroke, skeleton, camera, width, height),
      arches: []
    };
  }

  const candidateSegs = skeleton.segments.filter((s) => !s.isTrunk && s.end.y > 1.3);
  const segsToUse = candidateSegs.length > 0 ? candidateSegs : skeleton.segments;
  const projectedSegs = segsToUse.map((seg) => ({
    seg,
    a: projectWorldToScreen(seg.start, camera, width, height),
    b: projectWorldToScreen(seg.end, camera, width, height)
  }));

  const maxPixelDist = Math.max(54, Math.min(width, height) * 0.11);

  const findNearestBranch = (sp: ScreenPoint): THREE.Vector3 | null => {
    let bestScore = Infinity;
    let bestPos: THREE.Vector3 | null = null;
    for (const item of projectedSegs) {
      const { dist, t } = pointToSeg2D(sp.x, sp.y, item.a.x, item.a.y, item.b.x, item.b.y);
      if (dist > maxPixelDist) continue;
      const zDepth = item.a.z * (1 - t) + item.b.z * t;
      const score = dist + zDepth * 14;
      if (score < bestScore) {
        bestScore = score;
        bestPos = item.seg.start.clone().lerp(item.seg.end, t);
      }
    }
    return bestPos;
  };

  // Schlüsselpunkte der Wellenlinie bestimmen: Start, Ende sowie lokale Hochpunkte (kleinstes screen.y)
  const keyIndices: number[] = [0];
  const windowSize = Math.max(2, Math.floor(stroke.length / 10));
  for (let i = windowSize; i < stroke.length - windowSize; i++) {
    const y = stroke[i].y;
    let isPeak = true;
    for (let k = -windowSize; k <= windowSize; k++) {
      if (k !== 0 && stroke[i + k].y < y) {
        isPeak = false;
        break;
      }
    }
    if (isPeak) {
      // Nur aufnehmen, wenn ein echtes Tal davor lag (Wellenform!)
      const prevIdx = keyIndices[keyIndices.length - 1];
      let valleyY = y;
      for (let j = prevIdx; j <= i; j++) {
        if (stroke[j].y > valleyY) valleyY = stroke[j].y;
      }
      if (valleyY - y > 14 && Math.hypot(stroke[i].x - stroke[prevIdx].x, stroke[i].y - stroke[prevIdx].y) > 42) {
        keyIndices.push(i);
      }
    }
  }
  if (keyIndices[keyIndices.length - 1] !== stroke.length - 1) {
    keyIndices.push(stroke.length - 1);
  }

  // Für jeden Schlüsselpunkt den zugehörigen 3D-Ast-Ankerpunkt ermitteln
  const pinnedNodes: Array<{ idx: number; pos: THREE.Vector3 }> = [];
  for (const idx of keyIndices) {
    const pos = findNearestBranch(stroke[idx]);
    if (!pos) continue;
    const prev = pinnedNodes[pinnedNodes.length - 1];
    if (!prev || prev.pos.distanceTo(pos) >= 0.55) {
      pinnedNodes.push({ idx, pos });
    }
  }

  // Falls noch < 2 Anker gefunden wurden (z. B. sanfter flacher Bogen über mehrere Äste),
  // zusätzlich gleichmäßig entlang des Strichs nach Endpunkten suchen
  if (pinnedNodes.length < 2) {
    const fallbackAnchors = mapStrokeToBranchAnchors(stroke, skeleton, camera, width, height);
    if (fallbackAnchors.length >= 2) {
      const first = fallbackAnchors[0].position;
      const last = fallbackAnchors[fallbackAnchors.length - 1].position;
      if (first.distanceTo(last) >= 0.55) {
        pinnedNodes.length = 0;
        pinnedNodes.push({ idx: 0, pos: first }, { idx: stroke.length - 1, pos: last });
      }
    }
  }

  if (pinnedNodes.length >= 2) {
    const arches: BranchArchHit[] = [];
    for (let i = 0; i < pinnedNodes.length - 1; i++) {
      const a = pinnedNodes[i];
      const b = pinnedNodes[i + 1];
      const chordDist = a.pos.distanceTo(b.pos);
      if (chordDist < 0.45) continue;

      // Durchhang (Sag) aus dem tiefsten Punkt des Strichs zwischen beiden Ankern ableiten
      const topLineY = (stroke[a.idx].y + stroke[b.idx].y) * 0.5;
      let maxDipPx = 0;
      for (let k = a.idx; k <= b.idx; k++) {
        const dip = stroke[k].y - topLineY;
        if (dip > maxDipPx) maxDipPx = dip;
      }
      const dipWorld = (maxDipPx / Math.max(1, height)) * 9.0;
      const minSag = Math.max(0.32, chordDist * 0.24);
      const maxSafeSag = Math.max(0.35, Math.min(a.pos.y, b.pos.y) - 0.55);
      const sag = THREE.MathUtils.clamp(Math.max(minSag, dipWorld), 0.28, Math.min(2.6, maxSafeSag));

      arches.push({
        start: a.pos.clone(),
        end: b.pos.clone(),
        sag
      });
    }

    if (arches.length > 0) {
      return { anchors: [], arches };
    }
  }

  // Fallback: klassische hängende Lianen
  return {
    anchors: mapStrokeToBranchAnchors(stroke, skeleton, camera, width, height),
    arches: []
  };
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

  // Bei Strichen >= 2 Punkte immer mindestens Start und Ende prüfen (wichtig z. B. für Reh-Orientierung)
  const sampleCount =
    stroke.length === 1 ? 1 : Math.min(14, Math.max(2, Math.ceil(stroke.length / 3)));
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

/** Alle Stellen, an denen der Finger auf Rinde trifft, von vorn nach hinten: erst der Zweig, dann der Stamm */
export function mapTapToBarkHits(
  pt: ScreenPoint,
  barkMesh: THREE.Object3D,
  camera: THREE.Camera,
  width: number,
  height: number
): SurfaceHit[] {
  raycaster.setFromCamera(ndcVec.copy(screenToNdc(pt, width, height)), camera);
  return raycaster.intersectObject(barkMesh, true).flatMap(({ point, face, object }) =>
    face
      ? [{ position: point, normal: face.normal.clone().transformDirection(object.matrixWorld) }]
      : []
  );
}

/**
 * Findet den nächstgelegenen Sitzpunkt (PerchPoint) am Baum für eine 2D-Markierung (Eule / Spatz).
 * Liefert null, wenn die Markierung deutlich neben dem Baum liegt.
 */
export function mapTapToPerchPoint(
  pt: ScreenPoint,
  skeleton: TreeSkeleton,
  camera: THREE.Camera,
  width: number,
  height: number,
  preferUnoccupied = true,
  /** Der eigene Sitzplatz gilt beim Umsetzen eines Tieres als frei */
  ownId: string | null = null
): PerchPoint | null {
  if (skeleton.perchPoints.length === 0) return null;

  const findBest = (onlyFree: boolean): { perch: PerchPoint; dist: number } | null => {
    let best: PerchPoint | null = null;
    let bestScore = Infinity;
    let bestDist = Infinity;

    for (const perch of skeleton.perchPoints) {
      if (onlyFree && perch.occupiedBy !== null && perch.occupiedBy !== ownId) continue;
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

  const nearest = findBest(false);
  const maxPixelDist = Math.max(64, Math.min(width, height) * 0.15);
  if (!nearest || nearest.dist > maxPixelDist) return null;

  const freeResult = preferUnoccupied ? findBest(true) : null;
  return freeResult ? freeResult.perch : nearest.perch;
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
      radiusZ: 2.2,
      rotY: editAngleRad
    };
  }

  // Breite entlang der gedrehten Bildebene messen, nicht entlang der Welt-X-Achse:
  // sonst schrumpft derselbe Strich bei seitlicher Ansicht auf einen Bruchteil zusammen.
  const rightAxis = new THREE.Vector3(Math.cos(editAngleRad), 0, -Math.sin(editAngleRad));
  let minU = Infinity;
  let maxU = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of worldPts) {
    const u = p.dot(rightAxis);
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }

  // Die Bildebene verläuft durch den Ursprung -> Mitte liegt genau auf der Rechts-Achse
  const center = rightAxis.clone().multiplyScalar((minU + maxU) * 0.5);
  center.y = Math.max(0.9, (minY + maxY) * 0.5);

  const rx = Math.max(1.1, (maxU - minU) * 0.65);
  const ry = Math.max(0.9, (maxY - minY) * 0.65);
  const rz = Math.max(1.2, (rx + ry) * 0.55);

  return { center, radiusX: rx, radiusY: ry, radiusZ: rz, rotY: editAngleRad };
}

/**
 * Konvertiert eine auf den Boden gemalte 2D-Fläche/Silhouette in Position, Maße und
 * 8-Sektoren-Profil eines 3D-Steins (wie beim Baum: flach, hoch, rund oder unregelmäßig).
 */
export function mapStrokeToStoneShape(
  stroke: ScreenPoint[],
  groundMesh: THREE.Object3D,
  camera: THREE.Camera,
  width: number,
  height: number,
  editAngleRad: number,
  getGroundHeight?: (x: number, z: number) => number
): StoneShapeHit | null {
  if (stroke.length === 0) return null;

  // Untersten Bereich der gezeichneten Form (größtes screen.y) als Boden-Anker bestimmen
  let maxScreenY = -Infinity;
  for (const p of stroke) {
    if (p.y > maxScreenY) maxScreenY = p.y;
  }
  const bottomPts = stroke.filter((p) => p.y >= maxScreenY - 18);
  let anchorScreenX = 0;
  for (const p of bottomPts) anchorScreenX += p.x;
  anchorScreenX /= Math.max(1, bottomPts.length);

  ndcVec.copy(screenToNdc({ x: anchorScreenX, y: maxScreenY }, width, height));
  raycaster.setFromCamera(ndcVec, camera);
  const hits = raycaster.intersectObject(groundMesh, true);
  if (hits.length === 0) return null;

  const baseWorld = hits[0].point.clone();

  // Kurzer Einzeltipp -> hübscher mittelgroßer Waldstein
  if (stroke.length < 4) {
    return {
      position: new THREE.Vector3(baseWorld.x, baseWorld.y - 0.04, baseWorld.z),
      radiusX: 0.46,
      radiusY: 0.32,
      radiusZ: 0.42,
      rotY: editAngleRad
    };
  }

  // Vertikale Zeichenebene durch baseWorld senkrecht zur Edit-Kamera aufspannen
  const planeNorm = new THREE.Vector3(Math.sin(editAngleRad), 0, Math.cos(editAngleRad)).normalize();
  const rightAxis = new THREE.Vector3(Math.cos(editAngleRad), 0, -Math.sin(editAngleRad)).normalize();
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(planeNorm, baseWorld);

  const localPts: Array<{ u: number; v: number }> = [];
  const planeHit = new THREE.Vector3();
  for (const sp of stroke) {
    ndcVec.copy(screenToNdc(sp, width, height));
    raycaster.setFromCamera(ndcVec, camera);
    if (raycaster.ray.intersectPlane(plane, planeHit)) {
      const rel = planeHit.clone().sub(baseWorld);
      localPts.push({ u: rel.dot(rightAxis), v: rel.y });
    }
  }

  if (localPts.length < 2) {
    return {
      position: new THREE.Vector3(baseWorld.x, baseWorld.y - 0.04, baseWorld.z),
      radiusX: 0.46,
      radiusY: 0.32,
      radiusZ: 0.42,
      rotY: editAngleRad
    };
  }

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const p of localPts) {
    if (p.u < minU) minU = p.u;
    if (p.u > maxU) maxU = p.u;
    if (p.v < minV) minV = p.v;
    if (p.v > maxV) maxV = p.v;
  }

  const spanW = maxU - minU;
  const spanH = maxV - minV;
  const centerU = (minU + maxU) * 0.5;
  const centerV = (minV + maxV) * 0.5;

  // Horizontale Mitte der gezeichneten Form genau auf den Boden setzen
  const pos = baseWorld.clone().addScaledVector(rightAxis, centerU);
  if (getGroundHeight) {
    pos.y = getGroundHeight(pos.x, pos.z) - 0.04;
  } else {
    pos.y = baseWorld.y - 0.04;
  }

  if (Math.hypot(spanW, spanH) < 0.25) {
    return {
      position: pos,
      radiusX: 0.44,
      radiusY: 0.3,
      radiusZ: 0.4,
      rotY: editAngleRad
    };
  }

  const radiusX = THREE.MathUtils.clamp(spanW * 0.52, 0.26, 2.8);
  const radiusY = THREE.MathUtils.clamp(Math.max(spanH * 0.54, spanW * 0.16), 0.18, 2.5);
  const radiusZ = THREE.MathUtils.clamp(radiusX * 0.68 + radiusY * 0.32, 0.24, 2.2);

  // 8-Sektoren-Silhouettenprofil aus den gezeichneten Punkten berechnen
  const sectorMax = new Array<number>(8).fill(0);
  const sectorHas = new Array<boolean>(8).fill(false);
  for (const p of localPts) {
    const nu = (p.u - centerU) / Math.max(0.15, radiusX);
    const nv = (p.v - centerV) / Math.max(0.15, radiusY);
    const r = Math.hypot(nu, nv);
    const ang = Math.atan2(nv, nu);
    const bin = Math.floor(((ang + Math.PI) / (Math.PI * 2)) * 8) % 8;
    if (r > sectorMax[bin]) {
      sectorMax[bin] = r;
      sectorHas[bin] = true;
    }
  }

  // Fehlende Sektoren sanft mit Nachbarn / 1.0 interpolieren & harmonisch begrenzen
  const profile = sectorMax.map((val, idx) => {
    if (sectorHas[idx]) return THREE.MathUtils.clamp(val, 0.7, 1.32);
    const prev = sectorHas[(idx + 7) % 8] ? sectorMax[(idx + 7) % 8] : 1.0;
    const next = sectorHas[(idx + 1) % 8] ? sectorMax[(idx + 1) % 8] : 1.0;
    return THREE.MathUtils.clamp((prev + next) * 0.5, 0.78, 1.2);
  });

  return {
    position: pos,
    radiusX,
    radiusY,
    radiusZ,
    rotY: editAngleRad,
    profile
  };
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
