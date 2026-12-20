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

interface SerializedSquirrelData {
  x: number;
  y: number;
  z: number;
  furVariant: number;
  scale?: number;
}

function buildSquirrelInstance(
  id: string,
  seed: number,
  squirrelData: SerializedSquirrelData,
  ctx: ObjectSceneContext
): PlacedObjectInstance {
  const rng = createRng(seed);
  const root = new THREE.Group();
  root.name = id;
  root.position.set(squirrelData.x, squirrelData.y, squirrelData.z);
  root.scale.setScalar(squirrelData.scale ?? 1);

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

  const furColors = [0xb85224, 0xc9642c, 0x9c4221, 0xa8552a];
  const furMat = trackM(
    new THREE.MeshStandardMaterial({
      color: furColors[squirrelData.furVariant % furColors.length],
      roughness: 0.86,
      metalness: 0.02
    })
  );
  const tailTipMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0xd47a3c, roughness: 0.9 })
  );
  const bellyMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0xf0e1cc, roughness: 0.92 })
  );
  const darkMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0x161214, roughness: 0.25 })
  );
  const acornMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0x6b4426, roughness: 0.72 })
  );
  const acornCapMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0x452b17, roughness: 0.9 })
  );

  // Hauptkörper-Gruppe (für flitzende Hüpf-Haltung)
  const visual = new THREE.Group();
  visual.scale.setScalar(0.9);
  root.add(visual);

  // Runder, leicht aufgerichteter Eichhörnchen-Körper
  const body = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.14, 14, 12)), furMat);
  body.scale.set(0.84, 1.15, 1.18);
  body.position.set(0, 0.16, 0);
  body.rotation.x = -0.25;
  body.castShadow = true;
  visual.add(body);

  // Heller Bauch
  const belly = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.105, 10, 10)), bellyMat);
  belly.scale.set(0.78, 1.05, 0.7);
  belly.position.set(0, 0.15, 0.095);
  visual.add(belly);

  // Hinterbeine & Füßchen
  const legGeom = trackG(new THREE.SphereGeometry(0.068, 10, 8));
  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(legGeom, furMat);
    leg.scale.set(0.72, 1.0, 1.25);
    leg.position.set(side * 0.095, 0.07, -0.02);
    visual.add(leg);
  }

  // Vorderpfoten (halten eine kleine Eichel!)
  const pawGroup = new THREE.Group();
  pawGroup.position.set(0, 0.19, 0.14);
  visual.add(pawGroup);

  const pawGeom = trackG(new THREE.SphereGeometry(0.032, 8, 8));
  for (const side of [-1, 1]) {
    const paw = new THREE.Mesh(pawGeom, furMat);
    paw.scale.set(0.8, 0.8, 1.3);
    paw.position.set(side * 0.048, 0, 0.02);
    pawGroup.add(paw);
  }

  // Mini-Eichel zwischen den Pfoten
  const acorn = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.036, 8, 8)), acornMat);
  acorn.scale.set(0.85, 1.15, 0.85);
  acorn.position.set(0, 0.01, 0.045);
  pawGroup.add(acorn);
  const acornCap = new THREE.Mesh(
    trackG(new THREE.SphereGeometry(0.038, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.5)),
    acornCapMat
  );
  acornCap.position.set(0, 0.022, 0.045);
  pawGroup.add(acornCap);

  // Beweglicher Kopf
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.31, 0.11);
  visual.add(headGroup);

  const head = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.105, 14, 12)), furMat);
  head.scale.set(0.95, 0.92, 1.15);
  head.castShadow = true;
  headGroup.add(head);

  const snout = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.055, 10, 8)), furMat);
  snout.scale.set(0.9, 0.78, 1.15);
  snout.position.set(0, -0.02, 0.1);
  headGroup.add(snout);

  const nose = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.02, 8, 6)), darkMat);
  nose.position.set(0, -0.008, 0.158);
  headGroup.add(nose);

  // Knopfaugen
  const eyeGeom = trackG(new THREE.SphereGeometry(0.022, 8, 8));
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeom, darkMat);
    eye.position.set(side * 0.072, 0.026, 0.075);
    headGroup.add(eye);
  }

  // Charakteristische spitze Pinselohren
  const earGeom = trackG(new THREE.ConeGeometry(0.038, 0.11, 5));
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(earGeom, furMat);
    ear.position.set(side * 0.068, 0.11, -0.02);
    ear.rotation.z = side * -0.22;
    ear.rotation.x = -0.15;
    headGroup.add(ear);
  }

  // Ikonischer großer, buschiger, S-geschwungener Eichhörnchen-Schwanz!
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.12, -0.13);
  visual.add(tailPivot);

  const tailPuffs = [
    { pos: [0, 0.04, -0.05], r: 0.075, mat: furMat },
    { pos: [0, 0.13, -0.11], r: 0.095, mat: furMat },
    { pos: [0, 0.25, -0.14], r: 0.115, mat: furMat },
    { pos: [0, 0.37, -0.11], r: 0.12, mat: tailTipMat },
    { pos: [0, 0.46, -0.04], r: 0.105, mat: tailTipMat },
    { pos: [0, 0.49, 0.04], r: 0.078, mat: tailTipMat }
  ];
  for (const p of tailPuffs) {
    const puff = new THREE.Mesh(trackG(new THREE.SphereGeometry(p.r, 10, 8)), p.mat);
    puff.position.set(p.pos[0], p.pos[1], p.pos[2]);
    puff.scale.set(0.95, 1.05, 1.05);
    puff.castShadow = true;
    tailPivot.add(puff);
  }

  // Verhalten: Knabbern, Schwanz-Wippen, Umschauen, Äste entlanglaufen UND von Ast zu Ast hüpfen!
  let mode: 'perched' | 'running' | 'scampering' = 'perched';
  let currentPerch: PerchPoint | null = null;
  let targetPerch: PerchPoint | null = null;
  let currentSegmentId: number | null = null;
  let restTimer = randRange(rng, 2.0, 4.8);
  let lookTimer = randRange(rng, 1.0, 2.6);
  let targetHeadYaw = 0;
  let targetHeadPitch = 0;
  let isNibbling = false;

  // Laufpfad entlang verbundener 3D-Astsegmente
  let runCurve: THREE.CatmullRomCurve3 | null = null;
  let runT = 0;
  let runDuration = 1.2;

  // Sprungbahn zwischen Ästen
  const jumpStart = new THREE.Vector3();
  const jumpCtrl = new THREE.Vector3();
  const jumpEnd = new THREE.Vector3();
  let jumpT = 0;
  let jumpDuration = 0.75;
  const prevPos = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const tailPhase = rng() * Math.PI * 2;

  const acquireInitialPerch = (skeleton: TreeSkeleton | null) => {
    if (!skeleton || skeleton.perchPoints.length === 0) return;
    let best: PerchPoint | null = null;
    let bestD = Infinity;
    for (const p of skeleton.perchPoints) {
      if (p.occupiedBy && p.occupiedBy !== id) continue;
      const d = p.position.distanceToSquared(root.position);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (!best) best = skeleton.perchPoints[Math.floor(rng() * skeleton.perchPoints.length)];
    currentPerch = best;
    currentSegmentId = best.segmentId;
    best.occupiedBy = id;
    root.position.copy(best.position);
    mode = 'perched';
  };

  acquireInitialPerch(ctx.getSkeleton());

  /**
   * Baut einen zusammenhängenden 3D-Laufpfad über 2–4 verbundene Astsegmente auf der Rindenoberseite.
   */
  const startRunningAlongBranches = (skeleton: TreeSkeleton | null): boolean => {
    if (!skeleton || skeleton.segments.length < 3) return false;

    const walkable = skeleton.segments.filter((s) => !s.isTrunk && s.end.y > 1.3);
    if (walkable.length < 2) return false;

    // Startsegment nahe der aktuellen Position finden
    let curSeg =
      walkable.find((s) => s.id === currentSegmentId) ??
      walkable.reduce((best, s) => {
        const dBest = best.start.clone().lerp(best.end, 0.5).distanceToSquared(root.position);
        const dCur = s.start.clone().lerp(s.end, 0.5).distanceToSquared(root.position);
        return dCur < dBest ? s : best;
      }, walkable[0]);

    const visited = new Set<number>([curSeg.id]);
    const waypoints: THREE.Vector3[] = [root.position.clone()];

    // Richtung auf dem ersten Segment wählen (zum weiter entfernten Ende laufen)
    const dStart = root.position.distanceToSquared(curSeg.start);
    const dEnd = root.position.distanceToSquared(curSeg.end);
    let curJoint = dEnd >= dStart ? curSeg.end : curSeg.start;
    let curRadius = dEnd >= dStart ? curSeg.radiusEnd : curSeg.radiusStart;
    waypoints.push(curJoint.clone().add(new THREE.Vector3(0, curRadius * 0.96, 0)));

    const maxHops = 2 + Math.floor(rng() * 3); // 2 bis 4 Astsegmente am Stück flitzen
    for (let step = 0; step < maxHops; step++) {
      const neighbors: Array<{ seg: (typeof walkable)[number]; nextJoint: THREE.Vector3; nextR: number }> = [];
      for (const cand of walkable) {
        if (visited.has(cand.id)) continue;
        if (cand.start.distanceToSquared(curJoint) < 0.08) {
          neighbors.push({ seg: cand, nextJoint: cand.end, nextR: cand.radiusEnd });
        } else if (cand.end.distanceToSquared(curJoint) < 0.08) {
          neighbors.push({ seg: cand, nextJoint: cand.start, nextR: cand.radiusStart });
        }
      }
      if (neighbors.length === 0) break;

      const pick = neighbors[Math.floor(rng() * neighbors.length)];
      visited.add(pick.seg.id);
      curSeg = pick.seg;
      curJoint = pick.nextJoint;
      curRadius = pick.nextR;
      waypoints.push(curJoint.clone().add(new THREE.Vector3(0, curRadius * 0.96, 0)));
    }

    if (waypoints.length < 2) return false;
    const curve = new THREE.CatmullRomCurve3(waypoints);
    const totalLen = curve.getLength();
    if (totalLen < 0.45) return false;

    if (currentPerch && currentPerch.occupiedBy === id) {
      currentPerch.occupiedBy = null;
    }
    currentPerch = null;
    targetPerch = null;
    currentSegmentId = curSeg.id;

    runCurve = curve;
    runT = 0;
    runDuration = THREE.MathUtils.clamp(totalLen / 2.25, 0.55, 2.6);
    mode = 'running';
    return true;
  };

  const scamperToNearbyBranch = (skeleton: TreeSkeleton | null) => {
    if (!skeleton || skeleton.perchPoints.length < 2) return;
    // Bevorzugt nahe Nachbar-Astpunkte (Eichhörnchen springen flitzig von Ast zu Ast, fliegen nicht hoch)
    const candidates = skeleton.perchPoints
      .filter((p) => p !== currentPerch && (p.occupiedBy === null || p.occupiedBy === id))
      .map((p) => ({ perch: p, dist: p.position.distanceTo(root.position) }))
      .sort((a, b) => a.dist - b.dist);

    if (candidates.length === 0) return;
    const pool = candidates.slice(0, Math.min(5, candidates.length));
    const chosen = pool[Math.floor(rng() * pool.length)].perch;

    if (currentPerch && currentPerch.occupiedBy === id) currentPerch.occupiedBy = null;
    chosen.occupiedBy = id;
    targetPerch = chosen;
    currentSegmentId = chosen.segmentId;

    jumpStart.copy(root.position);
    jumpEnd.copy(chosen.position);
    const dist = jumpStart.distanceTo(jumpEnd);

    jumpCtrl.copy(jumpStart).lerp(jumpEnd, 0.5);
    jumpCtrl.y += Math.max(0.45, Math.min(1.4, dist * 0.32));

    jumpDuration = THREE.MathUtils.clamp(0.48 + dist * 0.22, 0.5, 1.45);
    jumpT = 0;
    mode = 'scampering';
  };

  return {
    id,
    pluginId: 'squirrel',
    seed,
    object3D: root,
    anchorPosition: root.position,
    data: squirrelData as unknown as Record<string, unknown>,
    update(dt: number, elapsed: number, sceneCtx: ObjectSceneContext) {
      if (mode === 'perched') {
        visual.rotation.x = THREE.MathUtils.lerp(visual.rotation.x, 0, 10 * dt);
        visual.position.y = THREE.MathUtils.lerp(visual.position.y, 0, 12 * dt);

        // Charakteristisches zuckendes Schwanz-Wippen
        const flick =
          Math.sin(elapsed * 3.4 + tailPhase) * 0.14 +
          Math.pow(Math.max(0, Math.sin(elapsed * 1.1 + tailPhase)), 6) * 0.35;
        tailPivot.rotation.x = -0.1 + flick;
        tailPivot.rotation.z = Math.sin(elapsed * 2.1 + tailPhase) * 0.08;

        // Kopf neugierig drehen oder fleißig an der Eichel knabbern
        lookTimer -= dt;
        if (lookTimer <= 0) {
          lookTimer = randRange(rng, 1.3, 3.2);
          isNibbling = rng() > 0.52;
          targetHeadYaw = isNibbling ? 0 : randRange(rng, -0.85, 0.85);
          targetHeadPitch = isNibbling ? 0.32 : randRange(rng, -0.18, 0.16);
        }

        const k = 1 - Math.exp(-6.5 * dt);
        headGroup.rotation.y = THREE.MathUtils.lerp(headGroup.rotation.y, targetHeadYaw, k);
        headGroup.rotation.x = THREE.MathUtils.lerp(
          headGroup.rotation.x,
          targetHeadPitch + (isNibbling ? Math.sin(elapsed * 22) * 0.06 : 0),
          k
        );
        pawGroup.position.y = 0.19 + (isNibbling ? Math.sin(elapsed * 22) * 0.015 : 0);

        restTimer -= dt;
        if (restTimer <= 0) {
          restTimer = randRange(rng, 2.2, 5.2);
          const skel = sceneCtx.getSkeleton();
          // In ~60 % der Fälle flitzt das Eichhörnchen direkt die Äste entlang, sonst hüpft es zum Nachbarast!
          const didRun = rng() < 0.62 ? startRunningAlongBranches(skel) : false;
          if (!didRun) {
            scamperToNearbyBranch(skel);
          }
        }
      } else if (mode === 'running' && runCurve) {
        // Schnelles, flitziges Trippeln direkt auf den 3D-Ästen entlang!
        prevPos.copy(root.position);
        runT += dt / runDuration;

        if (runT >= 1) {
          root.position.copy(runCurve.getPoint(1));
          visual.position.y = 0;
          runCurve = null;
          mode = 'perched';
          restTimer = randRange(rng, 1.8, 4.6);
          return;
        }

        const smoothU = runT * runT * (3 - 2 * runT);
        root.position.copy(runCurve.getPoint(smoothU));

        lookTarget.copy(root.position).sub(prevPos);
        if (lookTarget.lengthSq() > 1e-6) {
          lookTarget.add(root.position);
          root.lookAt(lookTarget);
        }

        // Flinker Galopp-Trippelschritt + waagerecht ausgestreckter Balance-Schwanz
        visual.rotation.x = 0.32;
        visual.position.y = Math.abs(Math.sin(elapsed * 22 + tailPhase)) * 0.055;
        tailPivot.rotation.x = -0.68 + Math.sin(elapsed * 22 + tailPhase) * 0.12;
        tailPivot.rotation.z = Math.cos(elapsed * 11 + tailPhase) * 0.08;
        headGroup.rotation.set(-0.18, 0, 0);
      } else {
        // Flinker Sprung / Hüpfen zum Nachbarast
        prevPos.copy(root.position);
        jumpT += dt / jumpDuration;
        if (jumpT >= 1) {
          root.position.copy(jumpEnd);
          visual.position.y = 0;
          currentPerch = targetPerch;
          targetPerch = null;
          mode = 'perched';
          restTimer = randRange(rng, 2.2, 5.2);
          return;
        }

        const u = jumpT;
        const inv = 1 - u;
        root.position.set(
          inv * inv * jumpStart.x + 2 * inv * u * jumpCtrl.x + u * u * jumpEnd.x,
          inv * inv * jumpStart.y + 2 * inv * u * jumpCtrl.y + u * u * jumpEnd.y,
          inv * inv * jumpStart.z + 2 * inv * u * jumpCtrl.z + u * u * jumpEnd.z
        );

        lookTarget.copy(root.position).sub(prevPos);
        if (lookTarget.lengthSq() > 1e-6) {
          lookTarget.add(root.position);
          root.lookAt(lookTarget);
        }
        visual.rotation.x = 0.42;
        tailPivot.rotation.x = -0.75 + Math.sin(elapsed * 18) * 0.12;
        headGroup.rotation.set(-0.2, 0, 0);
      }
    },
    onTreeChanged(skeleton: TreeSkeleton) {
      currentPerch = null;
      targetPerch = null;
      runCurve = null;
      currentSegmentId = null;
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

export const SquirrelPlugin: SceneObjectPlugin = {
  id: 'squirrel',
  label: 'Eichhörnchen',
  hint: 'Auf einen Ast tippen — das Eichhörnchen knabbert, wippt mit dem Schwanz und flitzt von Ast zu Ast.',
  icon: '🐿️',
  category: 'animals',
  placementMode: 'branch-perch',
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

    const data: SerializedSquirrelData = {
      x: perch.position.x,
      y: perch.position.y,
      z: perch.position.z,
      furVariant: seed % 4
    };
    return buildSquirrelInstance(id, seed, data, ctx);
  },

  createFromData(id: string, seed: number, data: Record<string, unknown>, ctx: ObjectSceneContext) {
    const sqData: SerializedSquirrelData = {
      x: Number(data.x ?? 0),
      y: Number(data.y ?? 3.5),
      z: Number(data.z ?? 0),
      furVariant: Number(data.furVariant ?? 0),
      scale: readScale(data)
    };
    return buildSquirrelInstance(id, seed, sqData, ctx);
  }
};
