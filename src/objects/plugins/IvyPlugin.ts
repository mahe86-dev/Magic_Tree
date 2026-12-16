import * as THREE from 'three';
import type { WindSystem } from '../../core/WindSystem';
import type { SurfaceHit } from '../../editor/ProjectionMapper';
import { applyTopSnowShader, type SnowUniform } from '../../environment/snowShader';
import type { BranchSegment, TreeSkeleton } from '../../tree/types';
import { createRng, randRange } from '../../utils/rng';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';
import { findClosestSkeletonSegment, reattachSurfaceSpot, type TreeChange } from '../treeAttachment';

interface SerializedIvyNode {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

interface SerializedIvyVine {
  nodes: SerializedIvyNode[];
  thickness: number;
}

/**
 * Erzeugt eine charakteristische 5-lappige Efeublatt-Geometrie (Hedera helix)
 * mit leichter organischer 3D-Wölbung und sauber normierten UVs (0..1).
 */
function createIvyLeafGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Blattstiel-Ansatz bei (0, 0), Blatt wächst Richtung +Y (Spitze bei y = 1.0)
  shape.moveTo(0, 0.04);
  // Linker unterer Basislappen
  shape.quadraticCurveTo(-0.28, -0.06, -0.44, 0.14);
  shape.quadraticCurveTo(-0.34, 0.24, -0.32, 0.34);
  // Linker großer Seitenlappen
  shape.quadraticCurveTo(-0.58, 0.42, -0.56, 0.62);
  shape.quadraticCurveTo(-0.34, 0.64, -0.22, 0.68);
  // Hauptspitze oben
  shape.quadraticCurveTo(-0.14, 0.86, 0.0, 1.0);
  shape.quadraticCurveTo(0.14, 0.86, 0.22, 0.68);
  // Rechter großer Seitenlappen
  shape.quadraticCurveTo(0.34, 0.64, 0.56, 0.62);
  shape.quadraticCurveTo(0.58, 0.42, 0.32, 0.34);
  // Rechter unterer Basislappen
  shape.quadraticCurveTo(0.34, 0.24, 0.44, 0.14);
  shape.quadraticCurveTo(0.28, -0.06, 0, 0.04);

  const geom = new THREE.ShapeGeometry(shape, 2);
  const pos = geom.attributes.position;
  const uvs = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    // Feine, kleinteilige 3D-Wölbung des Efeublatts
    const archZ = Math.sin(Math.min(1, Math.max(0, y)) * Math.PI) * 0.08 - Math.abs(x) * 0.09;
    pos.setXYZ(i, x * 0.155, y * 0.17, archZ * 0.15);

    uvs[i * 2] = THREE.MathUtils.clamp((x + 0.6) / 1.2, 0, 1);
    uvs[i * 2 + 1] = THREE.MathUtils.clamp(y, 0, 1);
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Prozedurale Efeublatt-Textur: sattes, natürliches Efeu-Grün mit feinen hellen,
 * handförmig verzweigten Blattadern (überstrahlt auch bei Mittagssonne nicht).
 */
function createIvyLeafTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(size * 0.5, size * 0.72, 4, size * 0.5, size * 0.5, size * 0.65);
  grad.addColorStop(0, '#337034');
  grad.addColorStop(0.55, '#235627');
  grad.addColorStop(1, '#173e1c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Charakteristische feine helle Efeu-Blattadern vom Stiel in alle 5 Lappen
  ctx.strokeStyle = 'rgba(176, 214, 144, 0.72)';
  ctx.lineCap = 'round';
  const baseX = size * 0.5;
  const baseY = size * 0.92;
  const veins: Array<[number, number, number]> = [
    [size * 0.5, size * 0.08, 2.2],
    [size * 0.12, size * 0.38, 1.7],
    [size * 0.88, size * 0.38, 1.7],
    [size * 0.2, size * 0.78, 1.3],
    [size * 0.8, size * 0.78, 1.3]
  ];
  for (const [vx, vy, lw] of veins) {
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(baseX, baseY);
    ctx.lineTo(vx, vy);
    ctx.stroke();
  }

  // Feine Seitenadern an der Mittelrippe
  ctx.lineWidth = 1.0;
  ctx.strokeStyle = 'rgba(176, 218, 142, 0.45)';
  for (let i = 1; i <= 3; i++) {
    const sy = size * (0.72 - i * 0.16);
    const spread = size * (0.18 - i * 0.025);
    ctx.beginPath();
    ctx.moveTo(baseX, sy);
    ctx.lineTo(baseX - spread, sy - 6);
    ctx.moveTo(baseX, sy);
    ctx.lineTo(baseX + spread, sy - 6);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Erzeugt eine spiralförmig am Stamm/Ast hochkletternde Efeu-Ranke entlang der Baum-Skelettsegmente.
 */
function growSpiralTreeVine(
  startHit: SurfaceHit,
  skeleton: TreeSkeleton,
  maxClimbLength: number,
  twistSign: number,
  rng: () => number
): SerializedIvyNode[] {
  const startMatch = findClosestSkeletonSegment(startHit.position, skeleton);
  if (!startMatch) return [];

  // Kette aus aufsteigenden Segmenten sammeln (parent -> child)
  const chain: Array<{ seg: BranchSegment; tStart: number }> = [
    { seg: startMatch.seg, tStart: startMatch.t }
  ];
  let currentId = startMatch.seg.id;
  let climbed = startMatch.seg.start.distanceTo(startMatch.seg.end) * (1 - startMatch.t);

  while (climbed < maxClimbLength) {
    const children = skeleton.segments.filter((s) => s.parentId === currentId);
    if (children.length === 0) break;
    // Bevorzugt dickere / aufsteigende Fortsetzungen
    children.sort((a, b) => {
      const scoreA = a.radiusStart * 2 + (a.end.y - a.start.y) * 0.4 + rng() * 0.15;
      const scoreB = b.radiusStart * 2 + (b.end.y - b.start.y) * 0.4 + rng() * 0.15;
      return scoreB - scoreA;
    });
    const nextSeg = children[0];
    chain.push({ seg: nextSeg, tStart: 0 });
    climbed += nextSeg.start.distanceTo(nextSeg.end);
    currentId = nextSeg.id;
  }

  // Anfangswinkel aus der tatsächlichen Auftreff-Richtung am Stamm bestimmen
  const initRadial = startHit.position.clone().sub(startMatch.closestOnAxis);
  const segDir0 = startMatch.seg.end.clone().sub(startMatch.seg.start).normalize();
  const refUp = Math.abs(segDir0.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const basisU = new THREE.Vector3().crossVectors(segDir0, refUp).normalize();
  const basisV = new THREE.Vector3().crossVectors(segDir0, basisU).normalize();
  let angle = Math.atan2(initRadial.dot(basisV), initRadial.dot(basisU));

  const nodes: SerializedIvyNode[] = [];
  let accDist = 0;
  const stepLen = 0.2;
  const twistRate = randRange(rng, 0.85, 1.85) * twistSign; // Unregelmäßig-organische Spirale
  const wanderPhaseA = rng() * Math.PI * 2;
  const wanderPhaseB = rng() * Math.PI * 2;

  for (const link of chain) {
    const { seg, tStart } = link;
    const segVec = seg.end.clone().sub(seg.start);
    const segLen = segVec.length();
    if (segLen < 0.05) continue;
    const segDir = segVec.clone().divideScalar(segLen);
    const ref = Math.abs(segDir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const u = new THREE.Vector3().crossVectors(segDir, ref).normalize();
    const v = new THREE.Vector3().crossVectors(segDir, u).normalize();

    const remLen = segLen * (1 - tStart);
    const steps = Math.max(2, Math.ceil(remLen / stepLen));

    for (let s = 0; s <= steps; s++) {
      if (nodes.length > 0 && s === 0) continue;
      const frac = s / steps;
      const t = tStart + frac * (1 - tStart);
      const localStep = remLen / steps;
      if (s > 0) {
        accDist += localStep;
        const organicWander =
          Math.sin(accDist * 2.5 + wanderPhaseA) * 0.22 +
          Math.cos(accDist * 5.8 + wanderPhaseB) * 0.14;
        angle += localStep * twistRate + organicWander * localStep * 2.2;
      }
      if (accDist > maxClimbLength) break;

      const axisPt = seg.start.clone().lerp(seg.end, t);
      const r = THREE.MathUtils.lerp(seg.radiusStart, seg.radiusEnd, t) + 0.018;
      const normal = u
        .clone()
        .multiplyScalar(Math.cos(angle))
        .addScaledVector(v, Math.sin(angle))
        .normalize();
      const pos = axisPt.addScaledVector(normal, r);

      nodes.push({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        nx: normal.x,
        ny: normal.y,
        nz: normal.z
      });
    }
    if (accDist >= maxClimbLength) break;
  }

  return nodes;
}

/**
 * Erzeugt aus einer vom Nutzer über Baumrinde oder Stein gemalten 3D-Spur
 * organisch geschlängelte Efeu-Ranken (inkl. feiner Seitentriebe).
 */
function buildVinesFromPlacement(
  hits: SurfaceHit[],
  skeleton: TreeSkeleton | null,
  seed: number
): SerializedIvyVine[] {
  if (hits.length === 0) return [];
  const rng = createRng(seed);

  // Prüfen, ob der Treffer auf dem Baumstamm / einem Ast liegt
  const firstMatch = skeleton ? findClosestSkeletonSegment(hits[0].position, skeleton) : null;
  const isOnTree = firstMatch !== null && firstMatch.distToSurface < 0.42;

  // Gesamt-Spannweite des Strichs messen
  let pathLen = 0;
  for (let i = 1; i < hits.length; i++) {
    pathLen += hits[i].position.distanceTo(hits[i - 1].position);
  }

  const vines: SerializedIvyVine[] = [];

  // Fall 1: Kurzer Tipp auf den Baumstamm/Ast -> feine, unregelmäßig verzweigte Efeu-Ranken klettern hoch!
  if (isOnTree && skeleton && (hits.length < 2 || pathLen < 0.45)) {
    const mainSign = rng() > 0.5 ? 1 : -1;
    const mainNodes = growSpiralTreeVine(
      hits[0],
      skeleton,
      randRange(rng, 2.5, 4.1),
      mainSign,
      rng
    );
    if (mainNodes.length >= 2) {
      vines.push({ nodes: mainNodes, thickness: 0.014 });

      // 2–3 unregelmäßige kurze Seitentriebe entlang der Haupt-Ranke aussprießen lassen
      const offshootCount = 2 + Math.floor(rng() * 2);
      for (let o = 0; o < offshootCount; o++) {
        const pickIdx = Math.min(
          mainNodes.length - 2,
          Math.max(1, Math.floor(randRange(rng, 0.16, 0.78) * mainNodes.length))
        );
        const baseNode = mainNodes[pickIdx];
        const branchHit: SurfaceHit = {
          position: new THREE.Vector3(baseNode.x, baseNode.y, baseNode.z),
          normal: new THREE.Vector3(baseNode.nx, baseNode.ny, baseNode.nz).normalize()
        };
        const shoot = growSpiralTreeVine(
          branchHit,
          skeleton,
          randRange(rng, 0.55, 1.45),
          o % 2 === 0 ? -mainSign : mainSign,
          rng
        );
        if (shoot.length >= 2) {
          vines.push({ nodes: shoot, thickness: randRange(rng, 0.008, 0.011) });
        }
      }
    }
    // Zweite, asymmetrische Gegenranke von der Basis
    const sideNodes = growSpiralTreeVine(
      hits[0],
      skeleton,
      randRange(rng, 1.0, 2.2),
      -mainSign,
      rng
    );
    if (sideNodes.length >= 2) {
      vines.push({ nodes: sideNodes, thickness: 0.011 });
    }
    return vines;
  }

  // Fall 2: Kurzer Tipp auf einen Stein -> 3–4 asymmetrische, feine Klettertriebe über die Steinkuppe
  if (!isOnTree && (hits.length < 2 || pathLen < 0.32)) {
    const center = hits[0].position.clone();
    const norm = hits[0].normal.clone().normalize();
    const ref = Math.abs(norm.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const tangA = new THREE.Vector3().crossVectors(norm, ref).normalize();
    const tangB = new THREE.Vector3().crossVectors(norm, tangA).normalize();

    const tendrilCount = 3 + Math.floor(rng() * 2);
    let angleCursor = rng() * Math.PI * 2;
    for (let k = 0; k < tendrilCount; k++) {
      // Asymmetrische Winkelabstände & stark variierende Längen statt symmetrischem Stern
      angleCursor += randRange(rng, 1.0, 2.2);
      const len = randRange(rng, 0.24, 0.56);
      const curveTurn = randRange(rng, -0.75, 0.75);
      const wiggleFreq = randRange(rng, 1.5, 3.2);
      const wigglePhase = rng() * Math.PI * 2;
      const nodes: SerializedIvyNode[] = [];
      const steps = 6;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const curAngle = angleCursor + curveTurn * t * t;
        const wiggle = Math.sin(t * Math.PI * wiggleFreq + wigglePhase) * 0.055 * t;
        const dir = tangA
          .clone()
          .multiplyScalar(Math.cos(curAngle))
          .addScaledVector(tangB, Math.sin(curAngle));
        const side = tangA
          .clone()
          .multiplyScalar(-Math.sin(curAngle))
          .addScaledVector(tangB, Math.cos(curAngle));
        // Eng an die gerundete Steinoberfläche geschmiegt
        const p = center
          .clone()
          .addScaledVector(dir, t * len)
          .addScaledVector(side, wiggle)
          .addScaledVector(norm, 0.02 - t * t * len * 0.32);
        const n = norm.clone().addScaledVector(dir, t * 0.62).normalize();
        nodes.push({ x: p.x, y: p.y, z: p.z, nx: n.x, ny: n.y, nz: n.z });
      }
      vines.push({ nodes, thickness: randRange(rng, 0.0085, 0.0125) });
    }
    return vines;
  }

  // Fall 3: Gemalte Spur entlang Baumrinde oder Stein -> feine, organisch schlängelnde Haupt-Ranke + unregelmäßige Seitentriebe
  const ordered = [...hits];
  if (isOnTree && ordered[0].position.y > ordered[ordered.length - 1].position.y + 0.3) {
    ordered.reverse();
  }

  const mainNodes: SerializedIvyNode[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const phaseA = rng() * Math.PI * 2;
  const phaseB = rng() * Math.PI * 2;

  for (let i = 0; i < ordered.length; i++) {
    const h = ordered[i];
    const n = h.normal.clone().normalize();
    const t = ordered.length > 1 ? i / (ordered.length - 1) : 0;

    // Unregelmäßige organische Schlangenlinie parallel zur Oberfläche
    const ref = Math.abs(n.dot(up)) > 0.9 ? new THREE.Vector3(1, 0, 0) : up;
    const side = new THREE.Vector3().crossVectors(n, ref).normalize();
    const sway =
      Math.sin(t * Math.PI * 3.4 + phaseA) * 0.055 +
      Math.cos(t * Math.PI * 6.8 + phaseB) * 0.028;

    const p = h.position.clone().addScaledVector(n, 0.018).addScaledVector(side, sway);
    mainNodes.push({ x: p.x, y: p.y, z: p.z, nx: n.x, ny: n.y, nz: n.z });
  }
  if (mainNodes.length >= 2) {
    vines.push({ nodes: mainNodes, thickness: 0.0135 });
  }

  // 2–3 unregelmäßige, unterschiedlich lange Seitenranken aus der Hauptspur
  if (mainNodes.length >= 2) {
    const branchCount = mainNodes.length >= 4 ? 3 : 2;
    for (let b = 0; b < branchCount; b++) {
      const startIdx = Math.min(
        mainNodes.length - 2,
        Math.max(0, Math.floor(randRange(rng, 0.12, 0.82) * mainNodes.length))
      );
      const base = mainNodes[startIdx];
      const next = mainNodes[Math.min(mainNodes.length - 1, startIdx + 1)];
      const norm = new THREE.Vector3(base.nx, base.ny, base.nz).normalize();
      const fwd = new THREE.Vector3(next.x - base.x, next.y - base.y, next.z - base.z);
      if (fwd.lengthSq() < 1e-4) continue;
      fwd.normalize();
      const lateral = new THREE.Vector3().crossVectors(norm, fwd).normalize();
      const sideSign = rng() > 0.5 ? 1 : -1;
      const lateralMix = randRange(rng, 0.45, 0.95);

      const sideNodes: SerializedIvyNode[] = [base];
      const shootLen = randRange(rng, 0.24, 0.64);
      const shootSteps = 4;
      for (let s = 1; s <= shootSteps; s++) {
        const st = s / shootSteps;
        const dir = fwd
          .clone()
          .multiplyScalar(1 - lateralMix * 0.45)
          .addScaledVector(lateral, sideSign * lateralMix)
          .normalize();
        const p = new THREE.Vector3(base.x, base.y, base.z)
          .addScaledVector(dir, st * shootLen)
          .addScaledVector(norm, -st * st * 0.075);
        const sn = norm.clone().addScaledVector(lateral, sideSign * st * 0.3).normalize();
        sideNodes.push({ x: p.x, y: p.y, z: p.z, nx: sn.x, ny: sn.y, nz: sn.z });
      }
      vines.push({ nodes: sideNodes, thickness: randRange(rng, 0.008, 0.011) });
    }
  }

  return vines;
}

/**
 * Überträgt eine Ranke auf einen neu gewachsenen Baum. Solange die Rinde darunter noch da ist
 * (meist der Stamm), bleibt die Ranke liegen. Ab der Stelle, an der ihr Ast fehlt, klettert sie
 * auf dem neuen Baum weiter, statt quer durch die Luft zum nächsten Ast zu springen.
 */
function adaptVineToTree(
  vine: SerializedIvyVine,
  change: TreeChange,
  rng: () => number
): SerializedIvyVine | null {
  const nodeDist = (a: SerializedIvyNode, b: SerializedIvyNode): number =>
    Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

  const nodes: SerializedIvyNode[] = [];
  let moved = false;
  for (let i = 0; i < vine.nodes.length; i++) {
    const old = vine.nodes[i];
    const next = reattachSurfaceSpot(old, change) ?? old;
    const stepOld = i > 0 ? nodeDist(old, vine.nodes[i - 1]) : 0;
    const stepNew = i > 0 ? nodeDist(next, nodes[i - 1]) : 0;

    if (i > 0 && stepNew > stepOld * 1.6 + 0.12) {
      let remaining = 0;
      for (let k = i; k < vine.nodes.length; k++) {
        remaining += nodeDist(vine.nodes[k], vine.nodes[k - 1]);
      }
      const last = nodes[i - 1];
      const regrown = growSpiralTreeVine(
        {
          position: new THREE.Vector3(last.x, last.y, last.z),
          normal: new THREE.Vector3(last.nx, last.ny, last.nz)
        },
        change.current,
        remaining,
        rng() > 0.5 ? 1 : -1,
        rng
      );
      return { ...vine, nodes: [...nodes, ...regrown.slice(1)] };
    }

    if (nodeDist(next, old) > 1e-4) moved = true;
    nodes.push(next);
  }
  return moved ? { ...vine, nodes } : null;
}

function buildIvyInstance(
  id: string,
  seed: number,
  vines: SerializedIvyVine[],
  wind: WindSystem,
  snowUniform?: SnowUniform
): PlacedObjectInstance | null {
  const validVines = vines.filter((v) => v.nodes.length >= 2);
  if (validVines.length === 0) return null;

  const rng = createRng(seed);
  const group = new THREE.Group();
  group.name = id;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  // 1. Holzig-grüne Kletterranken
  const stemMat = new THREE.MeshStandardMaterial({
    color: 0x3b5229,
    roughness: 0.9,
    metalness: 0.02
  });
  materials.push(stemMat);

  // 2. Glänzende, 5-lappige Efeublätter mit Blattadern, Wind-Rascheln & Winter-Schnee!
  const leafGeom = createIvyLeafGeometry();
  geometries.push(leafGeom);

  const leafTex = createIvyLeafTexture();
  if (leafTex) textures.push(leafTex);

  const leafMat = new THREE.MeshStandardMaterial({
    ...(leafTex ? { map: leafTex } : {}),
    color: 0xffffff,
    roughness: 0.58,
    metalness: 0.02,
    side: THREE.DoubleSide
  });

  // Sanftes Wind-Rascheln der Efeublätter (Wurzel bleibt an der Ranke, Spitze raschelt!)
  leafMat.customProgramCacheKey = () => 'ivy_leaf_wind_v1';
  leafMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = wind.uniforms.uTime;
    shader.uniforms.uWindStrength = wind.uniforms.uWindStrength;
    shader.uniforms.uWindDir = wind.uniforms.uWindDir;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uTime;
        uniform float uWindStrength;
        uniform vec2 uWindDir;
      `
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        float leafTip = clamp(position.y / 0.22, 0.0, 1.0);
        vec4 iw = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float flutter = sin(uTime * 3.1 + iw.x * 2.3 + iw.y * 1.9 + iw.z * 2.1) * 0.022 * uWindStrength * leafTip;
        transformed.z += flutter;
        transformed.x += uWindDir.x * flutter * 0.5;
      `
      );
  };

  applyTopSnowShader(leafMat, snowUniform, {
    maxCover: 0.78,
    minSlopeY: 0.25,
    maxSlopeY: 0.76,
    cacheTag: 'ivy_leaf_snow'
  });
  materials.push(leafMat);

  interface LeafPlacement {
    pos: THREE.Vector3;
    normal: THREE.Vector3;
    tangent: THREE.Vector3;
    sideSign: number;
    tAlong: number;
    scale: number;
  }

  const leafPlacements: LeafPlacement[] = [];
  const anchorPos = new THREE.Vector3();
  let anchorCount = 0;

  for (const vine of validVines) {
    const pts = vine.nodes.map((n) => new THREE.Vector3(n.x, n.y, n.z));
    const norms = vine.nodes.map((n) => new THREE.Vector3(n.nx, n.ny, n.nz).normalize());

    for (const p of pts) {
      anchorPos.add(p);
      anchorCount++;
    }

    const curve = new THREE.CatmullRomCurve3(pts);
    const totalLen = Math.max(0.2, curve.getLength());
    const tubularSegs = Math.max(8, Math.min(44, Math.ceil(totalLen * 11)));
    const tubeGeom = new THREE.TubeGeometry(curve, tubularSegs, vine.thickness, 5, false);
    geometries.push(tubeGeom);

    const stemMesh = new THREE.Mesh(tubeGeom, stemMat);
    stemMesh.castShadow = true;
    stemMesh.receiveShadow = true;
    group.add(stemMesh);

    // Kleinteilige, unregelmäßige Blattverteilung: kleine Büschel, leichte Lücken & wechselnde Blattgrößen!
    let distCursor = randRange(rng, 0.02, 0.07);
    let lastSide = rng() > 0.5 ? 1 : -1;
    let safety = 0;

    while (distCursor <= totalLen && safety < 110) {
      safety++;
      const t = THREE.MathUtils.clamp(distCursor / totalLen, 0, 1);
      const pt = curve.getPoint(t);
      const tang = curve.getTangent(t).normalize();

      // Interpolierte Oberflächennormale aus den Stützknoten
      const fIdx = t * (norms.length - 1);
      const i0 = Math.floor(fIdx);
      const i1 = Math.min(norms.length - 1, i0 + 1);
      const norm = norms[i0].clone().lerp(norms[i1], fIdx - i0).normalize();

      // Meist wechselständig, aber gelegentlich asymmetrisch 2 Blätter auf derselben Seite
      lastSide = rng() < 0.74 ? -lastSide : lastSide;
      const taper = THREE.MathUtils.lerp(1.15, 0.46, Math.pow(t, 1.4));
      const baseScale = taper * randRange(rng, 0.52, 1.28);

      leafPlacements.push({
        pos: pt,
        normal: norm,
        tangent: tang,
        sideSign: lastSide,
        tAlong: t,
        scale: baseScale
      });

      // Unregelmäßige kleine Grüppchen aus 1–2 zusätzlichen feinen Blättchen
      if (rng() < 0.48 && t < 0.94) {
        const extraSide = rng() < 0.65 ? -lastSide : lastSide;
        leafPlacements.push({
          pos: pt.clone().addScaledVector(tang, randRange(rng, -0.04, 0.045)),
          normal: norm,
          tangent: tang,
          sideSign: extraSide,
          tAlong: t,
          scale: taper * randRange(rng, 0.44, 0.92)
        });
      }

      // Variabler Schrittabstand: mal dichtes Büschel, mal kurze sichtbare Rankenstelle
      const isSmallGap = rng() < 0.22;
      distCursor += isSmallGap ? randRange(rng, 0.11, 0.175) : randRange(rng, 0.042, 0.088);
    }
  }

  if (anchorCount > 0) {
    anchorPos.divideScalar(anchorCount);
  }

  // Alle Efeublätter in einem einzigen effizienten InstancedMesh rendern
  const inst = new THREE.InstancedMesh(leafGeom, leafMat, leafPlacements.length);
  inst.castShadow = true;
  inst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const basisX = new THREE.Vector3();
  const basisY = new THREE.Vector3();
  const basisZ = new THREE.Vector3();
  const rotMat = new THREE.Matrix4();
  const matureColors = [
    new THREE.Color(0xc4e0be),
    new THREE.Color(0xa6cf9f),
    new THREE.Color(0x94bf92),
    new THREE.Color(0xd2e7c2)
  ];
  const tipColor = new THREE.Color(0xcde8a4);
  const col = new THREE.Color();

  for (let i = 0; i < leafPlacements.length; i++) {
    const lp = leafPlacements[i];
    // Organisch unregelmäßige Ausrichtung & Neigung jedes einzelnen Blättchens
    const lateral = new THREE.Vector3().crossVectors(lp.normal, lp.tangent).normalize();
    const outAngle = randRange(rng, 0.22, 1.48) * lp.sideSign;

    basisY
      .copy(lp.tangent)
      .multiplyScalar(Math.cos(outAngle))
      .addScaledVector(lateral, Math.sin(outAngle))
      .addScaledVector(lp.normal, randRange(rng, 0.08, 0.44))
      .normalize();
    basisX.crossVectors(basisY, lp.normal).normalize();
    if (basisX.lengthSq() < 1e-4) {
      basisX.set(1, 0, 0);
    }
    basisZ.crossVectors(basisX, basisY).normalize();

    rotMat.makeBasis(basisX, basisY, basisZ);

    // Variabler Blattstiel-Abstand links/rechts von der Ranke für lockeres, wildes Gesamtbild
    const petioleOffset = lp.sideSign * randRange(rng, 0.006, 0.052);
    dummy.position
      .copy(lp.pos)
      .addScaledVector(lateral, petioleOffset)
      .addScaledVector(lp.normal, randRange(rng, 0.008, 0.028));
    dummy.quaternion.setFromRotationMatrix(rotMat);
    dummy.scale.set(
      lp.scale * randRange(rng, 0.82, 1.18),
      lp.scale * randRange(rng, 0.84, 1.2),
      lp.scale
    );
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);

    // Ältere Blätter unten dunkler, junge Triebspitzen oben frischer & heller
    col.copy(matureColors[Math.floor(rng() * matureColors.length)]);
    if (lp.tAlong > 0.65) {
      col.lerp(tipColor, (lp.tAlong - 0.65) * 1.4);
    }
    col.offsetHSL(randRange(rng, -0.02, 0.02), randRange(rng, -0.05, 0.06), randRange(rng, -0.06, 0.05));
    inst.setColorAt(i, col);
  }

  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  group.add(inst);

  return {
    id,
    pluginId: 'ivy',
    seed,
    object3D: group,
    anchorPosition: anchorPos,
    data: { vines: validVines },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    }
  };
}

export const IvyPlugin: SceneObjectPlugin = {
  id: 'ivy',
  label: 'Efeu',
  icon: '🌿',
  hint: 'Am Stamm, an Ästen oder über Steine streichen (oder kurz tippen) — Efeu rankt organisch hoch.',
  category: 'plants',
  placementMode: 'surface-paint',
  movement: 'fixed',
  canTurn: false,

  createFromPlacement(
    id: string,
    seed: number,
    payload: PlacementPayload,
    ctx: ObjectSceneContext
  ) {
    const hits = payload.surfaceHits ?? [];
    if (hits.length === 0) return null;
    const vines = buildVinesFromPlacement(hits, ctx.getSkeleton(), seed);
    return buildIvyInstance(id, seed, vines, ctx.wind, ctx.snowUniform);
  },

  createFromData(
    id: string,
    seed: number,
    data: Record<string, unknown>,
    ctx: ObjectSceneContext
  ) {
    const vines = Array.isArray(data.vines) ? (data.vines as SerializedIvyVine[]) : [];
    return buildIvyInstance(id, seed, vines, ctx.wind, ctx.snowUniform);
  },

  adaptDataToTree(data, seed, change) {
    const vines = Array.isArray(data.vines) ? (data.vines as SerializedIvyVine[]) : [];
    const rng = createRng(seed + 17);
    const adapted = vines.map((vine) => adaptVineToTree(vine, change, rng));
    if (adapted.every((vine) => vine === null)) return null;
    return { ...data, vines: vines.map((vine, i) => adapted[i] ?? vine) };
  }
};
