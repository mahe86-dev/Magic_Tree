import * as THREE from 'three';
import { createRng, randRange } from '../../utils/rng';
import { getHeightOnStroke } from '../groundFollow';
import { readScale } from '../objectPose';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';

interface SerializedRabbitData {
  x: number;
  y: number;
  z: number;
  facingY: number;
  scale?: number;
}

const RABBIT_COATS = [0xc9a37e, 0xba9470, 0xd4b696, 0xb29a84];

function buildRabbitInstance(
  id: string,
  pluginId: string,
  seed: number,
  rabbitData: SerializedRabbitData
): PlacedObjectInstance {
  const rng = createRng(seed);
  const root = new THREE.Group();
  root.name = id;
  root.position.set(rabbitData.x, rabbitData.y, rabbitData.z);
  root.rotation.y = rabbitData.facingY;
  root.scale.setScalar(rabbitData.scale ?? 1);

  const visual = new THREE.Group();
  // Harmonische Größe neben Pilzen, Blumen, Steinen und Rehkitzen
  const scale = randRange(rng, 0.94, 1.08);
  visual.scale.setScalar(scale);
  root.add(visual);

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

  const coatHex = RABBIT_COATS[Math.floor(rng() * RABBIT_COATS.length)];
  const coatMat = trackM(
    new THREE.MeshStandardMaterial({ color: coatHex, roughness: 0.9, metalness: 0.01 })
  );
  const creamMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0xf4eadc, roughness: 0.92, metalness: 0.0 })
  );
  const tailMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0xfdfaf4, roughness: 0.95, metalness: 0.0 })
  );
  const pinkMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0xebaeb4, roughness: 0.78, metalness: 0.0 })
  );
  const eyeMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0x17110e, roughness: 0.16, metalness: 0.1 })
  );
  const glintMat = trackM(
    new THREE.MeshBasicMaterial({ color: 0xffffff })
  );

  // 1. Fest am Boden verankerte Hinterläufe (bleiben beim Männchen-Machen stabil auf dem Boden!)
  const hindFootGeom = trackG(new THREE.SphereGeometry(0.068, 12, 10));
  const haunchGeom = trackG(new THREE.SphereGeometry(0.115, 12, 10));
  const pawTipGeom = trackG(new THREE.SphereGeometry(0.036, 8, 8));

  for (const side of [-1, 1]) {
    // Langer weicher Hasen-Hinterfuß flach am Boden
    const hindFoot = new THREE.Mesh(hindFootGeom, coatMat);
    hindFoot.scale.set(0.76, 0.52, 1.65);
    hindFoot.position.set(side * 0.105, 0.036, -0.02);
    hindFoot.rotation.y = side * 0.16;
    hindFoot.castShadow = true;
    hindFoot.receiveShadow = true;
    visual.add(hindFoot);

    // Helle Pfotenspitze
    const hindToe = new THREE.Mesh(pawTipGeom, creamMat);
    hindToe.scale.set(0.95, 0.65, 1.1);
    hindToe.position.set(side * 0.12, 0.028, 0.075);
    visual.add(hindToe);

    // Runde kuschelige Keule / Oberschenkel-Basis
    const haunch = new THREE.Mesh(haunchGeom, coatMat);
    haunch.scale.set(0.82, 0.96, 1.15);
    haunch.position.set(side * 0.11, 0.13, -0.095);
    haunch.castShadow = true;
    haunch.receiveShadow = true;
    visual.add(haunch);
  }

  // 2. Aufrichtbarer Oberkörper-Pivot über den Hinterläufen (für "Männchen machen")
  const bodyPivot = new THREE.Group();
  bodyPivot.position.set(0, 0.15, -0.09);
  visual.add(bodyPivot);

  // Rundlicher, weicher Hasenkörper (birnenförmig für putzige Silhouette)
  const lowerBody = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.155, 16, 12)), coatMat);
  lowerBody.scale.set(0.96, 0.92, 1.12);
  lowerBody.position.set(0, 0.035, 0.02);
  lowerBody.castShadow = true;
  lowerBody.receiveShadow = true;
  bodyPivot.add(lowerBody);

  const upperBody = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.132, 14, 12)), coatMat);
  upperBody.scale.set(0.88, 0.92, 1.06);
  upperBody.position.set(0, 0.055, 0.165);
  upperBody.castShadow = true;
  upperBody.receiveShadow = true;
  bodyPivot.add(upperBody);

  // Kuscheliger cremeweißer Bauch & Brustfleck (besonders süß beim Aufrichten!)
  const belly = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.115, 12, 10)), creamMat);
  belly.scale.set(0.82, 0.72, 1.24);
  belly.position.set(0, -0.015, 0.13);
  bodyPivot.add(belly);

  const chestFluff = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.088, 12, 10)), creamMat);
  chestFluff.scale.set(0.92, 0.88, 0.72);
  chestFluff.position.set(0, 0.035, 0.255);
  bodyPivot.add(chestFluff);

  // 3. Flauschige weiße Puschel-Blume (Hasenschwänzchen)
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.03, -0.155);
  bodyPivot.add(tailPivot);

  const tailMain = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.068, 12, 10)), tailMat);
  tailMain.castShadow = true;
  tailPivot.add(tailMain);

  const tailPuffGeom = trackG(new THREE.SphereGeometry(0.042, 8, 8));
  const puffOffsets: Array<[number, number, number]> = [
    [-0.03, 0.025, -0.022],
    [0.03, 0.025, -0.022],
    [0, -0.022, -0.03]
  ];
  for (const [px, py, pz] of puffOffsets) {
    const puff = new THREE.Mesh(tailPuffGeom, tailMat);
    puff.position.set(px, py, pz);
    tailPivot.add(puff);
  }

  // 4. Niedliche Vorderpfötchen (stützen beim Sitzen, winkeln sich beim Männchen-Machen an der Brust an)
  const frontArmGeom = trackG(new THREE.CapsuleGeometry(0.033, 0.085, 6, 8));
  const frontPawGeom = trackG(new THREE.SphereGeometry(0.038, 10, 8));
  const frontLegPivots: THREE.Group[] = [];

  for (const side of [-1, 1]) {
    const legPivot = new THREE.Group();
    legPivot.position.set(side * 0.082, 0.015, 0.215);
    bodyPivot.add(legPivot);

    const arm = new THREE.Mesh(frontArmGeom, coatMat);
    arm.position.set(0, -0.06, 0.012);
    arm.rotation.x = 0.14;
    arm.castShadow = true;
    legPivot.add(arm);

    const paw = new THREE.Mesh(frontPawGeom, creamMat);
    paw.scale.set(0.95, 0.65, 1.25);
    paw.position.set(0, -0.125, 0.038);
    paw.castShadow = true;
    legPivot.add(paw);

    frontLegPivots.push(legPivot);
  }

  // 5. Putziger runder Hasenkopf mit Bäckchen, Stupsnäschen, Knopfaugen & langen weichen Ohren
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.145, 0.245);
  bodyPivot.add(headPivot);

  const cranium = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.126, 16, 12)), coatMat);
  cranium.scale.set(1.02, 0.94, 1.08);
  cranium.castShadow = true;
  cranium.receiveShadow = true;
  headPivot.add(cranium);

  // Weiche runde Bäckchen links & rechts (sorgen für den super putzigen Look!)
  const cheekGeom = trackG(new THREE.SphereGeometry(0.06, 10, 8));
  for (const side of [-1, 1]) {
    const cheek = new THREE.Mesh(cheekGeom, creamMat);
    cheek.scale.set(1.05, 0.85, 0.95);
    cheek.position.set(side * 0.056, -0.028, 0.088);
    headPivot.add(cheek);
  }

  // Kleines rosa Stupsnäschen (beweglich für niedliches Nasenzucken)
  const nosePivot = new THREE.Group();
  nosePivot.position.set(0, -0.008, 0.14);
  headPivot.add(nosePivot);

  const nose = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.022, 10, 8)), pinkMat);
  nose.scale.set(1.18, 0.85, 0.78);
  nosePivot.add(nose);

  // Große dunkle Knopfaugen mit weißem Glanzlicht + Blinzeln
  const eyeGeom = trackG(new THREE.SphereGeometry(0.027, 12, 10));
  const glintGeom = trackG(new THREE.SphereGeometry(0.009, 8, 6));
  const eyeGroups: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(side * 0.084, 0.024, 0.086);
    headPivot.add(eyeGroup);

    const eye = new THREE.Mesh(eyeGeom, eyeMat);
    eyeGroup.add(eye);

    const glint = new THREE.Mesh(glintGeom, glintMat);
    glint.position.set(side * 0.011, 0.011, 0.02);
    eyeGroup.add(glint);

    eyeGroups.push(eyeGroup);
  }

  // Lange, weiche, sanft abgerundete Hasenohren mit zart-rosa Innenseite
  const outerEarGeom = trackG(new THREE.SphereGeometry(0.05, 12, 10));
  const innerEarGeom = trackG(new THREE.SphereGeometry(0.032, 10, 8));
  const earPivots: THREE.Group[] = [];

  for (const side of [-1, 1]) {
    const earPivot = new THREE.Group();
    earPivot.position.set(side * 0.052, 0.095, -0.015);
    headPivot.add(earPivot);

    const outerEar = new THREE.Mesh(outerEarGeom, coatMat);
    outerEar.scale.set(0.76, 2.55, 0.42);
    outerEar.position.set(0, 0.115, 0);
    outerEar.castShadow = true;
    earPivot.add(outerEar);

    const innerEar = new THREE.Mesh(innerEarGeom, pinkMat);
    innerEar.scale.set(0.68, 2.25, 0.25);
    innerEar.position.set(0, 0.112, 0.016);
    earPivot.add(innerEar);

    earPivots.push(earPivot);
  }

  // Animationszustand: Ruhiges Sitzen mit sanftem Kopfbewegen <-> zwischendurch Männchen-Machen & Umschauen
  let posture: 'sitting' | 'standing' = rng() > 0.72 ? 'standing' : 'sitting';
  let postureTimer =
    posture === 'standing' ? randRange(rng, 2.8, 4.4) : randRange(rng, 4.2, 8.2);
  let standBlend = posture === 'standing' ? 1 : 0;

  let targetHeadYaw = randRange(rng, -0.35, 0.35);
  let targetHeadPitch = randRange(rng, -0.08, 0.1);
  let targetHeadRoll = randRange(rng, -0.08, 0.08);
  let lookTimer = randRange(rng, 1.0, 2.4);

  let blinkTimer = randRange(rng, 2.0, 5.2);
  let blinkProg = -1;
  let earTwitchTimer = randRange(rng, 1.6, 4.0);
  let earTwitchProg = -1;
  const phase = rng() * Math.PI * 2;

  return {
    id,
    pluginId,
    seed,
    object3D: root,
    anchorPosition: root.position,
    data: rabbitData as unknown as Record<string, unknown>,
    update(dt: number, elapsed: number, _ctx: ObjectSceneContext) {
      // Sanftes Atmen & flauschiges Schwänzchen-Wackeln
      const breath = Math.sin(elapsed * 3.1 + phase);
      lowerBody.scale.set(0.96 + breath * 0.018, 0.92 - breath * 0.012, 1.12);
      tailPivot.rotation.z = Math.sin(elapsed * 4.2 + phase) * 0.12;
      tailPivot.rotation.x = Math.cos(elapsed * 3.1 + phase) * 0.07;

      // Niedliches, lebendiges Nasenzucken
      const noseWave = Math.sin(elapsed * 9.5 + phase) * Math.max(0, Math.sin(elapsed * 1.4 + phase));
      nosePivot.position.y = -0.008 + noseWave * 0.0045;
      nosePivot.scale.setScalar(1 + noseWave * 0.08);

      // Haltungswechsel: Sitzen <-> auf die Hinterläufe stellen (Männchen machen)
      postureTimer -= dt;
      if (postureTimer <= 0) {
        if (posture === 'sitting') {
          posture = 'standing';
          postureTimer = randRange(rng, 3.2, 5.0);
          // Direkt beim Aufrichten neugierig zur Seite schauen
          targetHeadYaw = (rng() > 0.5 ? 1 : -1) * randRange(rng, 0.38, 0.72);
          targetHeadPitch = randRange(rng, -0.1, 0.06);
          targetHeadRoll = randRange(rng, -0.1, 0.1);
          lookTimer = randRange(rng, 1.1, 1.9);
        } else {
          posture = 'sitting';
          postureTimer = randRange(rng, 4.8, 8.8);
          targetHeadYaw = randRange(rng, -0.32, 0.32);
          targetHeadPitch = randRange(rng, -0.06, 0.14);
          targetHeadRoll = randRange(rng, -0.08, 0.08);
          lookTimer = randRange(rng, 1.3, 2.8);
        }
      }

      const targetStand = posture === 'standing' ? 1 : 0;
      const standSpeed = posture === 'standing' ? 3.4 : 2.8;
      standBlend = THREE.MathUtils.lerp(standBlend, targetStand, 1 - Math.exp(-standSpeed * dt));

      // Oberkörper neigt sich sanft über die Hinterläufe nach oben
      const standTilt = -0.92 * standBlend;
      bodyPivot.rotation.x = standTilt;
      // Leichtes Strecken beim Aufrichten, damit die Pfoten & Hüfte harmonisch sitzen
      bodyPivot.position.y = 0.15 + standBlend * 0.035;
      bodyPivot.position.z = -0.09 + standBlend * 0.015;

      // Vorderpfötchen: beim Sitzen am Boden, beim Männchen-Machen niedlich vor der Brust angewinkelt
      const pawWiggle = Math.sin(elapsed * 5.2 + phase) * 0.06 * standBlend;
      for (let i = 0; i < frontLegPivots.length; i++) {
        const side = i === 0 ? -1 : 1;
        frontLegPivots[i].rotation.x = THREE.MathUtils.lerp(0.04, 0.45, standBlend) + pawWiggle * side;
        frontLegPivots[i].rotation.z = side * THREE.MathUtils.lerp(0.04, -0.22, standBlend);
        frontLegPivots[i].position.y = THREE.MathUtils.lerp(0.015, 0.03, standBlend);
      }

      // Kopfbewegungen: beim Stehen neugierig links/rechts umschauen, beim Sitzen sanftes Bewegen & Schnuppern
      lookTimer -= dt;
      if (lookTimer <= 0) {
        if (posture === 'standing') {
          lookTimer = randRange(rng, 1.0, 1.9);
          // Meist auf die andere Seite umschauen
          const flip = targetHeadYaw >= 0 ? -1 : 1;
          targetHeadYaw = flip * randRange(rng, 0.35, 0.76);
          targetHeadPitch = randRange(rng, -0.14, 0.08);
          targetHeadRoll = randRange(rng, -0.12, 0.12);
        } else {
          lookTimer = randRange(rng, 1.2, 2.7);
          targetHeadYaw = randRange(rng, -0.38, 0.38);
          targetHeadPitch = randRange(rng, -0.1, 0.16);
          targetHeadRoll = randRange(rng, -0.1, 0.1);
        }
      }

      // Feine kontinuierliche Kopf-Mikrobewegung, damit der Hase immer lebendig wirkt
      const idleHeadBob = Math.sin(elapsed * 2.2 + phase) * 0.045;
      const idleHeadSway = Math.sin(elapsed * 1.15 + phase * 1.7) * 0.065;
      const headLerp = 1 - Math.exp(-3.8 * dt);

      // Kopf gleicht die Körper-Aufrichtung aus, damit der Hase beim Männchen-Machen geradeaus blickt
      const desiredPitch = -standTilt * 0.88 + targetHeadPitch + idleHeadBob;
      headPivot.rotation.x = THREE.MathUtils.lerp(headPivot.rotation.x, desiredPitch, headLerp);
      headPivot.rotation.y = THREE.MathUtils.lerp(
        headPivot.rotation.y,
        targetHeadYaw + idleHeadSway,
        headLerp
      );
      headPivot.rotation.z = THREE.MathUtils.lerp(headPivot.rotation.z, targetHeadRoll, headLerp);

      // Ohren: beim Sitzen entspannt leicht zurückgelegt, beim Männchen-Machen wachsam aufgestellt + gelegentliches Zucken
      earTwitchTimer -= dt;
      if (earTwitchTimer <= 0 && earTwitchProg < 0) {
        earTwitchProg = 0;
        earTwitchTimer = randRange(rng, 2.0, 4.8);
      }
      let twitch = 0;
      if (earTwitchProg >= 0) {
        earTwitchProg += dt * 6.0;
        twitch = Math.sin(earTwitchProg * Math.PI) * 0.24;
        if (earTwitchProg >= 1) earTwitchProg = -1;
      }

      const earAlertPitch = THREE.MathUtils.lerp(-0.26, 0.05, standBlend);
      const earSpread = THREE.MathUtils.lerp(0.24, 0.14, standBlend);
      for (let i = 0; i < earPivots.length; i++) {
        const side = i === 0 ? -1 : 1;
        const gentleSway = Math.sin(elapsed * 2.4 + phase + i * 1.1) * 0.045;
        earPivots[i].rotation.x = earAlertPitch + gentleSway + (i === 0 ? twitch * 0.5 : 0);
        earPivots[i].rotation.z = side * -earSpread + (i === 1 ? twitch : 0);
      }

      // Sanftes Blinzeln
      blinkTimer -= dt;
      if (blinkTimer <= 0 && blinkProg < 0) {
        blinkProg = 0;
        blinkTimer = randRange(rng, 2.4, 5.6);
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
    }
  };
}

export const RabbitPlugin: SceneObjectPlugin = {
  id: 'rabbit',
  label: 'Hase',
  icon: '🐇',
  hint: 'Linie am Boden ziehen (Start = Schwanz → Ende = Kopf), um einen putzigen Hasen auszurichten.',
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
    // Linie vom Start (Schwanz) zum Ende (Kopf) bestimmt exakt die Orientierung — genau wie bei den Rehen!
    const pt = lineDist > 0.12 ? startPos.clone().lerp(endPos, 0.45) : startPos;
    const facingY =
      lineDist > 0.12
        ? Math.atan2(dx, dz)
        : Math.atan2(-pt.x, 4.5 - pt.z) + randRange(rng, -0.5, 0.5);

    return buildRabbitInstance(instId, 'rabbit', seed, {
      x: pt.x,
      y: getHeightOnStroke('rabbit', pt, ctx.getGroundHeight),
      z: pt.z,
      facingY
    });
  },

  createFromData(instId: string, seed: number, data: Record<string, unknown>) {
    return buildRabbitInstance(instId, 'rabbit', seed, {
      x: Number(data.x ?? 1.5),
      y: Number(data.y ?? 0),
      z: Number(data.z ?? 2.2),
      facingY: Number(data.facingY ?? 0),
      scale: readScale(data)
    });
  }
};
