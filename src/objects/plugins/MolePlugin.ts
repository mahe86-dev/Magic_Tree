import * as THREE from 'three';
import { applyTopSnowShader, type SnowUniform } from '../../environment/snowShader';
import { createRng, randRange } from '../../utils/rng';
import { getHeightOnStroke } from '../groundFollow';
import { readScale } from '../objectPose';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';

interface SerializedMoleData {
  x: number;
  y: number;
  z: number;
  facingY: number;
  scale?: number;
  moundRadius: number;
}

/**
 * Erzeugt eine prozedurale, krümelige Walderde-Textur für den Maulwurfshügel.
 */
function createMolehillSoilTexture(seed: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rng = createRng(seed + 823);
  ctx.fillStyle = '#4a3322';
  ctx.fillRect(0, 0, size, size);

  const soilTones = ['#362417', '#5c402b', '#6d4e35', '#2c1c12'];
  for (let i = 0; i < 420; i++) {
    ctx.fillStyle = soilTones[Math.floor(rng() * soilTones.length)];
    ctx.globalAlpha = randRange(rng, 0.25, 0.72);
    const r = randRange(rng, 1.0, 3.6);
    ctx.beginPath();
    ctx.arc(rng() * size, rng() * size, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Formt ein krümeliges, organisches Erdhügelchen mit einer echten kleinen Öffnung oben
 * und tiefem Bodensockel (kein schwebender Schatten an Hängen).
 */
function createMolehillGeometry(radius: number, height: number, seed: number): THREE.BufferGeometry {
  // Offener Kegelstumpf mit feiner Unterteilung für krümelige Erdhügel-Kontur
  const radialSegs = 22;
  const heightSegs = 8;
  const geom = new THREE.CylinderGeometry(radius * 0.34, radius, height + 0.16, radialSegs, heightSegs, true);
  // Basis leicht unter y=0 versenken (-0.16), Oberkante bei +height
  geom.translate(0, (height - 0.16) * 0.5, 0);

  const pos = geom.attributes.position;
  const p1 = (seed % 733) * 0.19;
  const p2 = ((seed * 29) % 691) * 0.23;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const t = THREE.MathUtils.clamp((y + 0.16) / (height + 0.16), 0, 1);
    const ang = Math.atan2(z, x);
    const dist = Math.hypot(x, z);

    // Sanft gerundete Hügel-Glockenform statt spitzem Kegel
    const domeCurve = Math.pow(1 - t * 0.72, 0.68);
    const targetR = THREE.MathUtils.lerp(radius * 0.34, radius * 1.04, domeCurve);

    // Organische Krümel-Welligkeit
    const clod =
      1 +
      Math.sin(ang * 5 + p1 + t * 4.5) * 0.08 +
      Math.cos(ang * 9 - p2 + t * 6.0) * 0.05;

    const scaleR = dist > 0.0001 ? (targetR * clod) / dist : 1;
    x *= scaleR;
    z *= scaleR;

    // Rand um das Loch leicht unregelmäßig krümeln
    if (t > 0.88) {
      y += Math.sin(ang * 6 + p2) * 0.018;
    }

    pos.setXYZ(i, x, y, z);
  }

  geom.computeVertexNormals();
  return geom;
}

function buildMoleInstance(
  id: string,
  pluginId: string,
  seed: number,
  moleData: SerializedMoleData,
  snowUniform?: SnowUniform
): PlacedObjectInstance {
  const rng = createRng(seed);
  const root = new THREE.Group();
  root.name = id;
  root.position.set(moleData.x, moleData.y, moleData.z);
  root.rotation.y = moleData.facingY;
  root.scale.setScalar(moleData.scale ?? 1);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const trackG = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackM = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const moundR = moleData.moundRadius;
  const moundH = moundR * 0.62;

  // 1. Erdhügelchen + dunkle Tunnel-Öffnung + verstreute Erdkrümel (bekommen im Winter Schnee!)
  const soilTex = createMolehillSoilTexture(seed);
  if (soilTex) textures.push(soilTex);

  const soilMat = trackM(
    new THREE.MeshStandardMaterial({
      ...(soilTex ? { map: soilTex } : {}),
      color: soilTex ? 0xffffff : 0x4b3423,
      roughness: 0.96,
      metalness: 0.0,
      flatShading: true,
      side: THREE.DoubleSide
    })
  );
  applyTopSnowShader(soilMat, snowUniform, {
    maxCover: 0.85,
    minSlopeY: 0.25,
    maxSlopeY: 0.78,
    cacheTag: 'molehill_soil_snow'
  });

  const moundMesh = new THREE.Mesh(
    trackG(createMolehillGeometry(moundR, moundH, seed)),
    soilMat
  );
  moundMesh.castShadow = true;
  moundMesh.receiveShadow = true;
  root.add(moundMesh);

  // Tiefdunkle Tunnel-Innenwand & Boden der Öffnung, damit das Loch echt wirkt
  const holeMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0x120b07,
      roughness: 1.0,
      metalness: 0.0
    })
  );
  const holeInterior = new THREE.Mesh(
    trackG(new THREE.CylinderGeometry(moundR * 0.34, moundR * 0.3, moundH * 0.72, 14, 1, true)),
    trackM(
      new THREE.MeshStandardMaterial({
        color: 0x160e09,
        roughness: 1.0,
        side: THREE.BackSide
      })
    )
  );
  holeInterior.position.y = moundH * 0.62;
  root.add(holeInterior);

  const holeFloor = new THREE.Mesh(trackG(new THREE.CircleGeometry(moundR * 0.33, 14)), holeMat);
  holeFloor.rotation.x = -Math.PI / 2;
  holeFloor.position.y = moundH * 0.28;
  root.add(holeFloor);

  // Krümelige Erdbrocken rund um den Hügel & am Rand der Öffnung (wackeln leicht beim Buddeln!)
  const clodGeom = trackG(new THREE.DodecahedronGeometry(0.052, 0));
  const rimClods: Array<{ mesh: THREE.Mesh; baseY: number; phase: number }> = [];

  for (let i = 0; i < 9; i++) {
    const ang = (i / 9) * Math.PI * 2 + randRange(rng, -0.25, 0.25);
    const isRim = i < 4;
    const dist = isRim ? moundR * randRange(rng, 0.42, 0.54) : moundR * randRange(rng, 0.86, 1.15);
    const cy = isRim ? moundH * randRange(rng, 0.76, 0.92) : randRange(rng, 0.015, 0.045);

    const clod = new THREE.Mesh(clodGeom, soilMat);
    clod.position.set(Math.cos(ang) * dist, cy, Math.sin(ang) * dist);
    const s = isRim ? randRange(rng, 0.65, 1.05) : randRange(rng, 0.7, 1.35);
    clod.scale.set(s * randRange(rng, 0.85, 1.25), s * randRange(rng, 0.6, 0.95), s);
    clod.rotation.set(rng() * 3, rng() * 3, rng() * 3);
    clod.castShadow = true;
    clod.receiveShadow = true;
    root.add(clod);

    if (isRim) {
      rimClods.push({ mesh: clod, baseY: cy, phase: rng() * Math.PI * 2 });
    }
  }

  // 2. Der lustige, putzige Maulwurf (samtschwarzes Fell, rosa Stupsnäschen & große Buddelpfoten!)
  const moleFurMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0x2a272f,
      roughness: 0.88,
      metalness: 0.04
    })
  );
  const moleBellyMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0x45404c,
      roughness: 0.92,
      metalness: 0.02
    })
  );
  const muzzleMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xe6b5b4,
      roughness: 0.82,
      metalness: 0.0
    })
  );
  const pinkNoseMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xf47f97,
      roughness: 0.35,
      metalness: 0.05
    })
  );
  const pawMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xe2a8a6,
      roughness: 0.78,
      metalness: 0.0
    })
  );
  const clawMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xf2e8d8,
      roughness: 0.65,
      metalness: 0.02
    })
  );
  const eyeMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0x110e10,
      roughness: 0.14,
      metalness: 0.15
    })
  );
  const glintMat = trackM(new THREE.MeshBasicMaterial({ color: 0xffffff }));

  // Gesamter Maulwurf-Lift (taucht flüssig aus dem Hügel auf und zwischendurch kurz wieder ab!)
  const moleLiftPivot = new THREE.Group();
  const peekHeight = moundH * 0.96;
  const hiddenHeight = moundH * 0.12;
  moleLiftPivot.position.set(0, peekHeight, 0);
  root.add(moleLiftPivot);

  const moleBodyPivot = new THREE.Group();
  moleLiftPivot.add(moleBodyPivot);

  // Rundlicher, kuscheliger Maulwurfs-Oberkörper
  const torso = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.135, 16, 12)), moleFurMat);
  torso.scale.set(1.04, 1.15, 0.98);
  torso.position.set(0, 0.02, 0);
  torso.castShadow = true;
  torso.receiveShadow = true;
  moleBodyPivot.add(torso);

  // Weicher, leicht hellerer Brustfleck
  const chest = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.095, 12, 10)), moleBellyMat);
  chest.scale.set(0.95, 1.05, 0.72);
  chest.position.set(0, 0.015, 0.08);
  moleBodyPivot.add(chest);

  // Große, lustige rosa Buddel-Schaufelpfoten (stützen sich am Rand des Erdhügels ab!)
  const armGeom = trackG(new THREE.CapsuleGeometry(0.032, 0.05, 6, 8));
  const palmGeom = trackG(new THREE.SphereGeometry(0.048, 10, 8));
  const clawGeom = trackG(new THREE.ConeGeometry(0.0095, 0.036, 5));
  const pawPivots: THREE.Group[] = [];

  for (const side of [-1, 1]) {
    const pawPivot = new THREE.Group();
    pawPivot.position.set(side * 0.125, 0.035, 0.075);
    moleBodyPivot.add(pawPivot);

    const arm = new THREE.Mesh(armGeom, moleFurMat);
    arm.rotation.z = side * 0.55;
    arm.rotation.x = 0.4;
    arm.position.set(side * 0.022, -0.015, 0.02);
    pawPivot.add(arm);

    // Typisch breite rosa Schaufelpfote nach außen/vorn
    const palm = new THREE.Mesh(palmGeom, pawMat);
    palm.scale.set(1.18, 0.45, 1.12);
    palm.position.set(side * 0.045, -0.032, 0.055);
    palm.rotation.y = side * 0.35;
    palm.rotation.x = 0.18;
    palm.castShadow = true;
    pawPivot.add(palm);

    // 4 niedliche helle Buddel-Krallen pro Schaufelpfote
    for (let c = 0; c < 4; c++) {
      const spread = (c - 1.5) * 0.019;
      const claw = new THREE.Mesh(clawGeom, clawMat);
      claw.position.set(side * 0.045 + spread, -0.038, 0.112);
      claw.rotation.x = Math.PI * 0.48;
      claw.rotation.z = -spread * 4.5;
      pawPivot.add(claw);
    }

    pawPivots.push(pawPivot);
  }

  // Beweglicher Maulwurfskopf
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.145, 0.01);
  moleBodyPivot.add(headPivot);

  const cranium = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.115, 16, 12)), moleFurMat);
  cranium.scale.set(1.04, 0.94, 1.06);
  cranium.castShadow = true;
  cranium.receiveShadow = true;
  headPivot.add(cranium);

  // Lustiger kleiner Haarschopf aus 3 weichen Fellbüscheln oben auf dem Kopf (Märchen-Charme!)
  const tuftGeom = trackG(new THREE.ConeGeometry(0.018, 0.068, 6));
  const tuftConfigs: Array<[number, number, number, number, number]> = [
    [-0.02, 0.118, 0.0, 0.12, 0.32],
    [0.0, 0.128, -0.005, -0.04, 0.0],
    [0.022, 0.116, 0.004, 0.1, -0.34]
  ];
  for (const [tx, ty, tz, rx, rz] of tuftConfigs) {
    const tuft = new THREE.Mesh(tuftGeom, moleFurMat);
    tuft.position.set(tx, ty, tz);
    tuft.rotation.set(rx, 0, rz);
    headPivot.add(tuft);
  }

  // Putzige rosafarbene Spitzschnauze + lustige glänzend rosa Stupsnase
  const muzzle = new THREE.Mesh(trackG(new THREE.ConeGeometry(0.056, 0.115, 12)), muzzleMat);
  muzzle.rotation.x = Math.PI * 0.48;
  muzzle.scale.set(1.05, 1.0, 0.85);
  muzzle.position.set(0, -0.014, 0.12);
  muzzle.castShadow = true;
  headPivot.add(muzzle);

  const nosePivot = new THREE.Group();
  nosePivot.position.set(0, -0.01, 0.178);
  headPivot.add(nosePivot);

  const nose = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.024, 10, 8)), pinkNoseMat);
  nose.scale.set(1.12, 0.95, 0.95);
  nosePivot.add(nose);

  // Süße kleine Knopfaugen mit hellem weißem Glanzlicht + weichen hellen Augenbrauen-Pünktchen
  const eyeGeom = trackG(new THREE.SphereGeometry(0.021, 12, 10));
  const glintGeom = trackG(new THREE.SphereGeometry(0.0085, 8, 6));
  const cheekBlushGeom = trackG(new THREE.SphereGeometry(0.024, 8, 6));
  const eyeGroups: THREE.Group[] = [];

  for (const side of [-1, 1]) {
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(side * 0.054, 0.026, 0.095);
    headPivot.add(eyeGroup);

    const eye = new THREE.Mesh(eyeGeom, eyeMat);
    eyeGroup.add(eye);

    const glint = new THREE.Mesh(glintGeom, glintMat);
    glint.position.set(side * 0.008, 0.008, 0.017);
    eyeGroup.add(glint);
    eyeGroups.push(eyeGroup);

    // Zartes rosa Bäckchen-Highlight für den freundlichen Märchen-Look
    const blush = new THREE.Mesh(cheekBlushGeom, muzzleMat);
    blush.scale.set(1.1, 0.72, 0.55);
    blush.position.set(side * 0.072, -0.015, 0.076);
    headPivot.add(blush);
  }

  // Animationszustand: Fröhliches Herausschauen & Umschauen <-> kurzes Abtauchen im Erdhügel
  let moleState: 'peeking' | 'ducking' = 'peeking';
  let stateTimer = randRange(rng, 5.5, 9.5);
  let emergeBlend = 1.0; // Startet sichtbar herausschauend!
  let popBounce = 0;

  let targetHeadYaw = randRange(rng, -0.5, 0.5);
  let targetHeadPitch = randRange(rng, -0.14, 0.08);
  let targetHeadRoll = randRange(rng, -0.14, 0.14);
  let targetBodyYaw = targetHeadYaw * 0.35;
  let lookTimer = randRange(rng, 1.1, 2.3);

  let blinkTimer = randRange(rng, 2.2, 5.0);
  let blinkProg = -1;
  const phase = rng() * Math.PI * 2;

  return {
    id,
    pluginId,
    seed,
    object3D: root,
    anchorPosition: root.position,
    data: moleData as unknown as Record<string, unknown>,
    update(dt: number, elapsed: number, _ctx: ObjectSceneContext) {
      // Wechsel zwischen Herausschauen/Umschauen und kurzem lustigen Abtauchen in den Hügel
      stateTimer -= dt;
      if (stateTimer <= 0) {
        if (moleState === 'peeking') {
          moleState = 'ducking';
          stateTimer = randRange(rng, 1.8, 3.2);
        } else {
          moleState = 'peeking';
          stateTimer = randRange(rng, 5.5, 9.8);
          popBounce = 1.0;
          // Beim Auftauchen direkt neugierig zur Seite schauen
          targetHeadYaw = (rng() > 0.5 ? 1 : -1) * randRange(rng, 0.38, 0.76);
          targetHeadPitch = randRange(rng, -0.16, 0.04);
          targetHeadRoll = randRange(rng, -0.15, 0.15);
          targetBodyYaw = targetHeadYaw * 0.42;
          lookTimer = randRange(rng, 1.2, 2.2);
        }
      }

      const targetEmerge = moleState === 'peeking' ? 1 : 0;
      const emergeSpeed = moleState === 'peeking' ? 4.8 : 3.6;
      emergeBlend = THREE.MathUtils.lerp(
        emergeBlend,
        targetEmerge,
        1 - Math.exp(-emergeSpeed * dt)
      );

      // Kleiner fröhlicher Auftauch-Hüpfer
      popBounce = Math.max(0, popBounce - dt * 2.2);
      const bounceOffset = Math.sin(popBounce * Math.PI * 2) * popBounce * 0.032;

      const breath = Math.sin(elapsed * 3.2 + phase) * 0.008 * emergeBlend;
      moleLiftPivot.position.y =
        THREE.MathUtils.lerp(hiddenHeight, peekHeight, emergeBlend) + bounceOffset + breath;
      // Beim Abtauchen sanft schmaler in die Öffnung schmiegen, damit nichts aus der Hügelwand schaut
      const tuckScale = THREE.MathUtils.lerp(0.68, 1.0, emergeBlend);
      moleLiftPivot.scale.set(tuckScale, THREE.MathUtils.lerp(0.75, 1.0, emergeBlend), tuckScale);

      // Erdkrümel am Lochrand wackeln leicht, während der Maulwurf unten buddelt oder auftaucht!
      const digRumble = (1 - emergeBlend) * 0.75 + popBounce * 0.9;
      for (const rc of rimClods) {
        rc.mesh.position.y =
          rc.baseY + Math.abs(Math.sin(elapsed * 14.0 + rc.phase)) * 0.012 * digRumble;
      }

      // Neugieriges Umschauen beim Herausschauen
      if (moleState === 'peeking') {
        lookTimer -= dt;
        if (lookTimer <= 0) {
          lookTimer = randRange(rng, 1.1, 2.5);
          // Oft zur anderen Seite umschauen, damit man das aktive Umsehen sofort merkt
          const nextSign =
            Math.abs(targetHeadYaw) > 0.2 ? -Math.sign(targetHeadYaw) : rng() > 0.5 ? 1 : -1;
          targetHeadYaw = nextSign * randRange(rng, 0.25, 0.78);
          targetHeadPitch = randRange(rng, -0.18, 0.1);
          targetHeadRoll = randRange(rng, -0.16, 0.16);
          targetBodyYaw = targetHeadYaw * 0.42;
        }
      } else {
        targetHeadYaw = 0;
        targetHeadPitch = 0.2;
        targetHeadRoll = 0;
        targetBodyYaw = 0;
      }

      const lookLerp = 1 - Math.exp(-4.0 * dt);
      moleBodyPivot.rotation.y = THREE.MathUtils.lerp(
        moleBodyPivot.rotation.y,
        targetBodyYaw,
        lookLerp * 0.75
      );
      headPivot.rotation.y = THREE.MathUtils.lerp(
        headPivot.rotation.y,
        targetHeadYaw * 0.68 + Math.sin(elapsed * 1.4 + phase) * 0.06,
        lookLerp
      );
      headPivot.rotation.x = THREE.MathUtils.lerp(
        headPivot.rotation.x,
        targetHeadPitch + Math.sin(elapsed * 2.5 + phase) * 0.04,
        lookLerp
      );
      headPivot.rotation.z = THREE.MathUtils.lerp(headPivot.rotation.z, targetHeadRoll, lookLerp);

      // Lustiges rosa Stupsnäschen-Zucken beim Schnuppern
      const sniff = Math.sin(elapsed * 10.5 + phase) * Math.max(0, Math.sin(elapsed * 1.8 + phase));
      nosePivot.position.y = -0.01 + sniff * 0.005;
      nosePivot.scale.setScalar(1 + sniff * 0.1);

      // Große rosa Schaufelpfoten trommeln/wackeln leicht am Hügelrand
      for (let i = 0; i < pawPivots.length; i++) {
        const side = i === 0 ? -1 : 1;
        const wiggle = Math.sin(elapsed * 3.8 + phase + i * Math.PI) * 0.09 * emergeBlend;
        pawPivots[i].rotation.x = THREE.MathUtils.lerp(0.65, 0.0, emergeBlend) + wiggle;
        pawPivots[i].rotation.z = side * THREE.MathUtils.lerp(-0.45, 0.0, emergeBlend);
      }

      // Sanftes Blinzeln
      blinkTimer -= dt;
      if (blinkTimer <= 0 && blinkProg < 0) {
        blinkProg = 0;
        blinkTimer = randRange(rng, 2.4, 5.4);
      }
      let eyeScaleY = 1;
      if (blinkProg >= 0) {
        blinkProg += dt * 7.5;
        eyeScaleY = Math.max(0.12, 1 - Math.sin(blinkProg * Math.PI));
        if (blinkProg >= 1) blinkProg = -1;
      }
      for (const eg of eyeGroups) {
        eg.scale.y = eyeScaleY;
      }
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    }
  };
}

export const MolePlugin: SceneObjectPlugin = {
  id: 'mole',
  label: 'Maulwurf',
  icon: '🕳️',
  hint: 'Auf den Boden tippen oder Linie ziehen (Blickrichtung) — es entsteht ein Erdhügelchen mit herausschauendem Maulwurf.',
  category: 'animals',
  placementMode: 'surface-paint',
  movement: 'ground',
  canTurn: true,

  createFromPlacement(
    instId: string,
    seed: number,
    payload: PlacementPayload,
    ctx: ObjectSceneContext
  ) {
    const hits = payload.surfaceHits ?? [];
    if (hits.length === 0) return null;

    const startPos = hits[0].position;
    const endPos = hits[hits.length - 1].position;
    const dx = endPos.x - startPos.x;
    const dz = endPos.z - startPos.z;
    const lineDist = Math.hypot(dx, dz);

    const rng = createRng(seed);
    // Bei kurzem Tipp schaut der Maulwurf freundlich Richtung Betrachter/Lichtung; bei Linie in Ziehrichtung
    const pt = lineDist > 0.12 ? startPos.clone().lerp(endPos, 0.35) : startPos;
    const facingY =
      lineDist > 0.12
        ? Math.atan2(dx, dz)
        : Math.atan2(-pt.x, 8.0 - pt.z) + randRange(rng, -0.35, 0.35);

    const moundRadius = randRange(rng, 0.44, 0.54);

    return buildMoleInstance(
      instId,
      'mole',
      seed,
      {
        x: pt.x,
        y: getHeightOnStroke('mole', pt, ctx.getGroundHeight, { moundRadius }),
        z: pt.z,
        facingY,
        moundRadius
      },
      ctx.snowUniform
    );
  },

  createFromData(
    instId: string,
    seed: number,
    data: Record<string, unknown>,
    ctx: ObjectSceneContext
  ) {
    return buildMoleInstance(
      instId,
      'mole',
      seed,
      {
        x: Number(data.x ?? 1.2),
        y: Number(data.y ?? 0),
        z: Number(data.z ?? 2.6),
        facingY: Number(data.facingY ?? 0),
        moundRadius: Number(data.moundRadius ?? 0.48),
        scale: readScale(data)
      },
      ctx.snowUniform
    );
  }
};
