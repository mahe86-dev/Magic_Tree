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

interface SerializedOwlData {
  x: number;
  y: number;
  z: number;
  facingY: number;
  scale: number;
}

function buildOwlInstance(
  id: string,
  seed: number,
  owlData: SerializedOwlData,
  ctx: ObjectSceneContext
): PlacedObjectInstance {
  const rng = createRng(seed);
  const root = new THREE.Group();
  root.name = id;
  root.position.set(owlData.x, owlData.y, owlData.z);
  root.rotation.y = owlData.facingY;
  root.scale.setScalar(owlData.scale);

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

  const featherBrown = trackM(
    new THREE.MeshStandardMaterial({ color: 0x6b4e3d, roughness: 0.88, metalness: 0.02 })
  );
  const featherLight = trackM(
    new THREE.MeshStandardMaterial({ color: 0xcab69c, roughness: 0.9, metalness: 0.0 })
  );
  const featherDark = trackM(
    new THREE.MeshStandardMaterial({ color: 0x453126, roughness: 0.88, metalness: 0.02 })
  );
  const beakMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0xe6a83a, roughness: 0.55, metalness: 0.05 })
  );
  const eyeGlowMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xffd24c,
      emissive: new THREE.Color(0xffb82e),
      emissiveIntensity: 1.15,
      roughness: 0.2
    })
  );
  const pupilMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0x100d14, roughness: 0.15, metalness: 0.1 })
  );
  const lidMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0x5c4234, roughness: 0.88 })
  );

  // Körper-Gruppe (für sanftes Atmen)
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const torso = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.24, 16, 14)), featherBrown);
  torso.scale.set(0.95, 1.28, 0.88);
  torso.position.y = 0.29;
  torso.castShadow = true;
  bodyGroup.add(torso);

  // Heller Brustbauch
  const belly = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.18, 14, 12)), featherLight);
  belly.scale.set(0.9, 1.15, 0.55);
  belly.position.set(0, 0.26, 0.13);
  bodyGroup.add(belly);

  // Angelegte Flügel links & rechts
  const wingGeom = trackG(new THREE.SphereGeometry(0.16, 12, 10));
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(wingGeom, featherDark);
    wing.scale.set(0.42, 1.38, 0.85);
    wing.position.set(side * 0.21, 0.28, -0.02);
    wing.rotation.z = side * -0.14;
    wing.castShadow = true;
    bodyGroup.add(wing);
  }

  // Schwanzfedern hinten
  const tail = new THREE.Mesh(trackG(new THREE.ConeGeometry(0.11, 0.28, 5)), featherDark);
  tail.rotation.x = Math.PI + 0.42;
  tail.position.set(0, 0.1, -0.2);
  bodyGroup.add(tail);

  // Kleine Krallen am Ast
  const footGeom = trackG(new THREE.SphereGeometry(0.042, 8, 8));
  for (const side of [-1, 1]) {
    const foot = new THREE.Mesh(footGeom, beakMat);
    foot.scale.set(0.9, 0.55, 1.4);
    foot.position.set(side * 0.085, 0.02, 0.06);
    bodyGroup.add(foot);
  }

  // Separater drehbarer Kopf!
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.56, 0.02);
  bodyGroup.add(headGroup);

  const head = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.185, 16, 14)), featherBrown);
  head.scale.set(1.06, 0.94, 0.96);
  head.castShadow = true;
  headGroup.add(head);

  // Gesichtsschleier
  const faceDisc = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.145, 12, 10)), featherLight);
  faceDisc.scale.set(1.05, 0.88, 0.42);
  faceDisc.position.set(0, -0.01, 0.13);
  headGroup.add(faceDisc);

  // Federbüschel / Eulen-Ohren
  const tuftGeom = trackG(new THREE.ConeGeometry(0.055, 0.16, 5));
  for (const side of [-1, 1]) {
    const tuft = new THREE.Mesh(tuftGeom, featherDark);
    tuft.position.set(side * 0.125, 0.15, 0.02);
    tuft.rotation.z = side * -0.45;
    tuft.rotation.x = 0.12;
    headGroup.add(tuft);
  }

  // Schnabel
  const beak = new THREE.Mesh(trackG(new THREE.ConeGeometry(0.042, 0.11, 5)), beakMat);
  beak.rotation.x = Math.PI * 0.58;
  beak.position.set(0, -0.025, 0.2);
  headGroup.add(beak);

  // Große ausdrucksstarke Augen mit animierten Augenlidern (auf & zu!)
  const eyeGeom = trackG(new THREE.SphereGeometry(0.055, 12, 10));
  const pupilGeom = trackG(new THREE.SphereGeometry(0.028, 10, 8));
  const upperLidGeom = trackG(new THREE.SphereGeometry(0.061, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.52));
  const lowerLidGeom = trackG(
    new THREE.SphereGeometry(0.061, 12, 8, 0, Math.PI * 2, Math.PI * 0.48, Math.PI * 0.52)
  );

  const upperLids: THREE.Mesh[] = [];
  const lowerLids: THREE.Mesh[] = [];

  for (const side of [-1, 1]) {
    const eyePivot = new THREE.Group();
    eyePivot.position.set(side * 0.072, 0.025, 0.152);
    headGroup.add(eyePivot);

    const eyeball = new THREE.Mesh(eyeGeom, eyeGlowMat);
    eyePivot.add(eyeball);

    const pupil = new THREE.Mesh(pupilGeom, pupilMat);
    pupil.position.set(0, 0, 0.036);
    eyePivot.add(pupil);

    // Lider rotieren über den Augapfel: offen = zurückgeklappt, zu = 0 rad
    const uLid = new THREE.Mesh(upperLidGeom, lidMat);
    uLid.rotation.x = -1.15;
    eyePivot.add(uLid);
    upperLids.push(uLid);

    const lLid = new THREE.Mesh(lowerLidGeom, lidMat);
    lLid.rotation.x = 1.15;
    eyePivot.add(lLid);
    lowerLids.push(lLid);
  }

  // Animationszustand: Blinzeln + neugieriges Kopf-Drehen & leichtes Neigen
  let blinkTimer = randRange(rng, 1.8, 4.5);
  let blinkProgress = -1; // >= 0 während eines Blinzelns
  let blinkDuration = 0.24;
  let doubleBlinkQueued = false;

  let lookTimer = randRange(rng, 1.5, 4.0);
  let targetHeadYaw = 0;
  let targetHeadRoll = 0;
  let targetHeadPitch = 0;
  const breathPhase = rng() * Math.PI * 2;

  // Nächstgelegenen freien Ast belegen, damit kein anderes Tier in der Eule landet
  const claimNearestPerch = (skeleton: TreeSkeleton | null) => {
    if (!skeleton || skeleton.perchPoints.length === 0) return;
    const free = skeleton.perchPoints.filter((p) => p.occupiedBy === null || p.occupiedBy === id);
    let best: PerchPoint | null = null;
    let bestD = Infinity;
    for (const p of free.length > 0 ? free : skeleton.perchPoints) {
      const d = p.position.distanceToSquared(root.position);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (best) {
      best.occupiedBy = id;
      root.position.copy(best.position);
      owlData.x = best.position.x;
      owlData.y = best.position.y;
      owlData.z = best.position.z;
    }
  };

  claimNearestPerch(ctx.getSkeleton());

  return {
    id,
    pluginId: 'owl',
    seed,
    object3D: root,
    anchorPosition: root.position,
    data: owlData as unknown as Record<string, unknown>,
    update(dt: number, elapsed: number, sceneCtx: ObjectSceneContext) {
      // 1. Augen-Leuchten bei Nacht etwas magischer
      eyeGlowMat.emissiveIntensity = sceneCtx.isNight() ? 1.35 : 0.45;

      // 2. Sanftes Atmen / leichtes Wiegen im Wind
      const breath = Math.sin(elapsed * 2.1 + breathPhase);
      bodyGroup.scale.set(1 + breath * 0.02, 1 - breath * 0.015, 1 + breath * 0.02);
      root.rotation.z = Math.sin(elapsed * 1.4 + breathPhase) * 0.025 * (0.4 + sceneCtx.wind.strength);

      // 3. Blinzeln (Augen auf und zu)
      if (blinkProgress < 0) {
        blinkTimer -= dt;
        if (blinkTimer <= 0) {
          blinkProgress = 0;
          blinkDuration = randRange(rng, 0.2, 0.34);
          doubleBlinkQueued = rng() > 0.72;
        }
      } else {
        blinkProgress += dt / blinkDuration;
        if (blinkProgress >= 1) {
          blinkProgress = -1;
          if (doubleBlinkQueued) {
            doubleBlinkQueued = false;
            blinkTimer = 0.14;
          } else {
            blinkTimer = randRange(rng, 2.4, 5.8);
          }
        }
      }

      // 0 = ganz offen, 1 = ganz geschlossen
      const closeFactor =
        blinkProgress >= 0 ? Math.sin(Math.min(1, blinkProgress) * Math.PI) : 0;
      const upperRot = THREE.MathUtils.lerp(-1.18, 0.08, closeFactor);
      const lowerRot = THREE.MathUtils.lerp(1.18, -0.05, closeFactor);
      for (const lid of upperLids) lid.rotation.x = upperRot;
      for (const lid of lowerLids) lid.rotation.x = lowerRot;

      // 4. Neugieriges Kopf-Drehen & Neigen
      lookTimer -= dt;
      if (lookTimer <= 0) {
        lookTimer = randRange(rng, 2.2, 5.2);
        targetHeadYaw = randRange(rng, -0.95, 0.95);
        targetHeadRoll = randRange(rng, -0.24, 0.24);
        targetHeadPitch = randRange(rng, -0.14, 0.18);
      }

      const k = 1 - Math.exp(-3.4 * dt);
      headGroup.rotation.y = THREE.MathUtils.lerp(headGroup.rotation.y, targetHeadYaw, k);
      headGroup.rotation.z = THREE.MathUtils.lerp(headGroup.rotation.z, targetHeadRoll, k);
      headGroup.rotation.x = THREE.MathUtils.lerp(headGroup.rotation.x, targetHeadPitch, k);
    },
    onTreeChanged(skeleton: TreeSkeleton) {
      claimNearestPerch(skeleton);
    },
    dispose() {
      const skel = ctx.getSkeleton();
      if (skel) {
        for (const p of skel.perchPoints) {
          if (p.occupiedBy === id) p.occupiedBy = null;
        }
      }
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    }
  };
}

export const OwlPlugin: SceneObjectPlugin = {
  id: 'owl',
  label: 'Eule',
  hint: 'Auf einen Ast tippen — die Eule setzt sich darauf, blinzelt und dreht neugierig den Kopf.',
  icon: '🦉',
  category: 'animals',
  placementMode: 'branch-perch',
  movement: 'branch',
  roams: true,
  canTurn: true,

  createFromPlacement(id: string, seed: number, payload: PlacementPayload, ctx: ObjectSceneContext) {
    const perch = payload.perchPoint;
    if (!perch) return null;

    // Eule schaut freundlich leicht nach außen vom Baum weg
    const facingY = Math.atan2(perch.position.x, perch.position.z + 2.5);
    const data: SerializedOwlData = {
      x: perch.position.x,
      y: perch.position.y,
      z: perch.position.z,
      facingY,
      scale: 0.92
    };
    return buildOwlInstance(id, seed, data, ctx);
  },

  createFromData(id: string, seed: number, data: Record<string, unknown>, ctx: ObjectSceneContext) {
    const owlData: SerializedOwlData = {
      x: Number(data.x ?? 0),
      y: Number(data.y ?? 4),
      z: Number(data.z ?? 0),
      facingY: Number(data.facingY ?? 0),
      scale: readScale(data) ?? 0.92
    };
    return buildOwlInstance(id, seed, owlData, ctx);
  }
};
