import * as THREE from 'three';
import { createRng, randRange } from '../../utils/rng';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';

interface SerializedVineAnchor {
  x: number;
  y: number;
  z: number;
  dropLength: number;
}

interface VinePivotData {
  pivot: THREE.Group;
  phase: number;
  length: number;
}

function buildLianaInstance(
  id: string,
  seed: number,
  anchors: SerializedVineAnchor[]
): PlacedObjectInstance | null {
  if (anchors.length === 0) return null;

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
  const pivots: VinePivotData[] = [];
  const center = new THREE.Vector3();

  for (const anchor of anchors) {
    const pivot = new THREE.Group();
    pivot.position.set(anchor.x, anchor.y, anchor.z);
    center.add(pivot.position);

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

    // Kleine herz-/blattförmige Blättchen entlang der Liane verteilen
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
    pivots.push({ pivot, phase: rng() * Math.PI * 2, length: len });
  }

  center.divideScalar(anchors.length);

  return {
    id,
    pluginId: 'liana',
    seed,
    object3D: group,
    anchorPosition: center,
    data: { anchors },
    update(_dt: number, elapsed: number, ctx: ObjectSceneContext) {
      const w = ctx.wind;
      const swayAmp = (0.04 + w.currentGust * 0.12) * Math.max(0.2, w.strength);
      for (const vp of pivots) {
        const wave = Math.sin(elapsed * 1.45 + vp.phase) * 0.7 + Math.sin(elapsed * 2.6 + vp.phase * 1.7) * 0.3;
        vp.pivot.rotation.z = -w.direction.x * wave * swayAmp * (0.8 + vp.length * 0.14);
        vp.pivot.rotation.x = w.direction.y * wave * swayAmp * (0.8 + vp.length * 0.14);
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
  hint: 'Über einen Ast streichen (oder nach unten ziehen), um schwingende Lianen aufzuhängen.',
  icon: '🌱',
  category: 'plants',
  placementMode: 'branch-stroke',

  createFromPlacement(id: string, seed: number, payload: PlacementPayload) {
    const hits = payload.branchAnchors ?? [];
    if (hits.length === 0) return null;
    const anchors: SerializedVineAnchor[] = hits.map((h) => ({
      x: h.position.x,
      y: h.position.y,
      z: h.position.z,
      dropLength: h.dropLength
    }));
    return buildLianaInstance(id, seed, anchors);
  },

  createFromData(id: string, seed: number, data: Record<string, unknown>) {
    const anchors = Array.isArray(data.anchors) ? (data.anchors as SerializedVineAnchor[]) : [];
    return buildLianaInstance(id, seed, anchors);
  }
};
