import * as THREE from 'three';
import { createRng, randRange } from '../../utils/rng';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';
import { findNearestBranchPoint } from '../treeAttachment';

interface SerializedVineAnchor {
  x: number;
  y: number;
  z: number;
  dropLength: number;
}

interface SerializedVineArch {
  sx: number;
  sy: number;
  sz: number;
  ex: number;
  ey: number;
  ez: number;
  sag: number;
}

interface HangingPivotData {
  pivot: THREE.Group;
  phase: number;
  length: number;
}

interface ArchPivotData {
  swayGroup: THREE.Group;
  phase: number;
  sag: number;
}

function buildLianaInstance(
  id: string,
  seed: number,
  anchors: SerializedVineAnchor[],
  arches: SerializedVineArch[]
): PlacedObjectInstance | null {
  if (anchors.length === 0 && arches.length === 0) return null;

  const rng = createRng(seed);
  const group = new THREE.Group();
  group.name = id;

  const vineMat = new THREE.MeshStandardMaterial({
    color: 0x2d5e31,
    roughness: 0.85,
    metalness: 0.02
  });

  const leafMat = new THREE.MeshStandardMaterial({
    color: 0x4ca14c,
    roughness: 0.78,
    metalness: 0.02,
    side: THREE.DoubleSide
  });

  const leafGeom = new THREE.ConeGeometry(0.08, 0.2, 4);
  leafGeom.scale(1.0, 1.0, 0.35);

  const geometriesToDispose: THREE.BufferGeometry[] = [leafGeom];
  const hangingPivots: HangingPivotData[] = [];
  const archPivots: ArchPivotData[] = [];
  const center = new THREE.Vector3();
  let centerCount = 0;

  // 1. Klassische hängende Lianen (loses Ende)
  for (const anchor of anchors) {
    const pivot = new THREE.Group();
    pivot.position.set(anchor.x, anchor.y, anchor.z);
    center.add(pivot.position);
    centerCount++;

    const len = Math.max(0.7, anchor.dropLength * randRange(rng, 0.85, 1.15));
    const segments = 7;
    const curvePts: THREE.Vector3[] = [];
    const curlAmp = randRange(rng, 0.06, 0.16);
    const curlFreq = randRange(rng, 1.6, 2.8);
    const phaseOffset = rng() * Math.PI * 2;

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      curvePts.push(
        new THREE.Vector3(
          Math.sin(t * Math.PI * curlFreq + phaseOffset) * curlAmp * t,
          -t * len,
          Math.cos(t * Math.PI * curlFreq + phaseOffset) * curlAmp * t
        )
      );
    }

    const curve = new THREE.CatmullRomCurve3(curvePts);
    const tubeGeom = new THREE.TubeGeometry(curve, 16, 0.026, 5, false);
    geometriesToDispose.push(tubeGeom);

    const vineMesh = new THREE.Mesh(tubeGeom, vineMat);
    vineMesh.castShadow = true;
    pivot.add(vineMesh);

    const leafCount = Math.max(5, Math.floor(len * 5.5));
    for (let l = 1; l <= leafCount; l++) {
      const t = l / (leafCount + 0.5);
      const pt = curve.getPoint(t);
      const leaf = new THREE.Mesh(leafGeom, leafMat);
      leaf.position.copy(pt);
      const sideAngle = l * 2.3 + randRange(rng, -0.4, 0.4);
      leaf.position.x += Math.cos(sideAngle) * 0.04;
      leaf.position.z += Math.sin(sideAngle) * 0.04;
      leaf.rotation.set(randRange(rng, 0.4, 1.2), sideAngle, randRange(rng, -0.5, 0.5));
      const s = randRange(rng, 0.75, 1.25) * (1 - t * 0.35);
      leaf.scale.setScalar(s);
      pivot.add(leaf);
    }

    group.add(pivot);
    hangingPivots.push({ pivot, phase: rng() * Math.PI * 2, length: len });
  }

  // 2. Bogen-/Girlanden-Lianen zwischen zwei Ästen (beide Enden fest verankert, Mitte schwingt im Wind!)
  const worldUp = new THREE.Vector3(0, 1, 0);
  const altUp = new THREE.Vector3(0, 0, 1);

  for (const arch of arches) {
    const start = new THREE.Vector3(arch.sx, arch.sy, arch.sz);
    const end = new THREE.Vector3(arch.ex, arch.ey, arch.ez);
    const chord = end.clone().sub(start);
    const chordLen = chord.length();
    if (chordLen < 0.25) continue;

    center.add(start.clone().lerp(end, 0.5));
    centerCount++;

    // Lokales Koordinatensystem: +X zeigt exakt von start -> end, -Y hängt nach unten
    // Dadurch bleiben bei Rotation um die lokale X-Achse BEIDE Ast-Enden 100 % fest!
    const xAxis = chord.clone().divideScalar(chordLen);
    const refUp = Math.abs(xAxis.dot(worldUp)) > 0.94 ? altUp : worldUp;
    const zAxis = new THREE.Vector3().crossVectors(xAxis, refUp).normalize();
    const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();

    const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
    const archPivot = new THREE.Group();
    archPivot.position.copy(start);
    archPivot.quaternion.setFromRotationMatrix(basis);

    // Innere Gruppe rotiert um lokale X-Achse (Sehne start->end): beide Enden bleiben exakt fest!
    const swayGroup = new THREE.Group();
    archPivot.add(swayGroup);

    const sag = Math.max(0.28, arch.sag);
    const steps = 10;
    const curvePts: THREE.Vector3[] = [];
    const curlPhase = rng() * Math.PI * 2;

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const archEnvelope = 4 * t * (1 - t); // 0 an beiden Enden, 1 in der Bogenmitte
      const y = -archEnvelope * sag;
      const z = Math.sin(t * Math.PI * 2.5 + curlPhase) * 0.05 * archEnvelope;
      curvePts.push(new THREE.Vector3(t * chordLen, y, z));
    }

    const curve = new THREE.CatmullRomCurve3(curvePts);
    const tubeGeom = new THREE.TubeGeometry(curve, 22, 0.028, 5, false);
    geometriesToDispose.push(tubeGeom);

    const vineMesh = new THREE.Mesh(tubeGeom, vineMat);
    vineMesh.castShadow = true;
    swayGroup.add(vineMesh);

    // Üppige Blättchen entlang des gesamten Girlandenbogens
    const leafCount = Math.max(7, Math.floor((chordLen + sag) * 5.2));
    for (let l = 1; l < leafCount; l++) {
      const t = l / leafCount;
      const pt = curve.getPoint(t);
      const leaf = new THREE.Mesh(leafGeom, leafMat);
      leaf.position.copy(pt);
      const sideAngle = l * 2.4 + randRange(rng, -0.35, 0.35);
      leaf.position.y -= 0.02;
      leaf.position.z += Math.sin(sideAngle) * 0.045;
      leaf.rotation.set(randRange(rng, 0.5, 1.4), sideAngle, randRange(rng, -0.6, 0.6));
      leaf.scale.setScalar(randRange(rng, 0.78, 1.25));
      swayGroup.add(leaf);
    }

    group.add(archPivot);
    archPivots.push({ swayGroup, phase: rng() * Math.PI * 2, sag });
  }

  if (centerCount === 0) return null;
  center.divideScalar(centerCount);

  return {
    id,
    pluginId: 'liana',
    seed,
    object3D: group,
    anchorPosition: center,
    data: { anchors, arches },
    update(_dt: number, elapsed: number, ctx: ObjectSceneContext) {
      const w = ctx.wind;
      const swayAmp = (0.04 + w.currentGust * 0.12) * Math.max(0.2, w.strength);

      for (const vp of hangingPivots) {
        const wave =
          Math.sin(elapsed * 1.45 + vp.phase) * 0.7 +
          Math.sin(elapsed * 2.6 + vp.phase * 1.7) * 0.3;
        vp.pivot.rotation.z = -w.direction.x * wave * swayAmp * (0.8 + vp.length * 0.14);
        vp.pivot.rotation.x = w.direction.y * wave * swayAmp * (0.8 + vp.length * 0.14);
      }

      for (const ap of archPivots) {
        // Gesamter Girlandenbogen inkl. Blättern schwingt sanft um die Ast-zu-Ast-Achse
        const wave =
          Math.sin(elapsed * 1.35 + ap.phase) * 0.7 +
          Math.sin(elapsed * 2.45 + ap.phase * 1.5) * 0.3;
        ap.swayGroup.rotation.x = wave * swayAmp * (0.9 + ap.sag * 0.25);
      }
    },
    dispose() {
      for (const g of geometriesToDispose) g.dispose();
      vineMat.dispose();
      leafMat.dispose();
    }
  };
}

export const LianaPlugin: SceneObjectPlugin = {
  id: 'liana',
  label: 'Lianen',
  hint: 'Nach unten ziehen für hängende Lianen – oder wellen-/bogenförmig zwischen Ästen malen für Lianen-Bögen.',
  icon: '🌱',
  category: 'plants',
  placementMode: 'branch-stroke',
  movement: 'fixed',
  canTurn: false,

  createFromPlacement(id: string, seed: number, payload: PlacementPayload) {
    const anchors: SerializedVineAnchor[] = (payload.branchAnchors ?? []).map((h) => ({
      x: h.position.x,
      y: h.position.y,
      z: h.position.z,
      dropLength: h.dropLength
    }));
    const arches: SerializedVineArch[] = (payload.branchArches ?? []).map((a) => ({
      sx: a.start.x,
      sy: a.start.y,
      sz: a.start.z,
      ex: a.end.x,
      ey: a.end.y,
      ez: a.end.z,
      sag: a.sag
    }));
    return buildLianaInstance(id, seed, anchors, arches);
  },

  createFromData(id: string, seed: number, data: Record<string, unknown>) {
    const anchors = Array.isArray(data.anchors) ? (data.anchors as SerializedVineAnchor[]) : [];
    const arches = Array.isArray(data.arches) ? (data.arches as SerializedVineArch[]) : [];
    return buildLianaInstance(id, seed, anchors, arches);
  },

  adaptDataToTree(data, _seed, { current }) {
    const anchors = Array.isArray(data.anchors) ? (data.anchors as SerializedVineAnchor[]) : [];
    const arches = Array.isArray(data.arches) ? (data.arches as SerializedVineArch[]) : [];
    let moved = false;

    const nextAnchors = anchors.map((a) => {
      const from = new THREE.Vector3(a.x, a.y, a.z);
      const to = findNearestBranchPoint(from, current);
      if (!to || to.distanceTo(from) < 1e-4) return a;
      moved = true;
      // Lose Enden sollen auch an tieferen Ästen nicht im Boden verschwinden
      const dropLength = Math.min(a.dropLength, Math.max(0.7, to.y - 0.35));
      return { x: to.x, y: to.y, z: to.z, dropLength };
    });

    const nextArches = arches.map((a) => {
      const fromStart = new THREE.Vector3(a.sx, a.sy, a.sz);
      const fromEnd = new THREE.Vector3(a.ex, a.ey, a.ez);
      const start = findNearestBranchPoint(fromStart, current);
      if (!start) return a;
      const end =
        findNearestBranchPoint(fromEnd, current, { point: start, minDist: 0.45 }) ?? fromEnd;
      if (start.distanceTo(fromStart) < 1e-4 && end.distanceTo(fromEnd) < 1e-4) return a;
      moved = true;
      const maxSafeSag = Math.max(0.35, Math.min(start.y, end.y) - 0.55);
      return {
        sx: start.x,
        sy: start.y,
        sz: start.z,
        ex: end.x,
        ey: end.y,
        ez: end.z,
        sag: Math.min(a.sag, maxSafeSag)
      };
    });

    return moved ? { ...data, anchors: nextAnchors, arches: nextArches } : null;
  }
};
