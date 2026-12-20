import * as THREE from 'three';
import { applyTopSnowShader, type SnowUniform } from '../../environment/snowShader';
import { createRng, randRange } from '../../utils/rng';
import { readScale } from '../objectPose';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';

export type StoneVariety = 'granite' | 'basalt' | 'sandstone' | 'limestone' | 'quartz';

export interface SerializedStoneData {
  x: number;
  y: number;
  z: number;
  radiusX: number;
  radiusY: number;
  radiusZ: number;
  rotY: number;
  /** Optionale 8-Winkel-Silhouettenfaktoren aus der 2D-Zeichnung (0.65..1.45) */
  profile?: number[];
  scale?: number;
}

interface StoneStyleDef {
  baseColor: string;
  accentA: string;
  accentB: string;
  roughness: number;
  metalness: number;
  subdiv: number;
  angularity: number;
  layered?: boolean;
  columnar?: boolean;
  crystals?: boolean;
}

const STONE_STYLES: Record<StoneVariety, StoneStyleDef> = {
  granite: {
    baseColor: '#767d82',
    accentA: '#545b61',
    accentB: '#aeb5b8',
    roughness: 0.9,
    metalness: 0.04,
    subdiv: 2,
    angularity: 0.16
  },
  basalt: {
    baseColor: '#363b42',
    accentA: '#22262c',
    accentB: '#525963',
    roughness: 0.84,
    metalness: 0.1,
    subdiv: 1,
    angularity: 0.24,
    columnar: true
  },
  sandstone: {
    baseColor: '#be8a58',
    accentA: '#94613b',
    accentB: '#ddb27c',
    roughness: 0.95,
    metalness: 0.01,
    subdiv: 2,
    angularity: 0.12,
    layered: true
  },
  limestone: {
    baseColor: '#cbc6ba',
    accentA: '#9f998d',
    accentB: '#eae5da',
    roughness: 0.93,
    metalness: 0.02,
    subdiv: 2,
    angularity: 0.18
  },
  quartz: {
    baseColor: '#565c66',
    accentA: '#3b4049',
    accentB: '#cfd7e3',
    roughness: 0.87,
    metalness: 0.06,
    subdiv: 2,
    angularity: 0.18,
    crystals: true
  }
};

function createProceduralStoneTexture(variety: StoneVariety, seed: number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const style = STONE_STYLES[variety];
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rng = createRng(seed + variety.charCodeAt(0) * 137);
  ctx.fillStyle = style.baseColor;
  ctx.fillRect(0, 0, size, size);

  if (variety === 'sandstone') {
    // Warme horizontale Sedimentschichten
    for (let y = 0; y < size; y += 5) {
      ctx.fillStyle = rng() > 0.45 ? style.accentA : style.accentB;
      ctx.globalAlpha = randRange(rng, 0.18, 0.45);
      ctx.fillRect(0, y, size, randRange(rng, 2, 6));
    }
    ctx.globalAlpha = 1;
  } else if (variety === 'granite') {
    // Typische gesprenkelte Feldspat-/Quarz-/Glimmer-Körnung
    for (let i = 0; i < 420; i++) {
      ctx.fillStyle = rng() > 0.5 ? style.accentA : style.accentB;
      ctx.globalAlpha = randRange(rng, 0.25, 0.72);
      const r = randRange(rng, 0.8, 2.4);
      ctx.fillRect(rng() * size, rng() * size, r, r);
    }
    ctx.globalAlpha = 1;
  } else if (variety === 'basalt') {
    // Scharfe dunkle Bruchlinien & feiner vulkanischer Schimmer
    for (let i = 0; i < 48; i++) {
      ctx.strokeStyle = rng() > 0.5 ? style.accentA : style.accentB;
      ctx.globalAlpha = randRange(rng, 0.22, 0.52);
      ctx.lineWidth = randRange(rng, 1, 2.2);
      const x = rng() * size;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + randRange(rng, -10, 10), size);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else if (variety === 'limestone') {
    // Helle verwitterte Adern & Kalkflecken
    for (let i = 0; i < 70; i++) {
      ctx.fillStyle = rng() > 0.4 ? style.accentB : style.accentA;
      ctx.globalAlpha = randRange(rng, 0.15, 0.38);
      ctx.beginPath();
      ctx.ellipse(rng() * size, rng() * size, randRange(rng, 5, 18), randRange(rng, 3, 10), rng() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else {
    // Quarz-Fels: dunkles alpines Gestein mit hellen, milchig-weißen Quarzadern
    for (let i = 0; i < 34; i++) {
      ctx.strokeStyle = rng() > 0.3 ? '#e4ecf5' : style.accentB;
      ctx.globalAlpha = randRange(rng, 0.18, 0.44);
      ctx.lineWidth = randRange(rng, 0.8, 2.0);
      ctx.beginPath();
      ctx.moveTo(rng() * size, rng() * size);
      ctx.lineTo(rng() * size, rng() * size);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Erzeugt eine typische 6-seitige Bergkristall-Geometrie:
 * gerader hexagonaler Prismen-Schaft + kurze 6-seitige Pyramidenspitze.
 */
function createBergkristallGeometry(radius = 0.068, shaftHeight = 0.19, tipHeight = 0.075): THREE.BufferGeometry {
  const sides = 6;
  const positions: number[] = [];
  const uvs: number[] = [];
  const baseY = -0.05; // Leicht im Fels verwurzelt
  const shoulderY = shaftHeight;
  const apexY = shaftHeight + tipHeight;

  const ringPts: Array<{ x: number; z: number }> = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    // Minimale natürliche Facetten-Variation wie bei echtem Bergkristall
    const r = radius * (i % 2 === 0 ? 1.04 : 0.96);
    ringPts.push({ x: Math.cos(a) * r, z: Math.sin(a) * r });
  }

  for (let i = 0; i < sides; i++) {
    const p0 = ringPts[i];
    const p1 = ringPts[(i + 1) % sides];
    const u0 = i / sides;
    const u1 = (i + 1) / sides;

    // 6-seitiger Prismen-Mantel (2 Dreiecke pro Facette, sauber nach außen orientiert)
    positions.push(
      p0.x, baseY, p0.z,
      p0.x, shoulderY, p0.z,
      p1.x, shoulderY, p1.z,

      p0.x, baseY, p0.z,
      p1.x, shoulderY, p1.z,
      p1.x, baseY, p1.z
    );
    uvs.push(
      u0, 0.0,
      u0, 0.72,
      u1, 0.72,

      u0, 0.0,
      u1, 0.72,
      u1, 0.0
    );

    // Kurze 6-seitige Bergkristall-Spitze
    positions.push(
      p0.x, shoulderY, p0.z,
      0, apexY, 0,
      p1.x, shoulderY, p1.z
    );
    uvs.push(
      u0, 0.72,
      (u0 + u1) * 0.5, 1.0,
      u1, 0.72
    );
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Prozedurale Bergkristall-Textur: milchig-weiß an der Basis,
 * glasklar-schimmernd mit feinen Einschlüssen zur Spitze hin.
 */
function createBergkristallTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Unten (y=height im Canvas -> v=0) milchig-weiß, oben (v=1) klar-eisig glänzend
  const grad = ctx.createLinearGradient(0, 128, 0, 0);
  grad.addColorStop(0.0, '#ffffff');
  grad.addColorStop(0.32, '#eaf2f9');
  grad.addColorStop(0.7, '#d8e9f5');
  grad.addColorStop(1.0, '#f7fbff');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 128);

  // Feine innere Quarz-Schlieren / Lichtreflexe
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 8; i++) {
    ctx.beginPath();
    ctx.moveTo(6 + i * 7, 120 - i * 4);
    ctx.lineTo(14 + i * 6, 30 + (i % 3) * 18);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Formt aus der gezeichneten 2D-Fläche (Breite, Höhe, Silhouetten-Profil) und der
 * Gesteinsart einen charakteristischen, geschlossenen 3D-Felsen.
 */
function createSculptedStoneGeometry(
  variety: StoneVariety,
  data: SerializedStoneData,
  seed: number
): THREE.BufferGeometry {
  const style = STONE_STYLES[variety];
  const geom = new THREE.IcosahedronGeometry(1, style.subdiv);
  const pos = geom.attributes.position;

  const p1 = (seed % 997) * 0.17;
  const p2 = ((seed * 31) % 991) * 0.23;
  const profile = data.profile && data.profile.length === 8 ? data.profile : null;
  // Tiefer Bodensockel sorgt dafür, dass der Stein auch an Hängen fest im Boden sitzt (kein schwebender Schatten!)
  const embedDepth = Math.max(0.24, data.radiusY * 0.36, Math.max(data.radiusX, data.radiusZ) * 0.2);

  for (let i = 0; i < pos.count; i++) {
    const origY = pos.getY(i);
    let x = pos.getX(i);
    let y = origY;
    let z = pos.getZ(i);

    // 2D-Silhouetten-Profil aus der Nutzerzeichnung anwenden (XY-Ebene im Stein-Koordinatensystem)
    if (profile) {
      const ang = Math.atan2(y, x); // -PI..PI
      const norm = ((ang + Math.PI) / (Math.PI * 2)) * 8;
      const i0 = Math.floor(norm) % 8;
      const i1 = (i0 + 1) % 8;
      const frac = norm - Math.floor(norm);
      const profScale = profile[i0] * (1 - frac) + profile[i1] * frac;
      x *= profScale;
      y *= profScale;
      z *= 0.85 + profScale * 0.18;
    }

    // Gesteinsspezifische Charakterform
    const n1 = Math.sin(x * 3.1 + p1) * Math.cos(y * 2.9 + p2) * Math.sin(z * 3.3 + p1);
    const n2 = Math.cos(x * 5.7 - p2) * Math.sin(z * 5.1 + p1);
    let disp = 1 + (n1 * 0.65 + n2 * 0.35) * style.angularity;

    if (style.layered) {
      // Sandstein: sanfte waagerechte Schichtstufen & etwas flachere Oberseite
      const strata = Math.sin(y * 9.5 + p1) * 0.065;
      disp += strata;
      if (y > 0.55) y = 0.55 + (y - 0.55) * 0.55;
    } else if (style.columnar) {
      // Basalt: leicht prismatisch-kantige Flanken & abgeflachte Deckfläche
      const hexFacet = Math.cos(Math.atan2(z, x) * 6 + p1) * 0.08;
      disp += hexFacet;
      if (y > 0.62) y = 0.62 + (y - 0.62) * 0.42;
    }

    x *= disp * data.radiusX;
    z *= disp * data.radiusZ;

    // Saubere Verankerung im Boden:
    // Oberer Teil (origY >= -0.22) wächst organisch ab y=0 nach oben bis ~1.35*radiusY;
    // Unterer Sockel (origY < -0.22) reicht solide bis -embedDepth in den Waldboden.
    let finalY: number;
    if (origY >= -0.22) {
      const t = (y + 0.22) / 1.22;
      finalY = Math.max(-0.02, t * disp * data.radiusY * 1.32);
    } else {
      const underT = Math.min(1, (-0.22 - origY) / 0.78);
      finalY = -underT * embedDepth;
      // Sockel leicht stabil halten, damit der Stein satt auf dem Boden aufsitzt
      const flare = 1 + (1 - underT) * 0.04;
      x *= flare;
      z *= flare;
    }

    pos.setXYZ(i, x, finalY, z);
  }

  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

function buildStoneInstance(
  id: string,
  pluginId: string,
  variety: StoneVariety,
  seed: number,
  data: SerializedStoneData,
  snowUniform?: SnowUniform
): PlacedObjectInstance {
  const style = STONE_STYLES[variety];
  const group = new THREE.Group();
  group.name = id;
  group.position.set(data.x, data.y, data.z);
  group.rotation.y = data.rotY;
  group.scale.setScalar(data.scale ?? 1);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const rockGeom = createSculptedStoneGeometry(variety, data, seed);
  geometries.push(rockGeom);

  const tex = createProceduralStoneTexture(variety, seed);
  if (tex) textures.push(tex);

  const rockMat = new THREE.MeshStandardMaterial({
    ...(tex ? { map: tex } : {}),
    color: tex ? 0xffffff : style.baseColor,
    roughness: style.roughness,
    metalness: style.metalness,
    flatShading: true
  });
  applyTopSnowShader(rockMat, snowUniform, {
    maxCover: 0.9,
    minSlopeY: 0.25,
    maxSlopeY: 0.72,
    cacheTag: `stone_${variety}_snow`
  });
  materials.push(rockMat);

  const rockMesh = new THREE.Mesh(rockGeom, rockMat);
  rockMesh.castShadow = true;
  rockMesh.receiveShadow = true;
  group.add(rockMesh);

  // Quarz-Fels: kurze, glasklare 6-seitige Bergkristall-Drusen direkt aus der Felsoberfläche wachsen lassen!
  let crystalMat: THREE.MeshPhysicalMaterial | null = null;
  if (style.crystals) {
    const rng = createRng(seed + 77);
    const crystalGeom = createBergkristallGeometry(0.068, 0.17, 0.068);
    geometries.push(crystalGeom);

    const crystalTex = createBergkristallTexture();
    if (crystalTex) textures.push(crystalTex);

    crystalMat = new THREE.MeshPhysicalMaterial({
      ...(crystalTex ? { map: crystalTex } : {}),
      color: 0xf4f9ff,
      emissive: new THREE.Color(0xd8ecff),
      emissiveIntensity: 0.08,
      roughness: 0.08,
      metalness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      reflectivity: 0.95,
      transparent: true,
      opacity: 0.8,
      flatShading: true
    });
    materials.push(crystalMat);

    // Geeignete Oberflächen-Punkte oberhalb des Bodens (obere 55% des sichtbaren Felsens) sammeln
    const posAttr = rockGeom.attributes.position;
    const normAttr = rockGeom.attributes.normal;
    rockGeom.computeBoundingBox();
    const bbox = rockGeom.boundingBox!;
    const minAnchorY = Math.max(0.12, bbox.max.y * 0.42);
    const candidates: Array<{ pos: THREE.Vector3; normal: THREE.Vector3 }> = [];
    for (let i = 0; i < posAttr.count; i++) {
      const vy = posAttr.getY(i);
      const ny = normAttr.getY(i);
      if (vy >= minAnchorY && ny > 0.25) {
        candidates.push({
          pos: new THREE.Vector3(posAttr.getX(i), vy, posAttr.getZ(i)),
          normal: new THREE.Vector3(normAttr.getX(i), ny, normAttr.getZ(i)).normalize()
        });
      }
    }

    const up = new THREE.Vector3(0, 1, 0);
    // Kürzere, gedrungenere Proportionen (echte Bergkristall-Gruppe statt langer Stacheln)
    const scaleBase = Math.max(0.5, Math.min(1.15, Math.cbrt(data.radiusX * data.radiusY * data.radiusZ) * 0.85));
    const clusterCount = Math.min(candidates.length, 2 + Math.floor(rng() * 2));
    const usedIndices = new Set<number>();

    for (let c = 0; c < clusterCount; c++) {
      let pickIdx = Math.floor(rng() * candidates.length);
      for (let attempt = 0; attempt < 8 && usedIndices.has(pickIdx); attempt++) {
        pickIdx = Math.floor(rng() * candidates.length);
      }
      usedIndices.add(pickIdx);
      const anchor = candidates[pickIdx];

      // Pro Druse 1 Hauptkristall + 1–2 kürzere, leicht geneigte Nebenkristalle
      const subCount = 2 + Math.floor(rng() * 2);
      for (let k = 0; k < subCount; k++) {
        const isMain = k === 0;
        const crystal = new THREE.Mesh(crystalGeom, crystalMat);
        const jitter = isMain
          ? new THREE.Vector3(0, 0, 0)
          : new THREE.Vector3(
              randRange(rng, -0.07, 0.07) * scaleBase,
              randRange(rng, -0.03, 0.02) * scaleBase,
              randRange(rng, -0.07, 0.07) * scaleBase
            );
        crystal.position
          .copy(anchor.pos)
          .add(jitter)
          .addScaledVector(anchor.normal, -0.025 * scaleBase);

        const spread = isMain ? 0.14 : 0.42;
        const dir = anchor.normal
          .clone()
          .add(new THREE.Vector3(randRange(rng, -spread, spread), 0.22, randRange(rng, -spread, spread)))
          .normalize();
        crystal.quaternion.setFromUnitVectors(up, dir);
        crystal.rotateY(rng() * Math.PI * 2);

        const s = scaleBase * (isMain ? randRange(rng, 0.85, 1.15) : randRange(rng, 0.52, 0.82));
        crystal.scale.set(s * randRange(rng, 0.88, 1.12), s * randRange(rng, 0.78, 1.12), s * randRange(rng, 0.88, 1.12));
        // Klarer Bergkristall wirft keinen harten opaken Stachel-Schatten
        crystal.castShadow = false;
        crystal.receiveShadow = true;
        group.add(crystal);
      }
    }
  }

  const pulsePhase = (seed % 314) * 0.02;

  return {
    id,
    pluginId,
    seed,
    object3D: group,
    anchorPosition: group.position,
    data: data as unknown as Record<string, unknown>,
    update(_dt: number, elapsed: number, ctx: ObjectSceneContext) {
      if (!crystalMat) return;
      // Tagsüber dezent klar-glänzend, nachts sanfter Mondlicht-Kristallschimmer
      const nightGlow = ctx.isNight() ? 0.34 : 0.06;
      crystalMat.emissiveIntensity = nightGlow * (0.85 + 0.15 * Math.sin(elapsed * 1.4 + pulsePhase));
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    }
  };
}

function makeStonePlugin(
  id: string,
  label: string,
  icon: string,
  hint: string,
  variety: StoneVariety
): SceneObjectPlugin {
  return {
    id,
    label,
    hint,
    icon,
    category: 'stones',
    placementMode: 'ground-shape',
    movement: 'ground',
    waterHabit: 'stands',
    canTurn: true,

    createFromPlacement(
      instId: string,
      seed: number,
      payload: PlacementPayload,
      ctx: ObjectSceneContext
    ) {
      const shape = payload.stoneShape;
      if (!shape) return null;
      const data: SerializedStoneData = {
        x: shape.position.x,
        y: shape.position.y,
        z: shape.position.z,
        radiusX: shape.radiusX,
        radiusY: shape.radiusY,
        radiusZ: shape.radiusZ,
        rotY: shape.rotY,
        profile: shape.profile
      };
      return buildStoneInstance(instId, id, variety, seed, data, ctx.snowUniform);
    },

    createFromData(
      instId: string,
      seed: number,
      raw: Record<string, unknown>,
      ctx: ObjectSceneContext
    ) {
      const data: SerializedStoneData = {
        x: Number(raw.x ?? 3),
        y: Number(raw.y ?? 0),
        z: Number(raw.z ?? 3),
        radiusX: Math.max(0.18, Number(raw.radiusX ?? 0.6)),
        radiusY: Math.max(0.14, Number(raw.radiusY ?? 0.4)),
        radiusZ: Math.max(0.18, Number(raw.radiusZ ?? 0.6)),
        rotY: Number(raw.rotY ?? 0),
        profile: Array.isArray(raw.profile) ? (raw.profile as number[]) : undefined,
        scale: readScale(raw)
      };
      return buildStoneInstance(instId, id, variety, seed, data, ctx.snowUniform);
    }
  };
}

export const GranitePlugin = makeStonePlugin(
  'granite',
  'Granit',
  '🪨',
  'Groben Umriss oder Fläche am Boden malen — daraus entsteht ein gesprenkelter Granit-Findling in deiner Form.',
  'granite'
);

export const BasaltPlugin = makeStonePlugin(
  'basalt',
  'Basalt',
  '⬛',
  'Fläche am Boden malen — daraus entsteht ein dunkler, scharfkantiger Basalt-Felsen.',
  'basalt'
);

export const SandstonePlugin = makeStonePlugin(
  'sandstone',
  'Sandstein',
  '🏜️',
  'Umriss am Boden malen — daraus entsteht ein warmer, geschichteter Sandstein-Block.',
  'sandstone'
);

export const LimestonePlugin = makeStonePlugin(
  'limestone',
  'Kalkstein',
  '⬜',
  'Umriss am Boden malen — daraus entsteht ein heller, verwitterter Kalkstein-Felsen.',
  'limestone'
);

export const QuartzPlugin = makeStonePlugin(
  'quartz',
  'Quarz-Fels',
  '💎',
  'Umriss am Boden malen — daraus entsteht ein dunkler Felsen mit klaren 6-seitigen Bergkristall-Spitzen.',
  'quartz'
);

/**
 * Erzeugt die harmonischen 11 Default-Granitsteine rund um die Waldlichtung
 * als reguläre Baukasten-Objekte (löschbar, bemalbar mit Moos & bei Baumwechsel wieder vorhanden).
 */
export function createDefaultClearingStonePayloads(
  getGroundHeight: (x: number, z: number) => number
): Array<{ pluginId: string; seed: number; payload: PlacementPayload }> {
  const rng = createRng(888);
  const items: Array<{ pluginId: string; seed: number; payload: PlacementPayload }> = [];

  for (let i = 0; i < 11; i++) {
    const r = randRange(rng, 3.8, 12.0);
    const a = (i / 11) * Math.PI * 2 + randRange(rng, -0.25, 0.25);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const y = getGroundHeight(x, z);

    items.push({
      pluginId: 'granite',
      seed: 900 + i * 37,
      payload: {
        stoneShape: {
          position: new THREE.Vector3(x, y - 0.04, z),
          radiusX: randRange(rng, 0.42, 0.96),
          radiusY: randRange(rng, 0.28, 0.62),
          radiusZ: randRange(rng, 0.4, 0.88),
          rotY: randRange(rng, 0, Math.PI * 2)
        }
      }
    });
  }

  return items;
}
