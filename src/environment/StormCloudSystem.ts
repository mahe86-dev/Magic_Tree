import * as THREE from 'three';
import type { CloudStrokeData } from '../core/AppState';
import type { WindSystem } from '../core/WindSystem';
import { createRng, randRange } from '../utils/rng';
import { CLOUD_SPHERE_RADIUS } from './CloudSystem';
import { averageAzimuth } from './skyMath';

interface StormFlashUniforms {
  uFlashOrigin: { value: THREE.Vector3 };
  uFlashIntensity: { value: number };
  uFlashRadius: { value: number };
  uFlashColor: { value: THREE.Color };
}

interface StormCloudEntry {
  id: string;
  pivot: THREE.Group;
  baseAzimuth: number;
  baseElevation: number;
  /** Lokale Ankerpunkte an der dunklen Wolkenunterseite für Blitze */
  anchorPoints: THREE.Vector3[];
  driftSpeed: number;
  swayPhase: number;
  swayAmplitude: number;
  topMat: THREE.MeshStandardMaterial;
  bellyMat: THREE.MeshStandardMaterial;
  flashUniforms: StormFlashUniforms;
  nextBoltTimer: number;
  flashIntensity: number;
}

interface ActiveLightningBolt {
  group: THREE.Group;
  coreMesh: THREE.Mesh;
  glowMesh: THREE.Mesh;
  coreMat: THREE.MeshBasicMaterial;
  glowMat: THREE.MeshBasicMaterial;
  cloud: StormCloudEntry;
  age: number;
  duration: number;
}

export interface LightningSegment {
  start: THREE.Vector3;
  end: THREE.Vector3;
  radiusStart: number;
  radiusEnd: number;
}

/**
 * Erzeugt ein realistisch gegabeltes Blitz-Skelett mit zackigem Hauptkanal,
 * 3–5 Haupt-Gabelungen und feinen Sekundär-Verzweigungen (wie bei echten Gewitterblitzen).
 */
export function generateForkedLightningSegments(
  origin: THREE.Vector3,
  target: THREE.Vector3,
  seed: number
): LightningSegment[] {
  const rng = createRng(seed);
  const segments: LightningSegment[] = [];

  const mainVec = target.clone().sub(origin);
  const totalLen = Math.max(8, mainVec.length());
  const mainDir = mainVec.clone().divideScalar(totalLen);
  const ref = Math.abs(mainDir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const sideA = new THREE.Vector3().crossVectors(mainDir, ref).normalize();
  const sideB = new THREE.Vector3().crossVectors(mainDir, sideA).normalize();

  // 1. Hauptkanal per organischem Zickzack + Midpoint-Ablenkung
  const mainSteps = 16;
  const mainPts: THREE.Vector3[] = [origin.clone()];
  let driftA = 0;
  let driftB = 0;

  for (let i = 1; i < mainSteps; i++) {
    const t = i / mainSteps;
    const envelope = Math.sin(t * Math.PI); // oben & unten verankert, dazwischen markante Zacken
    driftA = driftA * 0.55 + randRange(rng, -4.6, 4.6) * envelope;
    driftB = driftB * 0.55 + randRange(rng, -3.4, 3.4) * envelope;
    const pt = origin
      .clone()
      .lerp(target, t)
      .addScaledVector(sideA, driftA)
      .addScaledVector(sideB, driftB);
    mainPts.push(pt);
  }
  mainPts.push(target.clone());

  const baseCoreRadius = 0.24;
  for (let i = 0; i < mainPts.length - 1; i++) {
    const t0 = i / (mainPts.length - 1);
    const t1 = (i + 1) / (mainPts.length - 1);
    segments.push({
      start: mainPts[i],
      end: mainPts[i + 1],
      radiusStart: baseCoreRadius * THREE.MathUtils.lerp(1.15, 0.58, t0),
      radiusEnd: baseCoreRadius * THREE.MathUtils.lerp(1.15, 0.58, t1)
    });
  }

  // Hilfsfunktion: erzeugt eine natürlich abwärts gabelnde Seitenverzweigung
  const addBranch = (
    startPt: THREE.Vector3,
    parentDir: THREE.Vector3,
    length: number,
    steps: number,
    startRadius: number,
    allowSubFork: boolean
  ): void => {
    const forkAngle = randRange(rng, 0.36, 0.78);
    const forkAz = rng() * Math.PI * 2;
    const bSideA = new THREE.Vector3()
      .crossVectors(parentDir, Math.abs(parentDir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0))
      .normalize();
    const bSideB = new THREE.Vector3().crossVectors(parentDir, bSideA).normalize();

    const dir = parentDir
      .clone()
      .multiplyScalar(Math.cos(forkAngle))
      .addScaledVector(bSideA, Math.sin(forkAngle) * Math.cos(forkAz))
      .addScaledVector(bSideB, Math.sin(forkAngle) * Math.sin(forkAz));
    // Immer tendenziell abwärts gerichtet
    dir.y = Math.min(-0.42, dir.y);
    dir.normalize();

    let cur = startPt.clone();
    const stepLen = length / steps;

    for (let s = 0; s < steps; s++) {
      const t0 = s / steps;
      const t1 = (s + 1) / steps;
      const jitterDir = dir
        .clone()
        .addScaledVector(bSideA, randRange(rng, -0.42, 0.42))
        .addScaledVector(bSideB, randRange(rng, -0.32, 0.32));
      jitterDir.y = Math.min(-0.32, jitterDir.y);
      jitterDir.normalize();

      const next = cur.clone().addScaledVector(jitterDir, stepLen * randRange(rng, 0.8, 1.25));
      segments.push({
        start: cur.clone(),
        end: next.clone(),
        radiusStart: startRadius * THREE.MathUtils.lerp(1.0, 0.16, t0),
        radiusEnd: startRadius * THREE.MathUtils.lerp(1.0, 0.16, t1)
      });

      // Zarte Sekundär-Gabelung für authentische Verästelung
      if (allowSubFork && s >= 1 && s <= steps - 2 && rng() < 0.48) {
        addBranch(
          next,
          jitterDir,
          length * randRange(rng, 0.38, 0.56),
          Math.max(3, Math.floor(steps * 0.6)),
          startRadius * 0.52,
          false
        );
      }

      cur = next;
    }
  };

  // 2. 3–5 markante Haupt-Gabelungen entlang des Hauptkanals
  const forkCount = 3 + Math.floor(rng() * 3);
  const usedIdx = new Set<number>();
  for (let f = 0; f < forkCount; f++) {
    let idx = 2 + Math.floor(rng() * (mainSteps - 6));
    for (let tries = 0; tries < 5 && usedIdx.has(idx); tries++) {
      idx = 2 + Math.floor(rng() * (mainSteps - 6));
    }
    usedIdx.add(idx);
    const segDir = mainPts[idx + 1].clone().sub(mainPts[idx]).normalize();
    const remainFrac = 1 - idx / mainSteps;
    addBranch(
      mainPts[idx],
      segDir,
      totalLen * remainFrac * randRange(rng, 0.32, 0.56),
      5 + Math.floor(rng() * 4),
      baseCoreRadius * randRange(rng, 0.48, 0.68),
      f < 2
    );
  }

  return segments;
}

/**
 * Baut aus den Blitz-Segmenten eine kompakte 3D-Röhren-Geometrie (1 Draw-Call pro Ebene).
 */
function buildLightningTubeGeometry(
  segments: LightningSegment[],
  radiusScale: number
): THREE.BufferGeometry {
  const sides = 5;
  const positions: number[] = [];
  const indices: number[] = [];
  let vOff = 0;

  const dir = new THREE.Vector3();
  const sideA = new THREE.Vector3();
  const sideB = new THREE.Vector3();
  const p = new THREE.Vector3();

  for (const seg of segments) {
    dir.subVectors(seg.end, seg.start);
    if (dir.lengthSq() < 1e-4) continue;
    dir.normalize();

    const ref = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    sideA.crossVectors(dir, ref).normalize();
    sideB.crossVectors(dir, sideA).normalize();

    const r0 = seg.radiusStart * radiusScale;
    const r1 = seg.radiusEnd * radiusScale;

    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);

      p.copy(seg.start).addScaledVector(sideA, ca * r0).addScaledVector(sideB, sa * r0);
      positions.push(p.x, p.y, p.z);
    }
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);

      p.copy(seg.end).addScaledVector(sideA, ca * r1).addScaledVector(sideB, sa * r1);
      positions.push(p.x, p.y, p.z);
    }

    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      const a0 = vOff + i;
      const b0 = vOff + next;
      const a1 = vOff + sides + i;
      const b1 = vOff + sides + next;
      indices.push(a0, a1, b0, b0, a1, b1);
    }

    vOff += sides * 2;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Ergänzt ein Gewitterwolken-Material um lokal begrenztes Wetterleuchten rund um den
 * Blitz-Austrittspunkt, sodass niemals die gesamte Wolke gleichmäßig hell einfärbt.
 */
function applyLocalizedStormFlashShader(
  mat: THREE.MeshStandardMaterial,
  uniforms: StormFlashUniforms,
  flashWeight: number
): void {
  const tag = `storm_local_flash_${flashWeight.toFixed(2)}`;
  mat.customProgramCacheKey = () => tag;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFlashOrigin = uniforms.uFlashOrigin;
    shader.uniforms.uFlashIntensity = uniforms.uFlashIntensity;
    shader.uniforms.uFlashRadius = uniforms.uFlashRadius;
    shader.uniforms.uFlashColor = uniforms.uFlashColor;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vStormWorldPos;
      `
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        #include <worldpos_vertex>
        vStormWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform vec3 uFlashOrigin;
        uniform float uFlashIntensity;
        uniform float uFlashRadius;
        uniform vec3 uFlashColor;
        varying vec3 vStormWorldPos;
      `
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        #include <emissivemap_fragment>
        if (uFlashIntensity > 0.002) {
          float flashDist = distance(vStormWorldPos, uFlashOrigin);
          float t = clamp(1.0 - flashDist / max(1.0, uFlashRadius), 0.0, 1.0);
          float smoothFalloff = t * t * (3.0 - 2.0 * t) * t;
          float organic = 0.86 + 0.14 * sin(vStormWorldPos.x * 0.42 + vStormWorldPos.z * 0.38);
          totalEmissiveRadiance += uFlashColor * (uFlashIntensity * smoothFalloff * organic * ${flashWeight.toFixed(3)});
        }
      `
      );
  };
}

/**
 * Verwaltet dunkle, plastische Gewitterwolken am Himmel inkl. realistisch gegabelter
 * Hintergrund-Blitze (alle 10–20 Sekunden pro Wolke) und lokalem Wetterleuchten.
 */
export class StormCloudSystem {
  public readonly group = new THREE.Group();
  private clouds: StormCloudEntry[] = [];
  private activeBolts: ActiveLightningBolt[] = [];
  private puffGeometry = new THREE.IcosahedronGeometry(1, 2);
  private boltSeedCounter = 9100;

  constructor(
    scene: THREE.Scene,
    private readonly onLightningStrike?: (stereoPan: number) => void
  ) {
    this.group.name = 'StormCloudSystem';
    scene.add(this.group);
  }

  public syncStormClouds(
    strokes: CloudStrokeData[],
    palette: { tint: THREE.Color; shadow: THREE.Color; celestialDir: THREE.Vector3 }
  ): void {
    this.clear();
    for (const stroke of strokes) {
      if (stroke.points.length === 0) continue;
      this.buildStormCloudFromStroke(stroke, palette);
    }
  }

  public updatePalette(palette: {
    tint: THREE.Color;
    shadow: THREE.Color;
    celestialDir: THREE.Vector3;
  }): void {
    // Harmonische, dunkle Schiefergrau-Gewittertöne mit nur sanft abgedunkelter Unterseite
    const stormDarkBase = new THREE.Color(0x384152);

    for (const entry of this.clouds) {
      const dir = this.sphericalToVec(entry.baseAzimuth, entry.baseElevation, 1);
      const sunDot = THREE.MathUtils.clamp(dir.dot(palette.celestialDir) * 0.5 + 0.5, 0, 1);

      const topCol = stormDarkBase
        .clone()
        .lerp(palette.shadow, 0.30)
        .lerp(palette.tint, 0.12 + sunDot * 0.08);
      // Nur dezent (~16 %) dunkler als die Oberseite, damit kein harter Zweifarben-Kontrast entsteht
      const bellyCol = topCol.clone().multiplyScalar(0.84);

      entry.topMat.color.copy(topCol);
      entry.bellyMat.color.copy(bellyCol);
      entry.topMat.emissive.copy(topCol).multiplyScalar(0.15);
      entry.bellyMat.emissive.copy(bellyCol).multiplyScalar(0.14);
    }
  }

  public update(dt: number, wind: WindSystem): void {
    const safeDt = Math.min(dt, 0.1);
    const speedScale = 0.16 + wind.strength * 0.24;
    const ampScale = 0.65 + wind.strength * 0.5;

    for (const entry of this.clouds) {
      entry.swayPhase += safeDt * speedScale * entry.driftSpeed;
      entry.pivot.rotation.y = Math.sin(entry.swayPhase) * entry.swayAmplitude * ampScale;
      entry.pivot.position.y = Math.cos(entry.swayPhase * 0.72) * 0.65 * ampScale;

      // Zufälliges Blitz-Intervall von 10 bis 20 Sekunden pro Gewitterwolke
      entry.nextBoltTimer -= safeDt;
      if (entry.nextBoltTimer <= 0) {
        this.spawnLightningFromCloud(entry);
        entry.nextBoltTimer = 10 + Math.random() * 10;
      }

      // Lokales Wetterleuchten im Shader abklingen lassen (restliche Wolke bleibt dunkel)
      if (entry.flashIntensity > 0.001) {
        entry.flashIntensity = Math.max(0, entry.flashIntensity - safeDt * 3.8);
      } else {
        entry.flashIntensity = 0;
      }
      entry.flashUniforms.uFlashIntensity.value = entry.flashIntensity;
    }

    // Aktive Blitze animieren (realistisches Doppelflackern + weiches Nachglühen)
    for (let i = this.activeBolts.length - 1; i >= 0; i--) {
      const bolt = this.activeBolts[i];
      bolt.age += safeDt;
      if (bolt.age >= bolt.duration) {
        this.disposeBolt(bolt);
        this.activeBolts.splice(i, 1);
        continue;
      }

      const p = bolt.age / bolt.duration;
      let flicker: number;
      if (p < 0.14) {
        // Erster heller Hauptschlag
        flicker = 1.0;
      } else if (p < 0.25) {
        // Kurzer Einbruch zwischen erstem und zweitem Schlag
        flicker = 0.24;
      } else if (p < 0.42) {
        // Heller Nachschlag (typisch für echte Gewitterblitze!)
        flicker = 0.94;
      } else {
        // Sanftes Ausglühen
        flicker = Math.pow(1 - (p - 0.42) / 0.58, 1.8);
      }

      bolt.coreMat.opacity = Math.min(1, flicker * 1.05);
      bolt.glowMat.opacity = flicker * 0.68;
      bolt.cloud.flashIntensity = Math.max(bolt.cloud.flashIntensity, flicker * 0.92);
      bolt.cloud.flashUniforms.uFlashIntensity.value = bolt.cloud.flashIntensity;
    }
  }

  public getStormCloudCount(): number {
    return this.clouds.length;
  }

  public getActiveBoltCount(): number {
    return this.activeBolts.length;
  }

  /** Aktuelle Verschiebung durch das sanfte Schweben (für den Radiergummi) */
  public getDrift(id: string): THREE.Matrix4 | null {
    return this.clouds.find((c) => c.id === id)?.pivot.matrixWorld ?? null;
  }

  public clear(): void {
    for (const bolt of this.activeBolts) {
      this.disposeBolt(bolt);
    }
    this.activeBolts = [];

    for (const entry of this.clouds) {
      entry.topMat.dispose();
      entry.bellyMat.dispose();
      this.group.remove(entry.pivot);
    }
    this.clouds = [];
  }

  private buildStormCloudFromStroke(
    stroke: CloudStrokeData,
    palette: { tint: THREE.Color; shadow: THREE.Color; celestialDir: THREE.Vector3 }
  ): void {
    const rng = createRng(stroke.seed + 303);
    const pivot = new THREE.Group();

    const avgAz = averageAzimuth(stroke.points);
    let avgEl = 0;
    for (const p of stroke.points) avgEl += p.elevation;
    avgEl /= stroke.points.length;

    const flashUniforms: StormFlashUniforms = {
      uFlashOrigin: { value: new THREE.Vector3() },
      uFlashIntensity: { value: 0 },
      uFlashRadius: { value: 14.5 },
      uFlashColor: { value: new THREE.Color(0xc8e4ff) }
    };

    const topMat = new THREE.MeshStandardMaterial({
      color: 0x3b4455,
      emissive: 0x151a24,
      roughness: 0.97,
      metalness: 0.0,
      transparent: true,
      opacity: 0.93,
      fog: false
    });
    const bellyMat = new THREE.MeshStandardMaterial({
      color: 0x313947,
      emissive: 0x11161f,
      roughness: 0.98,
      metalness: 0.0,
      transparent: true,
      opacity: 0.95,
      fog: false
    });
    applyLocalizedStormFlashShader(topMat, flashUniforms, 0.72);
    applyLocalizedStormFlashShader(bellyMat, flashUniforms, 1.05);

    const cloudDist = CLOUD_SPHERE_RADIUS * 0.95;
    const sampled = this.resampleStroke(stroke.points, 14);
    const anchorPoints: THREE.Vector3[] = [];

    for (let i = 0; i < sampled.length; i++) {
      const pt = sampled[i];
      const t = sampled.length > 1 ? i / (sampled.length - 1) : 0.5;
      const taper = 0.62 + Math.sin(t * Math.PI) * 0.68;
      const basePos = this.sphericalToVec(pt.azimuth, pt.elevation, cloudDist + randRange(rng, -3, 3));
      anchorPoints.push(basePos.clone());

      // Mächtigere Gewitter-Wolkentürme oben + dunkler flacher Wolkenbauch unten
      const puffCount = 3 + Math.floor(rng() * 3);
      for (let j = 0; j < puffCount; j++) {
        const isBelly = j === 0;
        const mesh = new THREE.Mesh(this.puffGeometry, isBelly ? bellyMat : topMat);
        const rx = randRange(rng, 4.8, 9.6) * taper;
        const ry = isBelly ? randRange(rng, 1.8, 3.0) * taper : randRange(rng, 2.8, 5.4) * taper;
        const rz = randRange(rng, 4.0, 7.8) * taper;
        mesh.scale.set(rx, ry, rz);

        mesh.position.copy(basePos);
        mesh.position.x += randRange(rng, -4.6, 4.6);
        mesh.position.y += isBelly ? randRange(rng, -2.2, -1.0) : randRange(rng, 0.2, 3.4);
        mesh.position.z += randRange(rng, -4.6, 4.6);
        mesh.rotation.set(randRange(rng, 0, 1), randRange(rng, 0, Math.PI), randRange(rng, 0, 0.5));
        pivot.add(mesh);
      }
    }

    this.group.add(pivot);
    const entry: StormCloudEntry = {
      id: stroke.id,
      pivot,
      baseAzimuth: avgAz,
      baseElevation: avgEl,
      anchorPoints,
      driftSpeed: randRange(rng, 0.72, 1.18),
      swayPhase: rng() * Math.PI * 2,
      swayAmplitude: randRange(rng, 0.02, 0.034),
      topMat,
      bellyMat,
      flashUniforms,
      // Erster Blitz erscheint zeitnah (~3–6 s) nach dem Malen, danach alle 10–20 s!
      nextBoltTimer: 3.0 + Math.random() * 3.0,
      flashIntensity: 0
    };
    this.clouds.push(entry);
    this.updatePalette(palette);
  }

  private spawnLightningFromCloud(entry: StormCloudEntry): void {
    if (entry.anchorPoints.length === 0) return;

    // Zufälligen Ursprungspunkt an der Unterseite der Gewitterwolke wählen
    const localAnchor =
      entry.anchorPoints[Math.floor(Math.random() * entry.anchorPoints.length)].clone();
    entry.pivot.updateMatrixWorld(true);
    const origin = localAnchor.applyMatrix4(entry.pivot.matrixWorld);
    origin.y -= 2.2;

    // Einschlagsort irgendwo im fernen Hintergrund unterhalb/leicht seitlich der Wolke
    const horizDist = Math.max(58, Math.hypot(origin.x, origin.z));
    const baseAngle = Math.atan2(origin.x, -origin.z);
    const strikeAngle = baseAngle + (Math.random() - 0.5) * 0.28;
    const strikeDist = THREE.MathUtils.clamp(horizDist * (0.82 + Math.random() * 0.26), 56, 94);
    const target = new THREE.Vector3(
      Math.sin(strikeAngle) * strikeDist,
      -5.5,
      -Math.cos(strikeAngle) * strikeDist
    );

    const seed = ++this.boltSeedCounter * 79 + Math.floor(Math.random() * 997);
    const segments = generateForkedLightningSegments(origin, target, seed);

    const coreGeom = buildLightningTubeGeometry(segments, 1.0);
    const glowGeom = buildLightningTubeGeometry(segments, 2.8);

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xf7fbff,
      transparent: true,
      opacity: 1.0,
      fog: false
    });
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0x7eb8ff,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false
    });

    const coreMesh = new THREE.Mesh(coreGeom, coreMat);
    const glowMesh = new THREE.Mesh(glowGeom, glowMat);
    const boltGroup = new THREE.Group();
    boltGroup.add(glowMesh, coreMesh);
    this.group.add(boltGroup);

    entry.flashIntensity = 1.0;
    // Zentrum des Wetterleuchtens direkt im Wolkenbauch oberhalb des Blitzaustritts platzieren
    entry.flashUniforms.uFlashOrigin.value.set(origin.x, origin.y + 2.8, origin.z);
    entry.flashUniforms.uFlashRadius.value = 13.5 + Math.random() * 3.0;
    entry.flashUniforms.uFlashIntensity.value = entry.flashIntensity;

    this.activeBolts.push({
      group: boltGroup,
      coreMesh,
      glowMesh,
      coreMat,
      glowMat,
      cloud: entry,
      age: 0,
      duration: 0.46 + Math.random() * 0.14
    });

    // Fernen Donner mit passendem Stereo-Panorama anstoßen
    const pan = THREE.MathUtils.clamp(Math.sin(strikeAngle), -0.8, 0.8);
    this.onLightningStrike?.(pan);
  }

  private disposeBolt(bolt: ActiveLightningBolt): void {
    this.group.remove(bolt.group);
    bolt.coreMesh.geometry.dispose();
    bolt.glowMesh.geometry.dispose();
    bolt.coreMat.dispose();
    bolt.glowMat.dispose();
  }

  private resampleStroke(
    points: Array<{ azimuth: number; elevation: number }>,
    maxCount: number
  ): Array<{ azimuth: number; elevation: number }> {
    if (points.length <= maxCount) return points;
    const out: Array<{ azimuth: number; elevation: number }> = [];
    for (let i = 0; i < maxCount; i++) {
      const idx = Math.round((i / (maxCount - 1)) * (points.length - 1));
      out.push(points[idx]);
    }
    return out;
  }

  private sphericalToVec(azimuth: number, elevation: number, radius: number): THREE.Vector3 {
    const cosEl = Math.cos(elevation);
    return new THREE.Vector3(
      Math.sin(azimuth) * cosEl * radius,
      Math.sin(elevation) * radius,
      -Math.cos(azimuth) * cosEl * radius
    );
  }
}
