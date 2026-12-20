import * as THREE from 'three';
import type { PerchPoint, TreeSkeleton } from '../../tree/types';
import { createRng, randRange } from '../../utils/rng';
import { readScale } from '../objectPose';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';

interface SerializedSparrowData {
  x: number;
  y: number;
  z: number;
  colorVariant: number;
  scale?: number;
}

function buildSparrowInstance(
  id: string,
  seed: number,
  sparrowData: SerializedSparrowData,
  ctx: ObjectSceneContext
): PlacedObjectInstance {
  const rng = createRng(seed);
  const root = new THREE.Group();
  root.name = id;
  root.position.set(sparrowData.x, sparrowData.y, sparrowData.z);
  root.scale.setScalar(sparrowData.scale ?? 1);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const trackG = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackM = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const backColors = [0x8b5e3c, 0x7c5840, 0x9c6e49, 0x6f5342];
  const backMat = trackM(
    new THREE.MeshStandardMaterial({
      color: backColors[sparrowData.colorVariant % backColors.length],
      roughness: 0.85
    })
  );
  const chestMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0xded3c1, roughness: 0.9 })
  );
  const wingMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0x5c3d28, roughness: 0.82 })
  );
  const beakMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0xe8a440, roughness: 0.5 })
  );
  const eyeMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0x121216, roughness: 0.2 })
  );

  // Kleiner niedlicher Spatzen-Körper
  const birdVisual = new THREE.Group();
  birdVisual.scale.setScalar(0.85);
  root.add(birdVisual);

  const body = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.11, 12, 10)), backMat);
  body.scale.set(0.85, 0.92, 1.32);
  body.position.set(0, 0.11, 0);
  body.castShadow = true;
  birdVisual.add(body);

  const chest = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.088, 10, 8)), chestMat);
  chest.scale.set(0.85, 0.85, 0.95);
  chest.position.set(0, 0.09, 0.045);
  birdVisual.add(chest);

  const head = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.075, 12, 10)), backMat);
  head.position.set(0, 0.19, 0.1);
  birdVisual.add(head);

  const beak = new THREE.Mesh(trackG(new THREE.ConeGeometry(0.022, 0.068, 5)), beakMat);
  beak.rotation.x = Math.PI * 0.5;
  beak.position.set(0, 0.185, 0.19);
  birdVisual.add(beak);

  const eyeGeom = trackG(new THREE.SphereGeometry(0.014, 6, 6));
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeom, eyeMat);
    eye.position.set(side * 0.052, 0.205, 0.145);
    birdVisual.add(eye);
  }

  const tail = new THREE.Mesh(trackG(new THREE.BoxGeometry(0.06, 0.015, 0.16)), wingMat);
  tail.position.set(0, 0.12, -0.17);
  tail.rotation.x = 0.28;
  birdVisual.add(tail);

  // Scharnier-Flügel für lebendigen Flügelschlag im Flug!
  const wingGeom = trackG(new THREE.BoxGeometry(0.19, 0.016, 0.095));
  const leftWingPivot = new THREE.Group();
  leftWingPivot.position.set(-0.075, 0.14, 0.01);
  const leftWing = new THREE.Mesh(wingGeom, wingMat);
  leftWing.position.set(-0.085, 0, -0.01);
  leftWingPivot.add(leftWing);
  birdVisual.add(leftWingPivot);

  const rightWingPivot = new THREE.Group();
  rightWingPivot.position.set(0.075, 0.14, 0.01);
  const rightWing = new THREE.Mesh(wingGeom, wingMat);
  rightWing.position.set(0.085, 0, -0.01);
  rightWingPivot.add(rightWing);
  birdVisual.add(rightWingPivot);

  // Zustandsmaschine: Sitzen <-> von Ast zu Ast fliegen
  let mode: 'perched' | 'flying' = 'perched';
  let currentPerch: PerchPoint | null = null;
  let targetPerch: PerchPoint | null = null;
  let waitTimer = randRange(rng, 1.4, 4.2);
  let hopTimer = randRange(rng, 0.6, 1.8);
  let hopProgress = -1;

  const flightStart = new THREE.Vector3();
  const flightControl = new THREE.Vector3();
  const flightEnd = new THREE.Vector3();
  let flightT = 0;
  let flightDuration = 1.4;
  const prevPos = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();

  const acquireInitialPerch = (skeleton: TreeSkeleton | null) => {
    if (!skeleton || skeleton.perchPoints.length === 0) return;
    let best: PerchPoint | null = null;
    let bestDist = Infinity;
    for (const p of skeleton.perchPoints) {
      if (p.occupiedBy && p.occupiedBy !== id) continue;
      const d = p.position.distanceToSquared(root.position);
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    if (!best) best = skeleton.perchPoints[Math.floor(rng() * skeleton.perchPoints.length)];
    currentPerch = best;
    best.occupiedBy = id;
    root.position.copy(best.position);
    mode = 'perched';
  };

  acquireInitialPerch(ctx.getSkeleton());

  const startFlightToNextBranch = (skeleton: TreeSkeleton | null) => {
    if (!skeleton || skeleton.perchPoints.length < 2) return;
    const candidates = skeleton.perchPoints.filter(
      (p) => p !== currentPerch && (p.occupiedBy === null || p.occupiedBy === id)
    );
    if (candidates.length === 0) return;

    const next = candidates[Math.floor(rng() * candidates.length)];
    if (currentPerch && currentPerch.occupiedBy === id) {
      currentPerch.occupiedBy = null;
    }
    next.occupiedBy = id;
    targetPerch = next;

    flightStart.copy(root.position);
    flightEnd.copy(next.position);
    const dist = flightStart.distanceTo(flightEnd);

    // Sanfte 3D-Bogenkurve leicht nach oben & außen um die Äste herum
    flightControl.copy(flightStart).lerp(flightEnd, 0.5);
    flightControl.y += Math.max(0.75, dist * 0.36);
    const outward = new THREE.Vector3(flightControl.x, 0, flightControl.z);
    if (outward.lengthSq() > 0.01) {
      outward.normalize().multiplyScalar(randRange(rng, 0.35, 1.1));
      flightControl.add(outward);
    }

    flightDuration = THREE.MathUtils.clamp(0.75 + dist * 0.28, 0.85, 2.6);
    flightT = 0;
    mode = 'flying';
  };

  return {
    id,
    pluginId: 'sparrow',
    seed,
    object3D: root,
    anchorPosition: root.position,
    data: sparrowData as unknown as Record<string, unknown>,
    update(dt: number, elapsed: number, sceneCtx: ObjectSceneContext) {
      if (mode === 'perched') {
        // Flügel angelegt
        leftWingPivot.rotation.z = THREE.MathUtils.lerp(leftWingPivot.rotation.z, 1.15, 10 * dt);
        rightWingPivot.rotation.z = THREE.MathUtils.lerp(rightWingPivot.rotation.z, -1.15, 10 * dt);

        // Süßes kleines Hüpfen & Umschauen auf dem Ast
        hopTimer -= dt;
        if (hopTimer <= 0) {
          hopTimer = randRange(rng, 0.9, 2.4);
          hopProgress = 0;
          root.rotation.y += randRange(rng, -1.1, 1.1);
        }
        if (hopProgress >= 0) {
          hopProgress += dt * 4.5;
          if (hopProgress >= 1) {
            hopProgress = -1;
            birdVisual.position.y = 0;
          } else {
            birdVisual.position.y = Math.sin(hopProgress * Math.PI) * 0.1;
          }
        }

        waitTimer -= dt;
        if (waitTimer <= 0) {
          waitTimer = randRange(rng, 2.0, 5.2);
          startFlightToNextBranch(sceneCtx.getSkeleton());
        }
      } else {
        // Flug entlang quadratischer 3D-Bézierkurve mit schnellem Flügelschlag
        prevPos.copy(root.position);
        flightT += dt / flightDuration;

        if (flightT >= 1) {
          root.position.copy(flightEnd);
          birdVisual.position.y = 0;
          currentPerch = targetPerch;
          targetPerch = null;
          mode = 'perched';
          waitTimer = randRange(rng, 1.8, 5.0);
          return;
        }

        // Smoothstep-Beschleunigung/Landung
        const u = flightT * flightT * (3 - 2 * flightT);
        const inv = 1 - u;
        root.position.set(
          inv * inv * flightStart.x + 2 * inv * u * flightControl.x + u * u * flightEnd.x,
          inv * inv * flightStart.y + 2 * inv * u * flightControl.y + u * u * flightEnd.y,
          inv * inv * flightStart.z + 2 * inv * u * flightControl.z + u * u * flightEnd.z
        );

        // In Flugrichtung ausrichten
        lookTarget.copy(root.position).sub(prevPos);
        if (lookTarget.lengthSq() > 1e-6) {
          lookTarget.add(root.position);
          root.lookAt(lookTarget);
        }

        // Schneller, lebendiger Flügelschlag
        const flap = Math.sin(elapsed * 30 + seed) * 0.85;
        leftWingPivot.rotation.z = flap;
        rightWingPivot.rotation.z = -flap;
        birdVisual.position.y = Math.sin(elapsed * 30 + seed) * 0.02;
      }
    },
    onTreeChanged(skeleton: TreeSkeleton) {
      currentPerch = null;
      targetPerch = null;
      acquireInitialPerch(skeleton);
    },
    dispose() {
      if (currentPerch && currentPerch.occupiedBy === id) currentPerch.occupiedBy = null;
      if (targetPerch && targetPerch.occupiedBy === id) targetPerch.occupiedBy = null;
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    }
  };
}

export const SparrowPlugin: SceneObjectPlugin = {
  id: 'sparrow',
  label: 'Spatzen',
  hint: 'Auf den Baum tippen — Spatzen hüpfen auf den Ästen und fliegen selbstständig von Ast zu Ast.',
  icon: '🐦',
  category: 'animals',
  placementMode: 'tree-roam',
  movement: 'branch',
  roams: true,
  canTurn: false,

  createFromPlacement(id: string, seed: number, payload: PlacementPayload, ctx: ObjectSceneContext) {
    const skel = ctx.getSkeleton();
    const perch =
      payload.perchPoint !== undefined
        ? payload.perchPoint
        : skel && skel.perchPoints.length > 0
          ? skel.perchPoints[seed % skel.perchPoints.length]
          : null;
    if (!perch) return null;

    const data: SerializedSparrowData = {
      x: perch.position.x,
      y: perch.position.y,
      z: perch.position.z,
      colorVariant: seed % 4
    };
    return buildSparrowInstance(id, seed, data, ctx);
  },

  createFromData(id: string, seed: number, data: Record<string, unknown>, ctx: ObjectSceneContext) {
    const sparrowData: SerializedSparrowData = {
      x: Number(data.x ?? 0),
      y: Number(data.y ?? 4),
      z: Number(data.z ?? 0),
      colorVariant: Number(data.colorVariant ?? 0),
      scale: readScale(data)
    };
    return buildSparrowInstance(id, seed, sparrowData, ctx);
  }
};
