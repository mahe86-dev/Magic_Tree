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

type DeerVariant = 'fawn' | 'doe' | 'stag';

interface SerializedDeerData {
  x: number;
  y: number;
  z: number;
  facingY: number;
  scale?: number;
}

function buildDeerInstance(
  id: string,
  pluginId: string,
  variant: DeerVariant,
  seed: number,
  deerData: SerializedDeerData
): PlacedObjectInstance {
  const rng = createRng(seed);
  const root = new THREE.Group();
  root.name = id;
  root.position.set(deerData.x, deerData.y, deerData.z);
  root.rotation.y = deerData.facingY;
  root.scale.setScalar(deerData.scale ?? 1);

  const scale = variant === 'fawn' ? 0.58 : variant === 'doe' ? 0.94 : 1.12;
  const visual = new THREE.Group();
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

  const coatHex = variant === 'fawn' ? 0xc27b42 : variant === 'doe' ? 0xa66b3c : 0x7d4c2c;
  const coatMat = trackM(
    new THREE.MeshStandardMaterial({ color: coatHex, roughness: 0.88, metalness: 0.02 })
  );
  const bellyMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0xead8be, roughness: 0.92 })
  );
  const spotMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0xfff4e2, roughness: 0.85 })
  );
  const darkMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0x1c1512, roughness: 0.35 })
  );
  const antlerMat = trackM(
    new THREE.MeshStandardMaterial({ color: 0xdccbb0, roughness: 0.72, metalness: 0.04 })
  );

  // Körper-Gruppe
  const bodyGroup = new THREE.Group();
  visual.add(bodyGroup);

  // 1. Organisch geformter Rumpf aus sanft überlappenden Segmenten (Brust, Taille, Kruppe/Hinterteil)
  const chestCore = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.24, 16, 12)), coatMat);
  chestCore.scale.set(0.88, 0.96, 1.12);
  chestCore.position.set(0, 0.93, 0.22);
  chestCore.castShadow = true;
  chestCore.receiveShadow = true;
  bodyGroup.add(chestCore);

  const midTorso = new THREE.Mesh(trackG(new THREE.CylinderGeometry(0.205, 0.21, 0.44, 14)), coatMat);
  midTorso.rotation.x = Math.PI * 0.5;
  midTorso.scale.set(0.95, 1.0, 1.02);
  midTorso.position.set(0, 0.93, 0.0);
  midTorso.castShadow = true;
  midTorso.receiveShadow = true;
  bodyGroup.add(midTorso);

  const croup = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.23, 16, 12)), coatMat);
  croup.scale.set(0.9, 0.94, 1.14);
  croup.position.set(0, 0.94, -0.22);
  croup.castShadow = true;
  croup.receiveShadow = true;
  bodyGroup.add(croup);

  // Sanfter heller Unterbauch
  const belly = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.18, 12, 10)), bellyMat);
  belly.scale.set(0.86, 0.62, 1.62);
  belly.position.set(0, 0.81, 0.0);
  bodyGroup.add(belly);

  // 2. Fließend in Brust & Kruppe übergehende Vorder- und Hinterbeine
  const shoulderGeom = trackG(new THREE.SphereGeometry(0.125, 12, 10));
  const thighGeom = trackG(new THREE.SphereGeometry(0.145, 12, 10));
  const upperForeGeom = trackG(new THREE.CylinderGeometry(0.068, 0.044, 0.42, 8));
  const upperHindGeom = trackG(new THREE.CylinderGeometry(0.082, 0.048, 0.44, 8));
  const jointGeom = trackG(new THREE.SphereGeometry(0.046, 8, 8));
  const lowerLegGeom = trackG(new THREE.CylinderGeometry(0.04, 0.028, 0.46, 8));
  const hoofGeom = trackG(new THREE.CylinderGeometry(0.032, 0.038, 0.06, 8));

  for (const side of [-1, 1]) {
    // Vorderbein mit weicher Schulterpartie direkt im Brustkorb
    const frontLeg = new THREE.Group();
    frontLeg.position.set(side * 0.135, 0, 0.27);

    const shoulder = new THREE.Mesh(shoulderGeom, coatMat);
    shoulder.scale.set(0.75, 1.25, 0.95);
    shoulder.position.set(side * -0.015, 0.84, 0.01);
    shoulder.rotation.x = 0.12;
    shoulder.castShadow = true;
    frontLeg.add(shoulder);

    const upperF = new THREE.Mesh(upperForeGeom, coatMat);
    upperF.position.set(0, 0.64, -0.01);
    upperF.rotation.x = -0.08;
    upperF.castShadow = true;
    frontLeg.add(upperF);

    const kneeF = new THREE.Mesh(jointGeom, coatMat);
    kneeF.position.set(0, 0.45, -0.02);
    frontLeg.add(kneeF);

    const lowerF = new THREE.Mesh(lowerLegGeom, coatMat);
    lowerF.position.set(0, 0.24, 0.0);
    lowerF.rotation.x = 0.04;
    lowerF.castShadow = true;
    frontLeg.add(lowerF);

    const hoofF = new THREE.Mesh(hoofGeom, darkMat);
    hoofF.position.set(0, 0.03, 0.01);
    frontLeg.add(hoofF);

    bodyGroup.add(frontLeg);

    // Hinterbein mit muskulöser Keule (Oberschenkel) + charakteristischem Sprunggelenk
    const hindLeg = new THREE.Group();
    hindLeg.position.set(side * 0.14, 0, -0.24);

    const thigh = new THREE.Mesh(thighGeom, coatMat);
    thigh.scale.set(0.76, 1.28, 1.12);
    thigh.position.set(side * -0.02, 0.84, -0.02);
    thigh.rotation.x = -0.22;
    thigh.castShadow = true;
    hindLeg.add(thigh);

    const upperH = new THREE.Mesh(upperHindGeom, coatMat);
    upperH.position.set(0, 0.62, -0.06);
    upperH.rotation.x = 0.24;
    upperH.castShadow = true;
    hindLeg.add(upperH);

    const hock = new THREE.Mesh(jointGeom, coatMat);
    hock.position.set(0, 0.45, -0.11);
    hindLeg.add(hock);

    const lowerH = new THREE.Mesh(lowerLegGeom, coatMat);
    lowerH.position.set(0, 0.24, -0.08);
    lowerH.rotation.x = -0.12;
    lowerH.castShadow = true;
    hindLeg.add(lowerH);

    const hoofH = new THREE.Mesh(hoofGeom, darkMat);
    hoofH.position.set(0, 0.03, -0.05);
    hindLeg.add(hoofH);

    bodyGroup.add(hindLeg);
  }

  // 3. Dezenter, bündiger Spiegel & natürlich anliegendes kurzes Schwänzchen
  const rumpPatch = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.14, 12, 10)), bellyMat);
  rumpPatch.scale.set(0.95, 0.92, 0.42);
  rumpPatch.position.set(0, 0.91, -0.425);
  bodyGroup.add(rumpPatch);

  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.98, -0.455);
  bodyGroup.add(tailPivot);

  const tail = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.055, 8, 8)), coatMat);
  tail.scale.set(0.75, 1.75, 0.55);
  tail.position.set(0, -0.075, -0.015);
  tail.rotation.x = 0.16;
  tailPivot.add(tail);

  // Weißes Bambi-Punktemuster auf dem Rücken für das Rehkitz
  if (variant === 'fawn') {
    const spotGeom = trackG(new THREE.SphereGeometry(0.032, 8, 6));
    const spotCoords: Array<[number, number, number]> = [
      [-0.14, 1.11, 0.16],
      [0.14, 1.11, 0.14],
      [-0.17, 1.09, 0.01],
      [0.17, 1.09, -0.01],
      [-0.15, 1.1, -0.15],
      [0.15, 1.1, -0.17],
      [-0.11, 1.12, -0.28],
      [0.11, 1.12, -0.27],
      [-0.08, 1.14, 0.09],
      [0.08, 1.14, -0.07],
      [-0.07, 1.14, -0.22],
      [0.08, 1.13, 0.22]
    ];
    for (const [sx, sy, sz] of spotCoords) {
      const spot = new THREE.Mesh(spotGeom, spotMat);
      spot.position.set(sx, sy, sz);
      spot.scale.set(0.85, 0.42, 1.15);
      bodyGroup.add(spot);
    }
  }

  // 4. Beweglicher Hals & Kopf
  const neckPivot = new THREE.Group();
  neckPivot.position.set(0, 1.02, 0.34);
  bodyGroup.add(neckPivot);

  const neckRadiusBottom = variant === 'stag' ? 0.14 : 0.112;
  const neckRadiusTop = variant === 'stag' ? 0.092 : 0.078;
  const neckLen = variant === 'fawn' ? 0.44 : 0.56;
  const neck = new THREE.Mesh(
    trackG(new THREE.CylinderGeometry(neckRadiusTop, neckRadiusBottom, neckLen, 10)),
    coatMat
  );
  neck.position.set(0, neckLen * 0.44, 0.08);
  neck.rotation.x = 0.26;
  neck.castShadow = true;
  neckPivot.add(neck);

  const chestMane = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.125, 10, 8)), bellyMat);
  chestMane.scale.set(0.85, 1.25, 0.72);
  chestMane.position.set(0, 0.1, 0.11);
  neckPivot.add(chestMane);

  const headPivot = new THREE.Group();
  headPivot.position.set(0, neckLen * 0.87, 0.16);
  neckPivot.add(headPivot);

  const cranium = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.132, 14, 12)), coatMat);
  cranium.scale.set(0.92, 0.94, 1.24);
  cranium.castShadow = true;
  headPivot.add(cranium);

  const muzzle = new THREE.Mesh(trackG(new THREE.CylinderGeometry(0.05, 0.084, 0.22, 10)), coatMat);
  muzzle.rotation.x = Math.PI * 0.52;
  muzzle.position.set(0, -0.044, 0.17);
  headPivot.add(muzzle);

  const nose = new THREE.Mesh(trackG(new THREE.SphereGeometry(0.04, 8, 8)), darkMat);
  nose.scale.set(1.05, 0.8, 0.85);
  nose.position.set(0, -0.04, 0.28);
  headPivot.add(nose);

  const eyeGeom = trackG(new THREE.SphereGeometry(variant === 'fawn' ? 0.036 : 0.03, 10, 8));
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeom, darkMat);
    eye.position.set(side * 0.096, 0.02, 0.075);
    headPivot.add(eye);
  }

  const earGeom = trackG(new THREE.ConeGeometry(0.056, variant === 'fawn' ? 0.22 : 0.2, 6));
  earGeom.scale(0.65, 1.0, 0.45);
  const earPivots: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const earPivot = new THREE.Group();
    earPivot.position.set(side * 0.092, 0.1, -0.03);
    earPivot.rotation.z = side * -0.58;
    earPivot.rotation.x = -0.18;
    const ear = new THREE.Mesh(earGeom, coatMat);
    ear.position.y = 0.09;
    earPivot.add(ear);
    headPivot.add(earPivot);
    earPivots.push(earPivot);
  }

  // Verzweigtes Geweih für die männliche Form (Hirsch)
  if (variant === 'stag') {
    for (const side of [-1, 1]) {
      const mainCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.055, 0.11, 0.0),
        new THREE.Vector3(side * 0.16, 0.28, -0.04),
        new THREE.Vector3(side * 0.3, 0.48, -0.02),
        new THREE.Vector3(side * 0.36, 0.68, 0.08)
      ]);
      const mainBeam = new THREE.Mesh(
        trackG(new THREE.TubeGeometry(mainCurve, 12, 0.022, 6, false)),
        antlerMat
      );
      mainBeam.castShadow = true;
      headPivot.add(mainBeam);

      const tines: Array<[THREE.Vector3, THREE.Vector3]> = [
        [new THREE.Vector3(side * 0.13, 0.23, -0.02), new THREE.Vector3(side * 0.18, 0.36, 0.16)],
        [new THREE.Vector3(side * 0.24, 0.39, -0.03), new THREE.Vector3(side * 0.38, 0.54, 0.12)],
        [new THREE.Vector3(side * 0.32, 0.54, 0.02), new THREE.Vector3(side * 0.24, 0.72, -0.08)]
      ];
      for (const [p0, p1] of tines) {
        const tineCurve = new THREE.CatmullRomCurve3([
          p0,
          p0.clone().lerp(p1, 0.5).add(new THREE.Vector3(0, 0.04, 0)),
          p1
        ]);
        const tine = new THREE.Mesh(
          trackG(new THREE.TubeGeometry(tineCurve, 7, 0.015, 5, false)),
          antlerMat
        );
        tine.castShadow = true;
        headPivot.add(tine);
      }
    }
  }

  // Animationszustand: Abwechseln zwischen wachsamem Umschauen und ruhigem Grasen
  let stateMode: 'alert' | 'grazing' = rng() > 0.5 ? 'alert' : 'grazing';
  let stateTimer = randRange(rng, 2.8, 6.5);
  let targetHeadYaw = randRange(rng, -0.5, 0.5);
  let lookTimer = randRange(rng, 1.4, 3.5);
  let earTwitchTimer = randRange(rng, 1.5, 4.0);
  let earTwitchProg = -1;
  let hopTimer = randRange(rng, 4.0, 9.0);
  let hopProg = -1;
  const phase = rng() * Math.PI * 2;

  return {
    id,
    pluginId,
    seed,
    object3D: root,
    anchorPosition: root.position,
    data: deerData as unknown as Record<string, unknown>,
    update(dt: number, elapsed: number, _ctx: ObjectSceneContext) {
      const breath = Math.sin(elapsed * 1.9 + phase);
      midTorso.scale.set(0.95 + breath * 0.015, 1.0, 1.02 - breath * 0.012);
      tailPivot.rotation.z = Math.sin(elapsed * 3.6 + phase) * 0.18;

      stateTimer -= dt;
      if (stateTimer <= 0) {
        stateMode = stateMode === 'alert' ? 'grazing' : 'alert';
        stateTimer = stateMode === 'grazing' ? randRange(rng, 3.2, 6.0) : randRange(rng, 3.5, 7.2);
      }

      const targetNeckPitch = stateMode === 'grazing' ? 1.18 : 0.0;
      const targetHeadPitch = stateMode === 'grazing' ? 0.22 : 0.0;

      if (stateMode === 'alert') {
        lookTimer -= dt;
        if (lookTimer <= 0) {
          lookTimer = randRange(rng, 1.8, 4.2);
          targetHeadYaw = randRange(rng, -0.78, 0.78);
        }
      } else {
        targetHeadYaw = Math.sin(elapsed * 1.6 + phase) * 0.16;
      }

      const k = 1 - Math.exp(-3.0 * dt);
      neckPivot.rotation.x = THREE.MathUtils.lerp(neckPivot.rotation.x, targetNeckPitch, k);
      headPivot.rotation.x = THREE.MathUtils.lerp(
        headPivot.rotation.x,
        targetHeadPitch + (stateMode === 'grazing' ? Math.sin(elapsed * 5.2 + phase) * 0.08 : 0),
        k
      );
      headPivot.rotation.y = THREE.MathUtils.lerp(headPivot.rotation.y, targetHeadYaw, k);

      if (earTwitchProg < 0) {
        earTwitchTimer -= dt;
        if (earTwitchTimer <= 0) {
          earTwitchProg = 0;
          earTwitchTimer = randRange(rng, 2.2, 5.5);
        }
      } else {
        earTwitchProg += dt * 5.0;
        if (earTwitchProg >= 1) {
          earTwitchProg = -1;
          earPivots[0].rotation.z = 0.58;
          earPivots[1].rotation.z = -0.58;
        } else {
          const twitch = Math.sin(earTwitchProg * Math.PI * 2) * 0.22;
          earPivots[0].rotation.z = 0.58 + twitch;
          earPivots[1].rotation.z = -0.58 - twitch;
        }
      }

      if (variant === 'fawn' && stateMode === 'alert') {
        if (hopProg < 0) {
          hopTimer -= dt;
          if (hopTimer <= 0) {
            hopProg = 0;
            hopTimer = randRange(rng, 5.5, 11.0);
          }
        } else {
          hopProg += dt * 2.6;
          if (hopProg >= 1) {
            hopProg = -1;
            bodyGroup.position.y = 0;
          } else {
            bodyGroup.position.y = Math.sin(hopProg * Math.PI) * 0.26;
          }
        }
      } else {
        bodyGroup.position.y = THREE.MathUtils.lerp(bodyGroup.position.y, 0, 8 * dt);
      }
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    }
  };
}

function makeDeerPlugin(
  id: string,
  label: string,
  icon: string,
  hint: string,
  variant: DeerVariant
): SceneObjectPlugin {
  return {
    id,
    label,
    hint,
    icon,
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
      // Bei kurzem Einzeltipp wird eine natürliche Blickrichtung gewählt.
      const pt = lineDist > 0.12 ? startPos.clone().lerp(endPos, 0.45) : startPos;
      const facingY =
        lineDist > 0.12
          ? Math.atan2(dx, dz)
          : Math.atan2(-pt.x, 4.5 - pt.z) + randRange(rng, -0.5, 0.5);

      return buildDeerInstance(instId, id, variant, seed, {
        x: pt.x,
        y: getHeightOnStroke(id, pt, ctx.getGroundHeight),
        z: pt.z,
        facingY
      });
    },

    createFromData(instId: string, seed: number, data: Record<string, unknown>) {
      return buildDeerInstance(instId, id, variant, seed, {
        x: Number(data.x ?? 2),
        y: Number(data.y ?? 0),
        z: Number(data.z ?? 2),
        facingY: Number(data.facingY ?? 0),
        scale: readScale(data)
      });
    }
  };
}

export const FawnPlugin = makeDeerPlugin(
  'fawn',
  'Rehkitz',
  '🦌',
  'Linie am Boden ziehen (Start = Schwanz → Ende = Kopf), um ein geflecktes Rehkitz auszurichten.',
  'fawn'
);

export const DoePlugin = makeDeerPlugin(
  'doe',
  'Reh (♀)',
  '🤎',
  'Linie am Boden ziehen (Start = Schwanz → Ende = Kopf), um eine Reh-Ricke exakt auszurichten.',
  'doe'
);

export const StagPlugin = makeDeerPlugin(
  'stag',
  'Hirsch (♂)',
  '🫎',
  'Linie am Boden ziehen (Start = Schwanz → Ende = Kopf), um einen Hirsch mit Geweih auszurichten.',
  'stag'
);
