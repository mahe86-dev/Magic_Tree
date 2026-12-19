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

interface SerializedBadgerData {
  x: number;
  y: number;
  z: number;
  facingY: number;
  scale?: number;
}

/**
 * Erzeugt eine feine, prozedurale Dachs-Felltextur (silbergrau meliert) für den Rücken.
 */
function createBadgerFurTexture(seed: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rng = createRng(seed + 511);
  ctx.fillStyle = '#8b9097';
  ctx.fillRect(0, 0, size, size);

  // Feine silberweiße und anthrazitfarbene Dachs-Grannenhaare
  for (let i = 0; i < 420; i++) {
    ctx.strokeStyle = rng() > 0.45 ? '#c6cbd2' : '#4a4f57';
    ctx.globalAlpha = randRange(rng, 0.2, 0.55);
    ctx.lineWidth = randRange(rng, 0.8, 1.8);
    const x = rng() * size;
    const y = rng() * size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + randRange(rng, -2.5, 2.5), y + randRange(rng, 5, 11));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Berechnet einen Punkt auf der organisch geformten Dachskopf-Oberfläche
 * aus normalisierten Kugelkoordinaten (nx, ny, nz) — sorgt dafür, dass Augen,
 * Ohren und Nase exakt bündig auf dem Gesicht sitzen.
 */
function sampleBadgerHeadPoint(nx: number, ny: number, nz: number): THREE.Vector3 {
  const snoutT = THREE.MathUtils.smoothstep(nz, 0.12, 1.0);
  const cheekFlare = Math.max(0, -ny + 0.15) * (1 - snoutT) * 0.024;
  const rx = 0.154 * (1 - snoutT * 0.68) + cheekFlare;
  const ry = 0.128 * (1 - snoutT * 0.64);
  const yOffset = -0.034 * snoutT;
  const z = nz >= 0 ? nz * 0.245 : nz * 0.15;
  return new THREE.Vector3(nx * rx, ny * ry + yOffset, z);
}

/**
 * Erzeugt einen nahtlosen, organischen Dachskopf (Stirn, runde Bäckchen & konische Schnauze)
 * als ein einziges feines Mesh für gestochen scharfe Dachs-Gesichtsstreifen.
 */
function createSculptedBadgerHeadGeometry(): THREE.BufferGeometry {
  const geom = new THREE.SphereGeometry(1, 32, 24);
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const p = sampleBadgerHeadPoint(pos.getX(i), pos.getY(i), pos.getZ(i));
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  geom.computeVertexNormals();
  return geom;
}

/**
 * Erzeugt das Material für den Dachskopf mit den zwei unverkennbaren, kräftigen
 * schwarzen Gesichtsstreifen (von der Schnauze über die Augen bis zu den Ohren)
 * und strahlend weißer Stirn-Blesse sowie weißen Bäckchen.
 */
function createBadgerHeadMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xf7f5f0,
    roughness: 0.88,
    metalness: 0.01
  });
  mat.customProgramCacheKey = () => 'badger_head_mask_v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vBadgerHeadPos;
      `
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vBadgerHeadPos = position;
      `
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vBadgerHeadPos;
      `
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        float ax = abs(vBadgerHeadPos.x);
        float hy = vBadgerHeadPos.y;
        float hz = vBadgerHeadPos.z;

        // Organische leichte Fellkante statt harter Plastiklinie
        float furWave = sin(hz * 95.0 + hy * 75.0) * 0.0032 + cos(ax * 120.0 - hz * 60.0) * 0.0022;

        // 1. Breite weiße Mittel-Blesse (schmal an der Schnauze, breiter auf der Stirn)
        float innerX = mix(0.048, 0.019, smoothstep(-0.10, 0.21, hz)) + furWave;
        float outsideBlaze = smoothstep(innerX - 0.007, innerX + 0.009, ax);

        // 2. Untere Kante des schwarzen Streifens (trennt ihn sauber von den weißen Bäckchen!)
        // Vorne nahe der Schnauze tiefer, hinten unter den Ohren höher für große weiße Backen
        float lowerEdgeY = mix(0.018, -0.044, smoothstep(-0.08, 0.19, hz)) + furWave;
        float aboveCheek = smoothstep(lowerEdgeY - 0.009, lowerEdgeY + 0.009, hy);

        // 3. Streifen starten direkt hinter der weißen Nasenspitze und laufen bis in den Nacken
        float behindNose = 1.0 - smoothstep(0.185, 0.222, hz);

        float stripeMask = outsideBlaze * aboveCheek * behindNose;

        // Sanfter Übergang der unteren Kehle ins dunkle Bauchfell
        float darkThroat = (1.0 - smoothstep(-0.085, -0.045, hy)) * (1.0 - smoothstep(0.02, 0.11, hz));

        // Tiefschwarzes Dachs-Streifenfell (#15171c) auf strahlend weißem Gesicht (#f7f5f0)
        vec3 blackFur = vec3(0.032, 0.035, 0.045);
        diffuseColor.rgb = mix(diffuseColor.rgb, blackFur, clamp(stripeMask + darkThroat * 0.85, 0.0, 1.0));
      `
      );
  };
  return mat;
}

function buildBadgerInstance(
  id: string,
  pluginId: string,
  seed: number,
  badgerData: SerializedBadgerData
): PlacedObjectInstance {
  const rng = createRng(seed);
  const root = new THREE.Group();
  root.name = id;
  root.position.set(badgerData.x, badgerData.y, badgerData.z);
  root.rotation.y = badgerData.facingY;
  root.scale.setScalar(badgerData.scale ?? 1);

  const visual = new THREE.Group();
  // Harmonische Größe: etwas größer & stämmiger als der Hase, kleiner als das Rehkitz
  const scale = randRange(rng, 0.96, 1.08);
  visual.scale.setScalar(scale);
  root.add(visual);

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

  const furTex = createBadgerFurTexture(seed);
  if (furTex) textures.push(furTex);

  const backFurMat = trackM(
    new THREE.MeshStandardMaterial({
      ...(furTex ? { map: furTex } : {}),
      color: furTex ? 0xffffff : 0x8b9097,
      roughness: 0.9,
      metalness: 0.02
    })
  );
  const silverMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0xb2b7be, roughness: 0.9, metalness: 0.01 })
  );
  const whiteMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0xf7f5f0, roughness: 0.88, metalness: 0.0 })
  );
  const darkFurMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0x1e2025, roughness: 0.86, metalness: 0.02 })
  );
  const noseMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0x181416, roughness: 0.25, metalness: 0.08 })
  );
  const clawMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0xd8cdb8, roughness: 0.72, metalness: 0.02 })
  );
  const eyeMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0x110e0d, roughness: 0.14, metalness: 0.12 })
  );
  const glintMat = trackM(
    new THREE.MeshBasicMaterial({ color: 0xffffff })
  );

  // Gesamt-Drehpivot für sanftes Körper-Wenden beim Herumschnüffeln
  const bodyTurnPivot = new THREE.Group();
  visual.add(bodyTurnPivot);

  // 1. Niedriger, kuschelig-rundlicher Dachskörper (breites Hinterteil, sanft nach vorn zulaufend)
  const torsoGroup = new THREE.Group();
  bodyTurnPivot.add(torsoGroup);

  const rearBody = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.225, 16, 12)), backFurMat);
  rearBody.scale.set(1.06, 0.84, 1.18);
  rearBody.position.set(0, 0.265, -0.11);
  rearBody.castShadow = true;
  rearBody.receiveShadow = true;
  torsoGroup.add(rearBody);

  const frontBody = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.195, 16, 12)), backFurMat);
  frontBody.scale.set(0.98, 0.82, 1.16);
  frontBody.position.set(0, 0.255, 0.11);
  frontBody.castShadow = true;
  frontBody.receiveShadow = true;
  torsoGroup.add(frontBody);

  // Helle silbergraue Rücken-Flanken für weichen Low-Poly-Kontrast
  const saddle = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.18, 12, 10)), silverMat);
  saddle.scale.set(0.92, 0.55, 1.38);
  saddle.position.set(0, 0.355, -0.02);
  torsoGroup.add(saddle);

  // Charakteristische dunkle Dachs-Unterseite & Brust
  const darkBelly = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.19, 12, 10)), darkFurMat);
  darkBelly.scale.set(0.95, 0.56, 1.56);
  darkBelly.position.set(0, 0.155, 0.0);
  darkBelly.castShadow = true;
  torsoGroup.add(darkBelly);

  // 2. Kurze, stämmige schwarze Dachsbeine mit niedlichen hellen Buddel-Pfötchen
  const legGeom = trackG(new THREE.CapsuleGeometry(0.052, 0.085, 6, 8));
  const pawGeom = trackG(new THREE.SphereGeometry(0.056, 10, 8));
  const clawGeom = trackG(new THREE.ConeGeometry(0.011, 0.038, 5));
  const frontLegPivots: THREE.Group[] = [];
  const hindLegPivots: THREE.Group[] = [];

  for (const side of [-1, 1]) {
    // Vorderbein (leicht beweglich beim Körper-Drehen & Schnüffeln)
    const frontLeg = new THREE.Group();
    frontLeg.position.set(side * 0.145, 0.145, 0.165);
    bodyTurnPivot.add(frontLeg);

    const fLimb = new THREE.Mesh(legGeom, darkFurMat);
    fLimb.position.set(0, -0.055, 0.01);
    fLimb.castShadow = true;
    frontLeg.add(fLimb);

    const fPaw = new THREE.Mesh(pawGeom, darkFurMat);
    fPaw.scale.set(0.95, 0.58, 1.28);
    fPaw.position.set(0, -0.115, 0.032);
    fPaw.castShadow = true;
    frontLeg.add(fPaw);

    for (let c = -1; c <= 1; c++) {
      const claw = new THREE.Mesh(clawGeom, clawMat);
      claw.rotation.x = Math.PI * 0.45;
      claw.position.set(c * 0.02, -0.125, 0.095);
      frontLeg.add(claw);
    }
    frontLegPivots.push(frontLeg);

    // Hinterbein
    const hindLeg = new THREE.Group();
    hindLeg.position.set(side * 0.155, 0.15, -0.175);
    bodyTurnPivot.add(hindLeg);

    const hLimb = new THREE.Mesh(legGeom, darkFurMat);
    hLimb.position.set(0, -0.055, -0.005);
    hLimb.castShadow = true;
    hindLeg.add(hLimb);

    const hPaw = new THREE.Mesh(pawGeom, darkFurMat);
    hPaw.scale.set(0.96, 0.58, 1.25);
    hPaw.position.set(0, -0.118, 0.018);
    hPaw.castShadow = true;
    hindLeg.add(hPaw);

    hindLegPivots.push(hindLeg);
  }

  // 3. Kurzes, buschiges Dachs-Schwänzchen
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.23, -0.34);
  torsoGroup.add(tailPivot);

  const tailCore = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.068, 10, 8)), silverMat);
  tailCore.scale.set(0.88, 0.78, 1.55);
  tailCore.position.set(0, -0.02, -0.055);
  tailCore.rotation.x = -0.32;
  tailCore.castShadow = true;
  tailPivot.add(tailCore);

  const tailTip = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.048, 8, 8)), whiteMat);
  tailTip.scale.set(0.82, 0.78, 1.15);
  tailTip.position.set(0, -0.048, -0.12);
  tailPivot.add(tailTip);

  // 4. Beweglicher Nacken & putziger Dachskopf mit klassischer schwarz-weißer Gesichtsmaske!
  const neckPivot = new THREE.Group();
  neckPivot.position.set(0, 0.255, 0.25);
  torsoGroup.add(neckPivot);

  const neckBridge = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.145, 14, 10)), silverMat);
  neckBridge.scale.set(0.98, 0.86, 0.82);
  neckBridge.position.set(0, 0.018, 0.01);
  neckBridge.castShadow = true;
  neckPivot.add(neckBridge);

  // Dunkle Kehlpartie unter dem Hals
  const throat = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.115, 10, 8)), darkFurMat);
  throat.scale.set(0.92, 0.65, 0.95);
  throat.position.set(0, -0.055, 0.035);
  neckPivot.add(throat);

  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.022, 0.095);
  neckPivot.add(headPivot);

  // Einheitlich modellierter Dachskopf mit gestochen scharfen, breiten schwarzen Gesichtsstreifen!
  const headMat = trackM(createBadgerHeadMaterial());
  const headMesh = new THREE.Mesh(trackG(createSculptedBadgerHeadGeometry()), headMat);
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  headPivot.add(headMesh);

  // Glänzende schwarze Knopfnase exakt an der Schnauzenspitze (beweglich für feines Schnüffel-Zucken)
  const nosePos = sampleBadgerHeadPoint(0, 0.05, 1.0);
  const nosePivot = new THREE.Group();
  nosePivot.position.set(0, nosePos.y, nosePos.z + 0.004);
  headPivot.add(nosePivot);

  const nose = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.031, 10, 8)), noseMat);
  nose.scale.set(1.2, 0.84, 0.82);
  nosePivot.add(nose);

  const earBaseGeom = trackG(new THREE.SphereGeometry(0.044, 10, 8));
  const earTipGeom = trackG(new THREE.SphereGeometry(0.034, 10, 8));
  const eyeGeom = trackG(new THREE.SphereGeometry(0.022, 12, 10));
  const glintGeom = trackG(new THREE.SphereGeometry(0.009, 8, 6));

  const eyeGroups: THREE.Group[] = [];
  const earPivots: THREE.Group[] = [];

  for (const side of [-1, 1]) {
    // Freundliche glänzende Knopfaugen mitten im breiten schwarzen Augenstreifen — mit deutlichem Glanzlicht!
    const eyeDir = new THREE.Vector3(side * 0.62, 0.38, 0.68).normalize();
    const eyeSurf = sampleBadgerHeadPoint(eyeDir.x, eyeDir.y, eyeDir.z);
    const eyeGroup = new THREE.Group();
    eyeGroup.position.copy(eyeSurf).add(new THREE.Vector3(side * 0.004, 0.002, 0.004));
    headPivot.add(eyeGroup);

    const eye = new THREE.Mesh(eyeGeom, eyeMat);
    eyeGroup.add(eye);

    const glint = new THREE.Mesh(glintGeom, glintMat);
    glint.position.set(side * 0.009, 0.009, 0.017);
    eyeGroup.add(glint);
    eyeGroups.push(eyeGroup);

    // Kleine runde Dachsohren am oberen Ende der schwarzen Streifen: schwarz mit strahlend weißem Rand!
    const earDir = new THREE.Vector3(side * 0.68, 0.68, -0.26).normalize();
    const earSurf = sampleBadgerHeadPoint(earDir.x, earDir.y, earDir.z);
    const earPivot = new THREE.Group();
    earPivot.position.copy(earSurf).add(new THREE.Vector3(0, -0.008, 0));
    earPivot.rotation.z = side * -0.24;
    headPivot.add(earPivot);

    const earBase = new THREE.Mesh(earBaseGeom, darkFurMat);
    earBase.scale.set(0.92, 0.96, 0.46);
    earBase.position.set(0, 0.022, 0);
    earBase.castShadow = true;
    earPivot.add(earBase);

    const earTip = new THREE.Mesh(earTipGeom, whiteMat);
    earTip.scale.set(0.94, 0.66, 0.5);
    earTip.position.set(0, 0.046, 0.004);
    earPivot.add(earTip);

    earPivots.push(earPivot);
  }

  // Animationszustand: Gemütliches Herumschnüffeln (Körper & Kopf drehen, Nase am Boden & kurz in der Luft schnuppern)
  let sniffMode: 'ground-sniff' | 'air-sniff' = 'ground-sniff';
  let modeTimer = randRange(rng, 3.6, 6.8);

  let targetBodyYaw = randRange(rng, -0.26, 0.26);
  let bodyTurnTimer = randRange(rng, 2.2, 4.4);
  let currentBodyYaw = targetBodyYaw * 0.4;

  let targetHeadYaw = randRange(rng, -0.45, 0.45);
  let targetHeadPitch = 0.28;
  let targetHeadRoll = randRange(rng, -0.1, 0.1);
  let headTargetTimer = randRange(rng, 0.9, 2.0);

  let blinkTimer = randRange(rng, 2.2, 5.4);
  let blinkProg = -1;
  const phase = rng() * Math.PI * 2;

  return {
    id,
    pluginId,
    seed,
    object3D: root,
    anchorPosition: root.position,
    data: badgerData as unknown as Record<string, unknown>,
    update(dt: number, elapsed: number, _ctx: ObjectSceneContext) {
      // Sanftes Atmen & entspanntes Schwänzchen-Wackeln
      const breath = Math.sin(elapsed * 2.5 + phase);
      rearBody.scale.set(1.06 + breath * 0.016, 0.84 - breath * 0.012, 1.18);
      tailPivot.rotation.y = Math.sin(elapsed * 3.8 + phase) * 0.16;
      tailPivot.rotation.x = Math.sin(elapsed * 2.5 + phase) * 0.05;

      // Wechsel zwischen intensivem Boden-Schnüffeln und kurzem Schnuppern in der Luft
      modeTimer -= dt;
      if (modeTimer <= 0) {
        if (sniffMode === 'ground-sniff') {
          sniffMode = 'air-sniff';
          modeTimer = randRange(rng, 1.8, 3.0);
          targetHeadPitch = randRange(rng, -0.22, -0.06);
          targetHeadYaw = randRange(rng, -0.42, 0.42);
          targetHeadRoll = randRange(rng, -0.14, 0.14);
        } else {
          sniffMode = 'ground-sniff';
          modeTimer = randRange(rng, 4.0, 7.5);
          targetHeadPitch = randRange(rng, 0.22, 0.38);
          targetHeadYaw = randRange(rng, -0.52, 0.52);
          targetHeadRoll = randRange(rng, -0.12, 0.12);
        }
      }

      // Gemütliches Körper-Drehen & leichtes Gewichtsverlagern beim Spuren-Folgen
      bodyTurnTimer -= dt;
      if (bodyTurnTimer <= 0) {
        bodyTurnTimer = randRange(rng, 2.4, 4.8);
        // Häufig sanft zur anderen Seite hinüberdrehen
        const preferFlip = Math.abs(targetBodyYaw) > 0.12 ? -Math.sign(targetBodyYaw) : rng() > 0.5 ? 1 : -1;
        targetBodyYaw = preferFlip * randRange(rng, 0.14, 0.34);
      }

      const prevBodyYaw = currentBodyYaw;
      currentBodyYaw = THREE.MathUtils.lerp(
        currentBodyYaw,
        targetBodyYaw,
        1 - Math.exp(-1.7 * dt)
      );
      const yawVel = dt > 0.0001 ? (currentBodyYaw - prevBodyYaw) / dt : 0;

      bodyTurnPivot.rotation.y = currentBodyYaw;
      // Leichtes natürliches Mitwiegen des Rumpfes beim Wenden
      torsoGroup.rotation.z = THREE.MathUtils.clamp(-yawVel * 0.14, -0.07, 0.07);
      torsoGroup.position.x = Math.sin(currentBodyYaw) * 0.03;

      // Kleine Schritt-/Tippel-Bewegung der Vorderpfoten, wenn sich der Körper dreht
      const turnActivity = THREE.MathUtils.clamp(Math.abs(yawVel) * 2.8, 0, 1);
      for (let i = 0; i < frontLegPivots.length; i++) {
        const stepWave = Math.sin(elapsed * 7.0 + phase + i * Math.PI);
        frontLegPivots[i].rotation.x = stepWave * 0.16 * turnActivity;
        frontLegPivots[i].position.y = 0.145 + Math.max(0, stepWave) * 0.016 * turnActivity;
      }
      for (let i = 0; i < hindLegPivots.length; i++) {
        const stepWave = Math.sin(elapsed * 7.0 + phase + (i + 1) * Math.PI);
        hindLegPivots[i].rotation.x = stepWave * 0.09 * turnActivity;
      }

      // Aktive Kopf-Suchbewegungen beim Herumschnüffeln
      headTargetTimer -= dt;
      if (headTargetTimer <= 0) {
        if (sniffMode === 'ground-sniff') {
          headTargetTimer = randRange(rng, 0.85, 1.85);
          // Kopf schnüffelt oft in Richtung der Körperdrehung und schwenkt links/rechts über den Boden
          targetHeadYaw = THREE.MathUtils.clamp(
            targetBodyYaw * 0.65 + randRange(rng, -0.45, 0.45),
            -0.58,
            0.58
          );
          targetHeadPitch = randRange(rng, 0.2, 0.4);
          targetHeadRoll = randRange(rng, -0.14, 0.14);
        } else {
          headTargetTimer = randRange(rng, 0.9, 1.6);
          targetHeadYaw = randRange(rng, -0.48, 0.48);
          targetHeadPitch = randRange(rng, -0.22, -0.05);
          targetHeadRoll = randRange(rng, -0.16, 0.16);
        }
      }

      // Rhythmische Schnüffel-Pulse (2–3 schnelle kleine Nasen-Wipper in Folge, dann kurz Ruhe)
      const sniffGate = Math.max(0, Math.sin(elapsed * 1.9 + phase));
      const sniffPulse = Math.sin(elapsed * 11.5 + phase) * sniffGate;

      const neckLerp = 1 - Math.exp(-3.2 * dt);
      const desiredNeckPitch = sniffMode === 'ground-sniff' ? 0.16 : -0.08;
      neckPivot.rotation.x = THREE.MathUtils.lerp(neckPivot.rotation.x, desiredNeckPitch, neckLerp);
      neckPivot.rotation.y = THREE.MathUtils.lerp(neckPivot.rotation.y, targetHeadYaw * 0.35, neckLerp);

      const headLerp = 1 - Math.exp(-4.2 * dt);
      const sweepOffset = Math.sin(elapsed * 2.1 + phase) * 0.08;
      headPivot.rotation.x = THREE.MathUtils.lerp(
        headPivot.rotation.x,
        targetHeadPitch + sniffPulse * 0.045,
        headLerp
      );
      headPivot.rotation.y = THREE.MathUtils.lerp(
        headPivot.rotation.y,
        targetHeadYaw * 0.65 + sweepOffset,
        headLerp
      );
      headPivot.rotation.z = THREE.MathUtils.lerp(headPivot.rotation.z, targetHeadRoll, headLerp);

      // Schnüffelnde Knopfnase
      nosePivot.position.y = nosePos.y + sniffPulse * 0.0065;
      nosePivot.scale.setScalar(1 + sniffPulse * 0.09);

      // Dezentes Ohrenwippen beim Schnuppern
      for (let i = 0; i < earPivots.length; i++) {
        const side = i === 0 ? -1 : 1;
        earPivots[i].rotation.x = Math.sin(elapsed * 3.0 + phase + i) * 0.07 + sniffPulse * 0.04;
        earPivots[i].rotation.z = side * -0.26 + Math.cos(elapsed * 2.4 + phase + i) * 0.04;
      }

      // Sanftes Blinzeln
      blinkTimer -= dt;
      if (blinkTimer <= 0 && blinkProg < 0) {
        blinkProg = 0;
        blinkTimer = randRange(rng, 2.5, 5.8);
      }
      let eyeScaleY = 1;
      if (blinkProg >= 0) {
        blinkProg += dt * 7.2;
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

export const BadgerPlugin: SceneObjectPlugin = {
  id: 'badger',
  label: 'Dachs',
  icon: '🦡',
  hint: 'Linie am Boden ziehen (Start = Schwanz → Ende = Kopf), um einen schnüffelnden Dachs auszurichten.',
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
    // Linie vom Start (Schwanz) zum Ende (Kopf) bestimmt exakt die Orientierung!
    const pt = lineDist > 0.12 ? startPos.clone().lerp(endPos, 0.45) : startPos;
    const facingY =
      lineDist > 0.12
        ? Math.atan2(dx, dz)
        : Math.atan2(-pt.x, 4.5 - pt.z) + randRange(rng, -0.5, 0.5);

    return buildBadgerInstance(instId, 'badger', seed, {
      x: pt.x,
      y: getHeightOnStroke('badger', pt, ctx.getGroundHeight),
      z: pt.z,
      facingY
    });
  },

  createFromData(instId: string, seed: number, data: Record<string, unknown>) {
    return buildBadgerInstance(instId, 'badger', seed, {
      x: Number(data.x ?? -1.5),
      y: Number(data.y ?? 0),
      z: Number(data.z ?? 2.2),
      facingY: Number(data.facingY ?? 0),
      scale: readScale(data)
    });
  }
};
