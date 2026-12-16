import * as THREE from 'three';
import { createRng, randRange } from '../utils/rng';
import type { TreeSpeciesId } from './types';

interface GeometryPiece {
  geom: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
}

/**
 * Fügt mehrere transformierte BufferGeometries (inkl. Normalen & UVs) in eine einzige
 * kompakte Geometrie für 1-Draw-Call-Instancing zusammen.
 */
function mergeGeometryPieces(pieces: GeometryPiece[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();
  let vertexOffset = 0;

  for (const { geom, matrix } of pieces) {
    const posAttr = geom.attributes.position;
    let normAttr = geom.attributes.normal;
    if (!normAttr) {
      geom.computeVertexNormals();
      normAttr = geom.attributes.normal;
    }
    const uvAttr = geom.attributes.uv;
    normalMat.getNormalMatrix(matrix);

    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(matrix);
      positions.push(v.x, v.y, v.z);

      n.fromBufferAttribute(normAttr, i).applyMatrix3(normalMat).normalize();
      normals.push(n.x, n.y, n.z);

      if (uvAttr) {
        uvs.push(uvAttr.getX(i), uvAttr.getY(i));
      } else {
        uvs.push(0.5, 0.5);
      }
    }

    const idxAttr = geom.index;
    if (idxAttr) {
      for (let i = 0; i < idxAttr.count; i++) {
        indices.push(vertexOffset + idxAttr.getX(i));
      }
    } else {
      for (let i = 0; i < posAttr.count; i++) {
        indices.push(vertexOffset + i);
      }
    }

    vertexOffset += posAttr.count;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  merged.setIndex(indices);
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Erzeugt eine gebogene, 3D-gewölbte Eichenblatt-Geometrie (typisch wellig gelappt, Quercus).
 */
function createOakLeafBladeGeometry(width = 0.24, length = 0.36): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  // Linke Eichenblatt-Lappen (3 sanfte Buchten)
  shape.quadraticCurveTo(-0.18, 0.14, -0.34, 0.24);
  shape.quadraticCurveTo(-0.22, 0.34, -0.24, 0.42);
  shape.quadraticCurveTo(-0.5, 0.52, -0.48, 0.64);
  shape.quadraticCurveTo(-0.26, 0.69, -0.26, 0.76);
  shape.quadraticCurveTo(-0.36, 0.86, -0.18, 0.94);
  // Abgerundete Spitze oben
  shape.quadraticCurveTo(0, 1.04, 0.18, 0.94);
  // Rechte Eichenblatt-Lappen
  shape.quadraticCurveTo(0.36, 0.86, 0.26, 0.76);
  shape.quadraticCurveTo(0.26, 0.69, 0.48, 0.64);
  shape.quadraticCurveTo(0.5, 0.52, 0.24, 0.42);
  shape.quadraticCurveTo(0.22, 0.34, 0.34, 0.24);
  shape.quadraticCurveTo(0.18, 0.14, 0, 0);

  const geom = new THREE.ShapeGeometry(shape, 2);
  const pos = geom.attributes.position;
  const uvs = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    // Organische Bogenkrümmung entlang der Mittelrippe + leichte V-Mulde
    const t = THREE.MathUtils.clamp(y, 0, 1);
    const archZ = Math.sin(t * Math.PI) * 0.055 - Math.abs(x) * 0.06;
    pos.setXYZ(i, x * width, y * length, archZ);
    uvs[i * 2] = THREE.MathUtils.clamp((x + 0.52) / 1.04, 0, 1);
    uvs[i * 2 + 1] = t;
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Erzeugt ein zartes, spitz-herzförmiges Birkenblatt (Betula).
 */
function createBirchLeafBladeGeometry(width = 0.19, length = 0.25): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(-0.32, 0.1, -0.46, 0.32);
  shape.quadraticCurveTo(-0.42, 0.52, -0.28, 0.68);
  shape.quadraticCurveTo(-0.14, 0.86, 0, 1.0);
  shape.quadraticCurveTo(0.14, 0.86, 0.28, 0.68);
  shape.quadraticCurveTo(0.42, 0.52, 0.46, 0.32);
  shape.quadraticCurveTo(0.32, 0.1, 0, 0);

  const geom = new THREE.ShapeGeometry(shape, 2);
  const pos = geom.attributes.position;
  const uvs = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const t = THREE.MathUtils.clamp(y, 0, 1);
    const archZ = Math.sin(t * Math.PI) * 0.04 - Math.abs(x) * 0.05;
    pos.setXYZ(i, x * width, y * length, archZ);
    uvs[i * 2] = THREE.MathUtils.clamp((x + 0.48) / 0.96, 0, 1);
    uvs[i * 2 + 1] = t;
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Erzeugt ein schmales, elegantes, spitz zulaufendes Weidenblatt (Salix).
 */
function createWillowLeafBladeGeometry(width = 0.085, length = 0.34): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(-0.42, 0.22, -0.34, 0.55);
  shape.quadraticCurveTo(-0.18, 0.82, 0, 1.0);
  shape.quadraticCurveTo(0.18, 0.82, 0.34, 0.55);
  shape.quadraticCurveTo(0.42, 0.22, 0, 0);

  const geom = new THREE.ShapeGeometry(shape, 2);
  const pos = geom.attributes.position;
  const uvs = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const t = THREE.MathUtils.clamp(y, 0, 1);
    // Anmutige leichte Biegung zur Blattspitze hin
    const archZ = Math.sin(t * Math.PI * 0.85) * 0.045 - t * t * 0.04;
    pos.setXYZ(i, x * width, y * length, archZ);
    uvs[i * 2] = THREE.MathUtils.clamp((x + 0.45) / 0.9, 0, 1);
    uvs[i * 2 + 1] = t;
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  return geom;
}

/** Einzelnes Blatt (bzw. Blütenblatt), das flach auf dem Boden liegen kann; Mittelpunkt im Ursprung */
export function createShedLeafGeometry(shape: TreeSpeciesId | 'petal'): THREE.BufferGeometry {
  let geom: THREE.BufferGeometry;
  let length: number;
  if (shape === 'petal') {
    length = 0.16;
    geom = new THREE.CircleGeometry(length / 2, 6);
    geom.scale(0.8, 1, 1);
    geom.translate(0, length / 2, 0);
  } else if (shape === 'birch') {
    length = 0.22;
    geom = createBirchLeafBladeGeometry(0.19, length);
  } else if (shape === 'willow') {
    length = 0.3;
    geom = createWillowLeafBladeGeometry(0.11, length);
  } else {
    length = 0.28;
    geom = createOakLeafBladeGeometry(0.2, length);
  }
  geom.translate(0, -length / 2, 0);
  geom.rotateX(-Math.PI / 2);
  return geom;
}

/**
 * Erzeugt ein echtes 3D-Laubzweig-Büschel aus räumlich gefächerten Einzelblättern
 * für Eiche (15 Blätter, voluminös), Birke (17 Blätter, luftig-voll) oder Weide (11 Blätter).
 * Die Einzelblätter behalten ihre feine, detailreiche Größe; das Volumen entsteht durch mehr Blätter pro Büschel.
 */
export function createRealisticBroadleafSprayGeometry(
  species: 'oak' | 'birch' | 'willow'
): THREE.BufferGeometry {
  const rng = createRng(species === 'oak' ? 401 : species === 'birch' ? 409 : 419);
  const blade =
    species === 'oak'
      ? createOakLeafBladeGeometry(0.3, 0.44)
      : species === 'birch'
        ? createBirchLeafBladeGeometry(0.24, 0.31)
        : createWillowLeafBladeGeometry(0.12, 0.42);

  const twigGeom = new THREE.CylinderGeometry(0.008, 0.014, 0.44, 4);
  twigGeom.translate(0, -0.02, 0);

  const pieces: GeometryPiece[] = [];
  const dummy = new THREE.Object3D();

  // Zarter verzweigter Zweigkern in der Mitte des Büschels (leicht nach unten hängend verankert)
  dummy.position.set(0, -0.04, 0);
  dummy.rotation.set(0.24, 0, 0.08);
  dummy.scale.set(1, 1, 1);
  dummy.updateMatrix();
  pieces.push({ geom: twigGeom, matrix: dummy.matrix.clone() });

  if (species === 'oak' || species === 'birch') {
    dummy.position.set(0.02, -0.06, -0.02);
    dummy.rotation.set(-0.32, 1.8, 0.28);
    dummy.scale.set(0.85, 0.78, 0.85);
    dummy.updateMatrix();
    pieces.push({ geom: twigGeom, matrix: dummy.matrix.clone() });
  }

  const leafCount = species === 'oak' ? 15 : species === 'birch' ? 17 : 11;
  const maxRadial = species === 'oak' ? 0.24 : species === 'birch' ? 0.22 : 0.14;
  // Büschel-Zentrum & Blätter sitzen überwiegend unterhalb der Ast-Oberseite (obere Astkante bleibt für Tiere frei)
  const minHeight = species === 'willow' ? -0.2 : -0.28;
  const maxHeight = species === 'willow' ? 0.12 : 0.1;

  for (let i = 0; i < leafCount; i++) {
    const t = i / (leafCount - 1);
    const goldenAngle = i * 2.39996 + randRange(rng, -0.24, 0.24);
    // Voluminöse 3D-Verteilung (unten/außen weiter ausladend, oben abgerundete Büschelkuppe)
    const domeWidth = Math.sin(Math.min(1, t * 0.92 + 0.12) * Math.PI);
    const radial = maxRadial * (0.38 + 0.68 * domeWidth) + randRange(rng, -0.025, 0.035);
    const height = THREE.MathUtils.lerp(minHeight, maxHeight, t) + randRange(rng, -0.035, 0.035);

    dummy.position.set(Math.cos(goldenAngle) * radial, height, Math.sin(goldenAngle) * radial);

    // Blätter fächern halbkugelig nach außen & leicht nach oben/unten für volle 3D-Tiefe
    const pitch =
      species === 'willow'
        ? randRange(rng, 0.85, 1.55)
        : THREE.MathUtils.lerp(1.32, 0.34, t) + randRange(rng, -0.24, 0.24);
    dummy.rotation.set(0, goldenAngle, 0);
    dummy.rotateX(pitch);
    dummy.rotateZ(randRange(rng, -0.38, 0.38));

    const s = randRange(rng, 0.8, 1.2) * THREE.MathUtils.lerp(1.06, 0.84, t);
    dummy.scale.set(s, s * randRange(rng, 0.9, 1.12), s);
    dummy.updateMatrix();
    pieces.push({ geom: blade, matrix: dummy.matrix.clone() });
  }

  const merged = mergeGeometryPieces(pieces);
  blade.dispose();
  twigGeom.dispose();
  return merged;
}

/**
 * Erzeugt einen filigranen, dicht benadelten Tannenzweig-Fächer (1 Haupttrieb + 4 Seitentriebe
 * + ~64 feine, im V-Winkel abstehende 3D-Einzelnadeln) für den realistischen Nadelbaum.
 */
export function createRealisticConiferSprayGeometry(): THREE.BufferGeometry {
  const rng = createRng(521);
  const pieces: GeometryPiece[] = [];
  const dummy = new THREE.Object3D();

  // Einzelne feine 3D-Nadel (leicht gekanteter schmaler Diamant-Streifen, Ursprung am Zweig)
  const needleGeom = new THREE.BufferGeometry();
  const nPos = new Float32Array([
    0.0, 0.0, 0.0,
    -0.015, 0.008, 0.075,
    0.015, 0.008, 0.075,
    0.0, 0.002, 0.21
  ]);
  const nUv = new Float32Array([
    0.5, 0.0,
    0.1, 0.4,
    0.9, 0.4,
    0.5, 1.0
  ]);
  needleGeom.setAttribute('position', new THREE.BufferAttribute(nPos, 3));
  needleGeom.setAttribute('uv', new THREE.BufferAttribute(nUv, 2));
  needleGeom.setIndex([0, 2, 1, 1, 2, 3]);
  needleGeom.computeVertexNormals();

  // Schlanker Zweigtrieb
  const shootGeom = new THREE.CylinderGeometry(0.009, 0.017, 1.0, 4);
  shootGeom.rotateX(Math.PI * 0.5); // entlang +Z
  shootGeom.translate(0, 0, 0.5);

  const addNeedledShoot = (
    origin: THREE.Vector3,
    yaw: number,
    pitch: number,
    length: number,
    needlePairs: number,
    needleScale: number
  ): void => {
    const shootGroup = new THREE.Object3D();
    shootGroup.position.copy(origin);
    shootGroup.rotation.set(pitch, yaw, 0);
    shootGroup.updateMatrix();

    // Zweig-Kern
    dummy.position.set(0, 0, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, length);
    dummy.updateMatrix();
    pieces.push({
      geom: shootGeom,
      matrix: shootGroup.matrix.clone().multiply(dummy.matrix)
    });

    // Dichte Nadelpaare links, rechts und leicht nach oben entlang des Triebs
    for (let i = 0; i < needlePairs; i++) {
      const t = (i + 0.4) / needlePairs;
      const z = t * length;
      const taper = THREE.MathUtils.lerp(1.05, 0.58, t * t) * needleScale;

      for (const side of [-1, 1]) {
        dummy.position.set(side * 0.006, 0.004, z);
        dummy.rotation.set(
          randRange(rng, -0.45, -0.1), // leicht nach oben gewinkelt
          side * randRange(rng, 0.52, 0.92), // fischgrätenartig nach vorn-außen
          side * randRange(rng, -0.25, 0.25)
        );
        dummy.scale.set(taper, taper, taper * randRange(rng, 0.85, 1.2));
        dummy.updateMatrix();
        pieces.push({
          geom: needleGeom,
          matrix: shootGroup.matrix.clone().multiply(dummy.matrix)
        });
      }

      // Obere Mittel-Nadel bei jedem zweiten Schritt für echtes rundes Tannen-Volumen
      if (i % 2 === 0) {
        dummy.position.set(0, 0.01, z);
        dummy.rotation.set(randRange(rng, -0.78, -0.42), randRange(rng, -0.22, 0.22), 0);
        dummy.scale.set(taper * 0.9, taper * 0.9, taper * 0.95);
        dummy.updateMatrix();
        pieces.push({
          geom: needleGeom,
          matrix: shootGroup.matrix.clone().multiply(dummy.matrix)
        });
      }
    }
  };

  // Haupttrieb + 4 gefächerte Seitentriebe
  addNeedledShoot(new THREE.Vector3(0, 0, -0.08), 0, -0.04, 0.98, 9, 1.05);
  addNeedledShoot(new THREE.Vector3(0.02, 0, 0.18), 0.56, 0.05, 0.68, 6, 0.92);
  addNeedledShoot(new THREE.Vector3(-0.02, 0, 0.18), -0.56, 0.05, 0.68, 6, 0.92);
  addNeedledShoot(new THREE.Vector3(0.02, 0.01, -0.02), 0.98, 0.1, 0.54, 5, 0.85);
  addNeedledShoot(new THREE.Vector3(-0.02, 0.01, -0.02), -0.98, 0.1, 0.54, 5, 0.85);

  const merged = mergeGeometryPieces(pieces);
  needleGeom.dispose();
  shootGeom.dispose();
  return merged;
}

/**
 * Erzeugt einen realistischen, fein beblätterten Trauerweiden-Vorhangstrang
 * (Ursprung oben bei y=0, hängt bis y=-1.0 herunter — kompatibel mit dem hängenden Wind-Shader!).
 */
export function createRealisticWillowStrandGeometry(): THREE.BufferGeometry {
  const rng = createRng(613);
  const pieces: GeometryPiece[] = [];
  const dummy = new THREE.Object3D();

  // Sehr schlanker hängender Zweigfaden
  const stemGeom = new THREE.CylinderGeometry(0.008, 0.004, 1.0, 4, 4);
  stemGeom.translate(0, -0.5, 0);
  dummy.position.set(0, 0, 0);
  dummy.rotation.set(0, 0, 0);
  dummy.scale.set(1, 1, 1);
  dummy.updateMatrix();
  pieces.push({ geom: stemGeom, matrix: dummy.matrix.clone() });

  // 22 feine, schmale Weidenblättchen wechselständig den Strang hinunter
  const leafGeom = createWillowLeafBladeGeometry(0.068, 0.18);
  const count = 22;
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const y = -t * 0.96;
    const yaw = i * 2.15 + randRange(rng, -0.3, 0.3);

    dummy.position.set(Math.cos(yaw) * 0.008, y, Math.sin(yaw) * 0.008);
    dummy.rotation.set(0, yaw, 0);
    // Blätter hängen elegant schräg nach unten (PI = gerade runter, ~2.45 = leicht abstehend)
    dummy.rotateX(randRange(rng, 2.25, 2.68));
    dummy.rotateZ(randRange(rng, -0.22, 0.22));

    const taper = THREE.MathUtils.lerp(1.05, 0.65, t);
    dummy.scale.set(taper, taper * randRange(rng, 0.85, 1.2), taper);
    dummy.updateMatrix();
    pieces.push({ geom: leafGeom, matrix: dummy.matrix.clone() });
  }

  const merged = mergeGeometryPieces(pieces);
  stemGeom.dispose();
  leafGeom.dispose();
  return merged;
}

/**
 * Prozedurale, helle Botanik-Blatttextur (Mittelrippe, feine Seitenadern & sanfte Blattrand-Tiefe).
 * Wird mit den artspezifischen Instanzfarben multipliziert, damit jede Baumart ihre
 * charakteristische Farbpalette behält und dennoch feine Blattstrukturen zeigt.
 */
export function createRealisticFoliageTexture(species: TreeSpeciesId): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  if (species === 'pine') {
    // Nadelverlauf: dunklere Basis am Zweig, hellere frische Nadelspitze
    const grad = ctx.createLinearGradient(0, size, 0, 0);
    grad.addColorStop(0.0, '#9eb39c');
    grad.addColorStop(0.55, '#d6e6d0');
    grad.addColorStop(1.0, '#f3ffeb');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(size * 0.5, size);
    ctx.lineTo(size * 0.5, 2);
    ctx.stroke();
  } else {
    // Laubblatt-Helligkeitskarte: satter Mittelton + helle Mittelrippe & feine Seitenadern
    const grad = ctx.createLinearGradient(0, size, 0, 0);
    grad.addColorStop(0.0, '#b8cca8');
    grad.addColorStop(0.5, '#dbead0');
    grad.addColorStop(1.0, '#f2fce6');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Dezente Blattrand-Schattierung für 3D-Plastizität
    const edgeGrad = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.15, size * 0.5, size * 0.5, size * 0.62);
    edgeGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.12)');
    edgeGrad.addColorStop(1.0, 'rgba(40, 72, 36, 0.24)');
    ctx.fillStyle = edgeGrad;
    ctx.fillRect(0, 0, size, size);

    // Mittelrippe
    ctx.strokeStyle = 'rgba(248, 255, 232, 0.78)';
    ctx.lineWidth = species === 'willow' ? 2.4 : 2.0;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(size * 0.5, size * 0.96);
    ctx.lineTo(size * 0.5, size * 0.08);
    ctx.stroke();

    // Feine gefiederte Seitenadern
    const veinPairs = species === 'oak' ? 4 : species === 'birch' ? 5 : 4;
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(242, 255, 224, 0.55)';
    for (let i = 0; i < veinPairs; i++) {
      const yStart = size * (0.82 - i * (0.58 / veinPairs));
      const span = size * (species === 'willow' ? 0.2 : 0.34 - Math.abs(i - 1.5) * 0.04);
      const yEnd = yStart - size * 0.14;
      ctx.beginPath();
      ctx.moveTo(size * 0.5, yStart);
      ctx.lineTo(size * 0.5 - span, yEnd);
      ctx.moveTo(size * 0.5, yStart);
      ctx.lineTo(size * 0.5 + span, yEnd);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
