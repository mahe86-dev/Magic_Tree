import * as THREE from 'three';
import type { WindSystem } from '../core/WindSystem';
import { applyTopSnowShader, type SnowUniform } from '../environment/snowShader';
import { createRng, randRange } from '../utils/rng';
import { BarkCutter } from './barkCut';
import { createBarkMaterial } from './BarkMaterial';
import {
  createRealisticBroadleafSprayGeometry,
  createRealisticConiferSprayGeometry,
  createRealisticFoliageTexture,
  createRealisticWillowStrandGeometry
} from './RealisticFoliage';
import { shuffled, SeasonalFoliage, type LeafLayer, type LeafTint } from './SeasonalFoliage';
import { buildVolumeFromSketch, type VolumeEnvelope } from './SketchToVolume';
import { SPECIES_CONFIGS, type SpeciesConfig } from './species';
import type {
  BranchNode,
  BranchSegment,
  FoliageStyle,
  GeneratedTree,
  PerchPoint,
  Season,
  TreeSkeleton,
  TreeSketchData,
  TreeSpeciesId
} from './types';

interface GrowthNode {
  id: number;
  parentId: number | null;
  position: THREE.Vector3;
  dir: THREE.Vector3;
  radius: number;
  depth: number;
  isTrunk: boolean;
  isGuideBranch: boolean;
  children: number[];
}

/**
 * Erzeugt aus einer 2D-Skizze + Baumart einen vollständigen 3D-Märchenbaum:
 * - Volumetrisches Ast-Skelett (Space Colonization / Etagen-Wuchs)
 * - Verjüngtes 3D-Rindenmesh inkl. Wurzelanläufen
 * - InstancedMesh-Laub (inkl. Weiden-Vorhängen / Nadel-Etagen) mit Wind-Vertex-Shader
 * - Extrahierte Sitzpunkte (PerchPoints) für Eule & Spatzen
 */
export function generateTreeFromSketch(
  species: TreeSpeciesId,
  sketch: TreeSketchData,
  seed: number,
  wind?: WindSystem,
  snowUniform?: SnowUniform,
  foliageStyle: FoliageStyle = 'realistic',
  season: Season = 'summer'
): GeneratedTree {
  const cfg = SPECIES_CONFIGS[species];
  const rng = createRng(seed);
  const envelope = buildVolumeFromSketch(sketch, cfg.depthFactor);

  // 1. Ast-Skelett generieren
  const nodes =
    cfg.growthStyle === 'conifer'
      ? growConiferSkeleton(envelope, cfg, rng)
      : growColonizedSkeleton(envelope, cfg, rng, seed);

  // 2. Realistische Pipe-Model-Radien von den Spitzen zum Stamm berechnen
  computePipeRadii(nodes, cfg);

  // 3. Wurzelanläufe am Stammfuß ergänzen
  const rootPoints = addRootFlares(nodes, cfg, rng);

  // 4. Segmente, Bounds & Sitzpunkte (PerchPoints) extrahieren
  const skeleton = buildSkeletonMetadata(species, nodes, rootPoints, envelope);

  // 5. 3D-Geometrie für Stamm & Äste aufbauen
  const group = new THREE.Group();
  group.name = `Tree_${species}`;

  const barkGeometry = buildBranchGeometry(skeleton.segments, skeleton.nodes);
  const barkMaterial = createBarkMaterial(species, snowUniform);
  const barkMesh = new THREE.Mesh(barkGeometry, barkMaterial);
  barkMesh.castShadow = true;
  barkMesh.receiveShadow = true;
  barkMesh.name = 'TreeBark';
  group.add(barkMesh);

  // 6. Prozedurales Laub (InstancedMesh + Wind-Shader + oberseitiger Schneefilm)
  const foliageMaterials: THREE.MeshStandardMaterial[] = [];
  const leafLayers = buildLeafLayers(
    skeleton,
    envelope,
    cfg,
    rng,
    wind,
    snowUniform,
    foliageStyle,
    foliageMaterials
  );
  const foliage = new SeasonalFoliage(skeleton, leafLayers, foliageStyle, season);
  group.add(foliage.group);

  // 7. Durchgehende, flache 3D-Schneedecke über den Oberseiten der Hauptäste & Wurzelanläufe
  const snowBlanket = buildContinuousBranchSnowBlanket(skeleton, rng, snowUniform);
  if (snowBlanket) {
    snowBlanket.visible = (snowUniform?.value ?? 0) > 0.02;
    group.add(snowBlanket);
  }

  const cutters = [barkMesh, ...(snowBlanket ? [snowBlanket] : [])].map((mesh) => new BarkCutter(mesh));

  let xRayActive = false;
  const setFoliageXRay = (enabled: boolean): void => {
    xRayActive = enabled;
    for (const mat of foliageMaterials) {
      mat.transparent = enabled;
      mat.opacity = enabled ? 0.2 : 1.0;
      mat.depthWrite = !enabled;
      mat.needsUpdate = true;
    }
    if (snowBlanket) {
      snowBlanket.visible = !enabled && (snowUniform?.value ?? 0) > 0.02;
    }
  };

  const updateSnowVisibility = (snowAmount: number): void => {
    if (snowBlanket) {
      snowBlanket.visible = !xRayActive && snowAmount > 0.02;
    }
  };

  const dispose = (): void => {
    for (const cutter of cutters) cutter.dispose();
    barkGeometry.dispose();
    barkMaterial.map?.dispose();
    barkMaterial.bumpMap?.dispose();
    barkMaterial.dispose();
    foliage.dispose();
    for (const mat of foliageMaterials) {
      mat.map?.dispose();
      mat.dispose();
    }
    if (snowBlanket) {
      snowBlanket.geometry.dispose();
      (snowBlanket.material as THREE.Material).dispose();
    }
  };

  return {
    group,
    barkMesh,
    barkGeometry,
    foliageMeshes: leafLayers.map((layer) => layer.mesh),
    skeleton,
    leafSpots: foliage.leafSpots,
    setFoliageXRay,
    setSeason: (next, animate) => foliage.setSeason(next, animate),
    update: (dt) => foliage.update(dt),
    updateSnowVisibility,
    cutOpenings: (openings) => cutters.forEach((cutter) => cutter.update(openings)),
    dispose
  };
}

/**
 * Space-Colonization-Wachstum für Eiche, Trauerweide und Birke innerhalb der 3D-Hülle.
 */
function growColonizedSkeleton(
  envelope: VolumeEnvelope,
  cfg: SpeciesConfig,
  rng: () => number,
  seed: number
): GrowthNode[] {
  const nodes: GrowthNode[] = [];
  const trunkPath = envelope.trunkPath;

  // Stamm-Knoten anlegen
  for (let i = 0; i < trunkPath.length; i++) {
    const pos = trunkPath[i].clone();
    const prev = i > 0 ? trunkPath[i - 1] : pos.clone().add(new THREE.Vector3(0, -1, 0));
    const dir = pos.clone().sub(prev).normalize();
    const node: GrowthNode = {
      id: nodes.length,
      parentId: i === 0 ? null : i - 1,
      position: pos,
      dir,
      radius: cfg.trunkRadiusBase,
      depth: 0,
      isTrunk: true,
      isGuideBranch: false,
      children: []
    };
    if (i > 0) nodes[i - 1].children.push(node.id);
    nodes.push(node);
  }

  // Alle vom Nutzer zusätzlich gezeichneten Stamm-/Hauptast-Linien anbauen
  appendGuideBranches(nodes, envelope, cfg);

  // Bei Birke nur dann automatischen Zwillingsstamm ergänzen, wenn der Nutzer noch keine eigenen Nebenstämme gezeichnet hat
  if (cfg.id === 'birch' && envelope.guideBranches.length === 0 && nodes.length >= 3) {
    const splitIdx = Math.min(2, nodes.length - 1);
    let parentId = splitIdx;
    const basePos = nodes[splitIdx].position.clone();
    const sideSign = rng() > 0.5 ? 1 : -1;
    for (let s = 1; s <= 4; s++) {
      const nextPos = basePos
        .clone()
        .add(new THREE.Vector3(sideSign * s * 0.24, s * 0.58, randRange(rng, -0.15, 0.15)));
      const dir = nextPos.clone().sub(nodes[parentId].position).normalize();
      const node: GrowthNode = {
        id: nodes.length,
        parentId,
        position: nextPos,
        dir,
        radius: cfg.trunkRadiusBase * 0.6,
        depth: 1,
        isTrunk: true,
        isGuideBranch: false,
        children: []
      };
      nodes[parentId].children.push(node.id);
      nodes.push(node);
      parentId = node.id;
    }
  }

  // Initiale Hauptäste aus dem oberen Stammbereich strahlen lassen, damit alle 3D-Richtungen abgedeckt sind
  const crownTopNode = nodes[trunkPath.length - 1];
  const seedBranches = cfg.id === 'oak' ? 7 : 6;
  for (let i = 0; i < seedBranches; i++) {
    const angle = (i / seedBranches) * Math.PI * 2 + randRange(rng, -0.25, 0.25);
    const elevation = randRange(rng, 0.32, 0.78);
    const dir = new THREE.Vector3(
      Math.cos(angle) * Math.cos(elevation),
      Math.sin(elevation),
      Math.sin(angle) * Math.cos(elevation)
    ).normalize();
    const candidate = crownTopNode.position.clone().addScaledVector(dir, cfg.stepLength * 1.1);
    // Sanft in Richtung Hülle ziehen
    if (envelope.contains2D(candidate.x, candidate.y)) {
      const maxZ = envelope.getMaxHalfDepth(candidate.x, candidate.y);
      candidate.z = THREE.MathUtils.clamp(candidate.z, -maxZ * 0.9, maxZ * 0.9);
      const node: GrowthNode = {
        id: nodes.length,
        parentId: crownTopNode.id,
        position: candidate,
        dir,
        radius: 0.12,
        depth: 1,
        isTrunk: false,
        isGuideBranch: false,
        children: []
      };
      crownTopNode.children.push(node.id);
      nodes.push(node);
    }
  }

  // Attraktionspunkte strikt innerhalb der 3D-Hülle generieren (garantiert 2D-Treue)
  const attractorCount = cfg.id === 'oak' ? 220 : 185;
  let attractors = envelope.sampleInterior3D(attractorCount, seed + 42);

  const maxIterations = 44;
  const maxNodes = 320;
  const attractionDistSq = cfg.attractionDist * cfg.attractionDist;
  const killDistSq = cfg.killDist * cfg.killDist;

  for (let iter = 0; iter < maxIterations && attractors.length > 6 && nodes.length < maxNodes; iter++) {
    const influences = new Map<number, { sum: THREE.Vector3; count: number }>();
    const remaining: THREE.Vector3[] = [];

    for (const att of attractors) {
      let nearestId = -1;
      let nearestDistSq = Infinity;

      // Nur Stammspitze + Äste anziehen (nicht den unteren nackten Stamm)
      const startIdx = Math.max(0, trunkPath.length - 2);
      for (let nIdx = startIdx; nIdx < nodes.length; nIdx++) {
        const dSq = nodes[nIdx].position.distanceToSquared(att);
        if (dSq < nearestDistSq) {
          nearestDistSq = dSq;
          nearestId = nIdx;
        }
      }

      if (nearestDistSq < killDistSq) {
        continue; // Attraktor erreicht -> entfernen
      }

      remaining.push(att);

      if (nearestId !== -1 && nearestDistSq < attractionDistSq) {
        const dir = att.clone().sub(nodes[nearestId].position).normalize();
        const entry = influences.get(nearestId);
        if (entry) {
          entry.sum.add(dir);
          entry.count++;
        } else {
          influences.set(nearestId, { sum: dir, count: 1 });
        }
      }
    }

    attractors = remaining;
    if (influences.size === 0) {
      // Krone (oder ein Teil davon) liegt außer Reichweite, z. B. weit neben dem Stamm gezeichnet
      if (!growLimbTowards(nodes, attractors, Math.max(0, trunkPath.length - 2), cfg, maxNodes)) break;
      continue;
    }

    let addedAny = false;
    for (const [nodeId, inf] of influences) {
      if (nodes.length >= maxNodes) break;
      const parent = nodes[nodeId];
      const avgDir = inf.sum.divideScalar(inf.count).normalize();

      // Organische Abweichung + artspezifischer Wuchs-Bias
      avgDir.y += cfg.upwardBias * 0.25;
      if (cfg.id === 'willow' && parent.depth > 4) {
        avgDir.y -= 0.24; // Trauerweiden-Äste biegen sich außen sanft nach unten
      }
      avgDir.x += randRange(rng, -cfg.gnarliness, cfg.gnarliness);
      avgDir.y += randRange(rng, -cfg.gnarliness * 0.5, cfg.gnarliness * 0.6);
      avgDir.z += randRange(rng, -cfg.gnarliness, cfg.gnarliness);
      avgDir.normalize();

      const nextPos = parent.position.clone().addScaledVector(avgDir, cfg.stepLength);

      // Strikt in der 2D-Silhouette halten, Z sanft begrenzen
      const maxZ = envelope.getMaxHalfDepth(nextPos.x, nextPos.y);
      if (maxZ <= 0) {
        // Fallback: etwas näher zur Kronenmitte ziehen
        nextPos.x = THREE.MathUtils.lerp(nextPos.x, (envelope.minX + envelope.maxX) * 0.5, 0.25);
        nextPos.y = THREE.MathUtils.clamp(nextPos.y, envelope.minY + 0.15, envelope.maxY - 0.15);
      }
      const clampedZ = envelope.getMaxHalfDepth(nextPos.x, nextPos.y);
      if (clampedZ > 0) {
        nextPos.z = THREE.MathUtils.clamp(nextPos.z, -clampedZ * 0.96, clampedZ * 0.96);
      }

      // Keine fast identischen Doppel-Knoten erzeugen
      let tooClose = false;
      for (const childId of parent.children) {
        if (nodes[childId].position.distanceToSquared(nextPos) < cfg.stepLength * cfg.stepLength * 0.35) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const child: GrowthNode = {
        id: nodes.length,
        parentId: parent.id,
        position: nextPos,
        dir: avgDir,
        radius: 0.05,
        depth: parent.depth + 1,
        isTrunk: false,
        isGuideBranch: false,
        children: []
      };
      parent.children.push(child.id);
      nodes.push(child);
      addedAny = true;
    }

    if (!addedAny) break;
  }

  return nodes;
}

/**
 * Lässt einen kräftigen Tragast vom nächstgelegenen Astknoten bis zum nächsten noch unerreichten
 * Kronenpunkt wachsen. Ohne ihn bliebe eine abseits des Stamms gezeichnete Krone fast kahl.
 */
function growLimbTowards(
  nodes: GrowthNode[],
  attractors: THREE.Vector3[],
  startIdx: number,
  cfg: SpeciesConfig,
  maxNodes: number
): boolean {
  let from: GrowthNode | null = null;
  let target: THREE.Vector3 | null = null;
  let bestDistSq = Infinity;
  for (const att of attractors) {
    for (let i = startIdx; i < nodes.length; i++) {
      const dSq = nodes[i].position.distanceToSquared(att);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        from = nodes[i];
        target = att;
      }
    }
  }
  if (!from || !target) return false;

  const origin = from.position.clone();
  const dist = Math.sqrt(bestDistSq);
  const steps = Math.max(1, Math.round(dist / cfg.stepLength));
  if (nodes.length + steps >= maxNodes) return false;

  let parent = from;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const position = origin.clone().lerp(target, t);
    position.y += Math.sin(t * Math.PI) * dist * 0.07;
    const node: GrowthNode = {
      id: nodes.length,
      parentId: parent.id,
      position,
      dir: position.clone().sub(parent.position).normalize(),
      radius: cfg.trunkRadiusBase * 0.34,
      depth: parent.depth + 1,
      isTrunk: false,
      isGuideBranch: true,
      children: []
    };
    parent.children.push(node.id);
    nodes.push(node);
    parent = node;
  }
  return true;
}

/**
 * Hängt alle vom Nutzer zusätzlich gezeichneten Stamm- und Hauptast-Linien direkt
 * als stabile 3D-Äste (mit Sitzpunkten für Eule/Spatzen) an das Skelett an.
 */
function appendGuideBranches(
  nodes: GrowthNode[],
  envelope: VolumeEnvelope,
  cfg: SpeciesConfig
): void {
  if (envelope.guideBranches.length === 0 || nodes.length === 0) return;

  for (const guide of envelope.guideBranches) {
    if (guide.points.length < 2) continue;

    let parentId: number | null = null;
    let startIndex = 0;

    if (guide.isGroundedStem) {
      // Zweiter eigenständiger Stamm direkt vom Boden aus
      const p0 = guide.points[0].clone();
      const p1 = guide.points[1];
      const stemNode: GrowthNode = {
        id: nodes.length,
        parentId: null,
        position: p0,
        dir: p1.clone().sub(p0).normalize(),
        radius: cfg.trunkRadiusBase * 0.72,
        depth: 0,
        isTrunk: true,
        isGuideBranch: true,
        children: []
      };
      nodes.push(stemNode);
      parentId = stemNode.id;
      startIndex = 1;
    } else {
      // Ast an den nächstgelegenen existierenden Stamm-/Astknoten (im 2D-XY-Abstand) andocken
      const attachTarget = guide.points[0];
      let nearestId = nodes.length - 1;
      let nearestDist = Infinity;
      for (const n of nodes) {
        const d = Math.hypot(n.position.x - attachTarget.x, n.position.y - attachTarget.y);
        if (d < nearestDist) {
          nearestDist = d;
          nearestId = n.id;
        }
      }
      parentId = nearestId;
      // Falls Startpunkt sehr nah am Andockknoten liegt, direkt mit Punkt 1 fortfahren
      startIndex = nearestDist < 0.25 ? 1 : 0;
    }

    let depth = parentId !== null ? nodes[parentId].depth + 1 : 1;
    for (let i = startIndex; i < guide.points.length; i++) {
      const pos = guide.points[i].clone();
      // Leicht an die Z-Koordinate des Andockpunkts heranführen, damit kein harter Sprung entsteht
      if (i === startIndex && parentId !== null) {
        pos.z = THREE.MathUtils.lerp(nodes[parentId].position.z, pos.z, 0.55);
      }
      const prevPos = parentId !== null ? nodes[parentId].position : pos.clone().add(new THREE.Vector3(0, -1, 0));
      const delta = pos.clone().sub(prevPos);
      if (delta.lengthSq() < 0.04) continue;

      const node: GrowthNode = {
        id: nodes.length,
        parentId,
        position: pos,
        dir: delta.normalize(),
        radius: cfg.trunkRadiusBase * 0.34,
        depth,
        isTrunk: guide.isGroundedStem && i <= 2,
        isGuideBranch: true,
        children: []
      };
      if (parentId !== null) {
        nodes[parentId].children.push(node.id);
      }
      nodes.push(node);
      parentId = node.id;
      depth++;
    }
  }
}

/**
 * Etagen-/Quirl-Wachstum für Kiefer / Tanne, exakt begrenzt durch die 2D-Silhouette.
 */
function growConiferSkeleton(
  envelope: VolumeEnvelope,
  cfg: SpeciesConfig,
  rng: () => number
): GrowthNode[] {
  const nodes: GrowthNode[] = [];

  // Gerader Hauptstamm von y=0 bis zur Kronenspitze (folgt ggf. leicht dem gezeichneten Stamm)
  const baseX = envelope.trunkPath.length > 0 ? envelope.trunkPath[0].x : (envelope.minX + envelope.maxX) * 0.5;
  const topY = envelope.maxY - 0.25;
  const trunkSteps = Math.max(10, Math.round(topY / 0.55));

  for (let i = 0; i <= trunkSteps; i++) {
    const t = i / trunkSteps;
    const y = t * topY;
    const span = envelope.getHorizontalSpanAtY(y);
    const targetX = span ? (span.minX + span.maxX) * 0.5 : baseX;
    const x = THREE.MathUtils.lerp(baseX, targetX, THREE.MathUtils.smoothstep(t, 0.15, 0.85));
    const pos = new THREE.Vector3(
      x + Math.sin(t * 5) * 0.04,
      y,
      Math.cos(t * 4) * 0.04
    );
    const node: GrowthNode = {
      id: nodes.length,
      parentId: i === 0 ? null : i - 1,
      position: pos,
      dir: new THREE.Vector3(0, 1, 0),
      radius: cfg.trunkRadiusBase * (1 - t * 0.88),
      depth: 0,
      isTrunk: true,
      isGuideBranch: false,
      children: []
    };
    if (i > 0) nodes[i - 1].children.push(node.id);
    nodes.push(node);
  }

  // Zusätzliche vom Nutzer gezeichnete Stamm-/Astlinien auch bei Kiefer/Tanne übernehmen
  appendGuideBranches(nodes, envelope, cfg);

  // Astkränze (Etagen) ab dem Kronenbeginn bis kurz vor die Spitze
  const startY = Math.max(1.2, envelope.minY + 0.15);
  const tierSpacing = Math.max(0.55, envelope.height / 11);

  for (let y = startY; y < topY - 0.35; y += tierSpacing) {
    const span = envelope.getHorizontalSpanAtY(y);
    if (!span) continue;

    // Passenden Stammknoten auf Höhe y finden
    let trunkNode = nodes[0];
    let bestDy = Infinity;
    for (let i = 0; i <= trunkSteps; i++) {
      const dy = Math.abs(nodes[i].position.y - y);
      if (dy < bestDy) {
        bestDy = dy;
        trunkNode = nodes[i];
      }
    }

    const leftReach = Math.max(0.25, trunkNode.position.x - span.minX);
    const rightReach = Math.max(0.25, span.maxX - trunkNode.position.x);
    const avgReach = (leftReach + rightReach) * 0.5;
    const boughCount = avgReach > 1.4 ? 6 : 5;
    const angleOffset = rng() * Math.PI * 2;

    for (let b = 0; b < boughCount; b++) {
      const angle = angleOffset + (b / boughCount) * Math.PI * 2 + randRange(rng, -0.18, 0.18);
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);

      // Länge je nach Richtung an linke/rechte 2D-Silhouette & 3D-Tiefe anpassen
      const maxXReach = cosA >= 0 ? rightReach : leftReach;
      const maxZReach = avgReach * cfg.depthFactor;
      const boughLen = Math.hypot(cosA * maxXReach, sinA * maxZReach) * randRange(rng, 0.82, 0.98);
      if (boughLen < 0.28) continue;

      const segs = Math.max(2, Math.min(5, Math.round(boughLen / 0.55)));
      let parentId = trunkNode.id;

      for (let s = 1; s <= segs; s++) {
        const frac = s / segs;
        // Leicht durchhängende, an den Spitzen sanft aufwärts gebogene Tannenäste
        const droop = -Math.sin(frac * Math.PI * 0.85) * boughLen * 0.18 + (frac > 0.7 ? (frac - 0.7) * 0.35 : 0);
        const px = trunkNode.position.x + cosA * boughLen * frac;
        const pz = trunkNode.position.z + sinA * boughLen * frac;
        const py = Math.max(0.45, trunkNode.position.y + droop);

        const pos = new THREE.Vector3(px, py, pz);
        const dir = pos.clone().sub(nodes[parentId].position).normalize();
        const child: GrowthNode = {
          id: nodes.length,
          parentId,
          position: pos,
          dir,
          radius: 0.05,
          depth: s,
          isTrunk: false,
          isGuideBranch: false,
          children: []
        };
        nodes[parentId].children.push(child.id);
        nodes.push(child);
        parentId = child.id;
      }
    }
  }

  return nodes;
}

/**
 * Berechnet harmonisch verjüngte Ast- und Stammradien (Da-Vinci / Pipe-Model).
 */
function computePipeRadii(nodes: GrowthNode[], cfg: SpeciesConfig): void {
  const tipRadius = cfg.id === 'birch' ? 0.024 : 0.032;
  const exponent = 2.25;

  // Rückwärts von den Blättern zur Wurzel durchlaufen
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (n.children.length === 0) {
      // Gezeichnete Hauptäste verjüngen sich organisch zur Spitze, bleiben aber gut sichtbar
      n.radius = n.isGuideBranch ? Math.max(tipRadius * 1.6, cfg.trunkRadiusBase * 0.09) : tipRadius;
    } else {
      let sum = 0;
      for (const cid of n.children) {
        sum += Math.pow(nodes[cid].radius, exponent);
      }
      const computed = Math.pow(sum, 1 / exponent);
      n.radius = n.isGuideBranch ? Math.max(computed, cfg.trunkRadiusBase * 0.16) : computed;
    }
  }

  // Stammbasis auf die artspezifische Dicke skalieren
  const rootRaw = Math.max(0.05, nodes[0]?.radius ?? 0.2);
  const scale = cfg.trunkRadiusBase / rootRaw;
  for (const n of nodes) {
    n.radius = Math.max(tipRadius, Math.min(cfg.trunkRadiusBase * 1.15, n.radius * scale));
  }

  // Zusätzliche sanfte Verbreiterung ganz unten am Stammfuß
  if (nodes.length > 1) {
    nodes[0].radius *= 1.32;
    nodes[1].radius *= 1.12;
  }
}

/**
 * Ergänzt knorrige Wurzelanläufe am Stammfuß (greifen in den Waldboden-Hügel).
 */
function addRootFlares(
  nodes: GrowthNode[],
  cfg: SpeciesConfig,
  rng: () => number
): Array<{ position: THREE.Vector3; normal: THREE.Vector3 }> {
  const rootPoints: Array<{ position: THREE.Vector3; normal: THREE.Vector3 }> = [];
  if (nodes.length < 2) return rootPoints;

  const base = nodes[0];
  const baseRadius = base.radius;

  for (let i = 0; i < cfg.rootCount; i++) {
    const angle = (i / cfg.rootCount) * Math.PI * 2 + randRange(rng, -0.25, 0.25);
    const len = baseRadius * randRange(rng, 2.0, 3.2);
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);

    let parentId = base.id;
    const steps = 3;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const pos = new THREE.Vector3(
        base.position.x + dirX * len * t,
        Math.max(-0.28, 0.34 * (1 - t) * (1 - t) - t * 0.22),
        base.position.z + dirZ * len * t
      );
      const r = baseRadius * (0.48 * (1 - t * 0.72));
      const rootNode: GrowthNode = {
        id: nodes.length,
        parentId,
        position: pos,
        dir: new THREE.Vector3(dirX, -0.35, dirZ).normalize(),
        radius: Math.max(0.05, r),
        depth: s,
        isTrunk: true,
        isGuideBranch: false,
        children: []
      };
      nodes[parentId].children.push(rootNode.id);
      nodes.push(rootNode);
      parentId = rootNode.id;

      if (s <= 2) {
        rootPoints.push({
          position: pos.clone().add(new THREE.Vector3(0, r * 0.85, 0)),
          normal: new THREE.Vector3(dirX * 0.3, 0.95, dirZ * 0.3).normalize()
        });
      }
    }
  }

  return rootPoints;
}

function buildSkeletonMetadata(
  species: TreeSpeciesId,
  growthNodes: GrowthNode[],
  rootPoints: Array<{ position: THREE.Vector3; normal: THREE.Vector3 }>,
  envelope: VolumeEnvelope
): TreeSkeleton {
  const nodes: BranchNode[] = growthNodes.map((g) => ({
    id: g.id,
    parentId: g.parentId,
    position: g.position.clone(),
    radius: g.radius,
    depth: g.depth,
    isTrunk: g.isTrunk
  }));

  const segments: BranchSegment[] = [];
  // Segment, das im jeweiligen Knoten endet -> Vorgänger für alle dort abzweigenden Segmente
  const segmentIdByEndNode = new Map<number, number>();
  const bounds = new THREE.Box3();
  const perchCandidates: PerchPoint[] = [];

  for (const n of growthNodes) {
    bounds.expandByPoint(n.position);
    if (n.parentId === null) continue;
    const parent = growthNodes[n.parentId];
    const seg: BranchSegment = {
      id: segments.length,
      parentId: segmentIdByEndNode.get(parent.id) ?? null,
      start: parent.position.clone(),
      end: n.position.clone(),
      radiusStart: parent.radius,
      radiusEnd: n.radius,
      depth: n.depth,
      isTrunk: n.isTrunk && parent.isTrunk
    };
    segments.push(seg);
    segmentIdByEndNode.set(n.id, seg.id);

    // Sitzpunkte (PerchPoints) für Eule & Spatzen auf stabilen, nicht zu steilen Ästen sammeln
    // Gezeichnete Hauptäste werden bevorzugt berücksichtigt, damit Tiere gezielt dort sitzen können
    if (!seg.isTrunk && seg.end.y > 1.35) {
      const delta = seg.end.clone().sub(seg.start);
      const len = delta.length();
      if (len > 0.22) {
        const tangent = delta.clone().divideScalar(len);
        const avgRadius = (seg.radiusStart + seg.radiusEnd) * 0.5;
        if (Math.abs(tangent.y) < 0.82 && avgRadius >= 0.04 && avgRadius <= 0.44) {
          const mid = seg.start.clone().lerp(seg.end, 0.55);
          perchCandidates.push({
            id: `perch-${seg.id}`,
            segmentId: seg.id,
            position: mid.add(new THREE.Vector3(0, avgRadius * 0.92, 0)),
            normal: new THREE.Vector3(0, 1, 0),
            tangent,
            radius: avgRadius,
            occupiedBy: null
          });
        }
      }
    }
  }

  // Sitzpunkte räumlich etwas ausdünnen, sodass sie gut verteilt sind
  const perchPoints: PerchPoint[] = [];
  for (const cand of perchCandidates) {
    let tooClose = false;
    for (const existing of perchPoints) {
      if (existing.position.distanceToSquared(cand.position) < 0.42 * 0.42) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) perchPoints.push(cand);
  }

  // Fallback, falls ein sehr kompakter Baum gezeichnet wurde
  if (perchPoints.length === 0 && segments.length > 0) {
    const fallbackSeg = segments[Math.floor(segments.length * 0.65)];
    perchPoints.push({
      id: 'perch-fallback-0',
      segmentId: fallbackSeg.id,
      position: fallbackSeg.end.clone().add(new THREE.Vector3(0, fallbackSeg.radiusEnd, 0)),
      normal: new THREE.Vector3(0, 1, 0),
      tangent: new THREE.Vector3(1, 0, 0),
      radius: Math.max(0.08, fallbackSeg.radiusEnd),
      occupiedBy: null
    });
  }

  const canopyBounds = new THREE.Box3(
    new THREE.Vector3(envelope.minX, envelope.minY, -envelope.width * 0.45),
    new THREE.Vector3(envelope.maxX, envelope.maxY, envelope.width * 0.45)
  );

  return {
    species,
    nodes,
    segments,
    perchPoints,
    rootPoints,
    canopyBounds,
    bounds
  };
}

/**
 * Erzeugt ein einziges kombiniertes, verjüngtes 3D-Rindenmesh aus allen Astsegmenten
 * (nur 1 Draw-Call für den gesamten Stamm + alle Äste!).
 */
function buildBranchGeometry(
  segments: BranchSegment[],
  nodes: BranchNode[]
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const up = new THREE.Vector3(0, 1, 0);
  const altUp = new THREE.Vector3(1, 0, 0);
  const dir = new THREE.Vector3();
  const side = new THREE.Vector3();
  const binorm = new THREE.Vector3();
  const vPos = new THREE.Vector3();
  const vNorm = new THREE.Vector3();

  let vertexOffset = 0;

  for (const seg of segments) {
    dir.subVectors(seg.end, seg.start);
    const len = dir.length();
    if (len < 1e-4) continue;
    dir.divideScalar(len);

    const ref = Math.abs(dir.dot(up)) > 0.94 ? altUp : up;
    side.crossVectors(dir, ref).normalize();
    binorm.crossVectors(side, dir).normalize();

    const radialSegs = seg.radiusStart > 0.22 ? 8 : seg.radiusStart > 0.1 ? 6 : 5;
    // Überlappende Enden + Gelenkkugeln schließen jeden Astknick sauber ab
    const startPos = seg.start.clone().addScaledVector(dir, -seg.radiusStart * 0.24);
    const endPos = seg.end.clone().addScaledVector(dir, seg.radiusEnd * 0.2);

    const ringCount = radialSegs + 1;
    for (let ring = 0; ring < 2; ring++) {
      const center = ring === 0 ? startPos : endPos;
      const radius = ring === 0 ? seg.radiusStart : seg.radiusEnd;
      const vCoord = ring === 0 ? 0 : len * 0.65;

      for (let i = 0; i <= radialSegs; i++) {
        const u = i / radialSegs;
        const angle = u * Math.PI * 2;
        const c = Math.cos(angle);
        const s = Math.sin(angle);

        vNorm
          .set(0, 0, 0)
          .addScaledVector(side, c)
          .addScaledVector(binorm, s)
          .normalize();
        vPos.copy(center).addScaledVector(vNorm, radius);

        positions.push(vPos.x, vPos.y, vPos.z);
        normals.push(vNorm.x, vNorm.y, vNorm.z);
        uvs.push(u, vCoord);
      }
    }

    for (let i = 0; i < radialSegs; i++) {
      const a = vertexOffset + i;
      const b = vertexOffset + i + 1;
      const c = vertexOffset + ringCount + i;
      const d = vertexOffset + ringCount + i + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }

    vertexOffset += ringCount * 2;
  }

  // Geschlossene Gelenk-Kugeln an allen Ast-Knoten, Knicken und Spitzen (selber Draw-Call, 0 Lücken!)
  for (const node of nodes) {
    const r = node.radius * 0.99;
    if (r < 0.015) continue;

    const latSegs = r > 0.16 ? 6 : 4;
    const lonSegs = r > 0.16 ? 8 : 6;
    const stride = lonSegs + 1;

    for (let lat = 0; lat <= latSegs; lat++) {
      const v = lat / latSegs;
      const theta = v * Math.PI;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      for (let lon = 0; lon <= lonSegs; lon++) {
        const u = lon / lonSegs;
        const phi = u * Math.PI * 2;
        const nx = sinT * Math.cos(phi);
        const ny = cosT;
        const nz = sinT * Math.sin(phi);

        positions.push(node.position.x + nx * r, node.position.y + ny * r, node.position.z + nz * r);
        normals.push(nx, ny, nz);
        uvs.push(u, v * 0.5);
      }
    }

    for (let lat = 0; lat < latSegs; lat++) {
      for (let lon = 0; lon < lonSegs; lon++) {
        const a = vertexOffset + lat * stride + lon;
        const b = a + stride;
        const c = a + 1;
        const d = b + 1;
        indices.push(a, c, b);
        indices.push(c, d, b);
      }
    }

    vertexOffset += (latSegs + 1) * stride;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Erzeugt hochperformantes InstancedMesh-Laub für jede Baumart inkl. Wind-Vertex-Shader.
 */
function buildLeafLayers(
  skeleton: TreeSkeleton,
  envelope: VolumeEnvelope,
  cfg: SpeciesConfig,
  rng: () => number,
  wind: WindSystem | undefined,
  snowUniform: SnowUniform | undefined,
  foliageStyle: FoliageStyle,
  outMaterials: THREE.MeshStandardMaterial[]
): LeafLayer[] {
  const layers: LeafLayer[] = [];
  const isRealistic = foliageStyle === 'realistic';

  // 1. Luftige Laubcluster bevorzugt an den äußeren Zweigspitzen, damit das Innere & Äste sichtbar bleiben
  const leafAnchorSegments = skeleton.segments.filter((s) => !s.isTrunk);
  const clusterTransforms: Array<{
    pos: THREE.Vector3;
    scale: THREE.Vector3;
    rot: THREE.Euler;
    tint: LeafTint;
  }> = [];

  // Bestimmen, welche Segmente echte äußere Zweigenden sind (keine dicken tragenden Hauptäste)
  const parentPositions = new Set<string>();
  for (const s of skeleton.segments) {
    parentPositions.add(
      `${Math.round(s.start.x * 20)},${Math.round(s.start.y * 20)},${Math.round(s.start.z * 20)}`
    );
  }

  for (const seg of leafAnchorSegments) {
    const endKey = `${Math.round(seg.end.x * 20)},${Math.round(seg.end.y * 20)},${Math.round(seg.end.z * 20)}`;
    const isTip = !parentPositions.has(endKey);

    // Dicke innere Hauptäste frei von großen Blattklumpen halten, damit man gut in den Baum hineinsieht
    const isBirch = cfg.id === 'birch';
    if (cfg.growthStyle !== 'conifer') {
      if (seg.radiusEnd > 0.12 && !isTip) continue;
      if (seg.depth < (isBirch ? 2 : 3) && !isTip) continue;
      // Birke bekommt in beiden Modi spürbar mehr frisches Grün entlang der feinen Zweige
      const midChance = isBirch ? (isRealistic ? 0.82 : 0.74) : isRealistic ? 0.62 : 0.42;
      if (!isTip && rng() > midChance) continue;
    } else {
      // Kiefer/Tanne: Nadelpolster vor allem auf dem äußeren Drittel der Astetagen
      if (seg.depth < 1) continue;
      if (!isTip && rng() > (isRealistic ? 0.68 : 0.55)) continue;
    }

    const perSeg =
      cfg.growthStyle === 'conifer'
        ? isRealistic
          ? isTip
            ? 4
            : 3
          : isTip
            ? 3
            : 2
        : isRealistic
          ? isBirch
            ? isTip
              ? 7
              : 4
            : cfg.id === 'oak'
              ? isTip
                ? 6
                : 4
              : isTip
                ? 5
                : 3
          : isBirch
            ? isTip
              ? 3
              : 2
            : isTip
              ? 2
              : 1;

    const segDir = seg.end.clone().sub(seg.start);
    const segYaw = Math.atan2(segDir.x, segDir.z);

    for (let i = 0; i < perSeg; i++) {
      const t =
        cfg.growthStyle === 'conifer'
          ? isTip
            ? randRange(rng, 0.48, 1.04)
            : randRange(rng, 0.32, 0.96)
          : isRealistic
            ? isTip
              ? randRange(rng, 0.58, 1.06)
              : randRange(rng, 0.35, 1.0)
            : isTip
              ? randRange(rng, 0.72, 1.08)
              : randRange(rng, 0.55, 1.0);
      const clampedT = Math.min(1, t);
      const pos = seg.start.clone().lerp(seg.end, clampedT);
      const localBranchR = THREE.MathUtils.lerp(seg.radiusStart, seg.radiusEnd, clampedT);
      const jitter =
        cfg.growthStyle === 'conifer'
          ? isRealistic
            ? 0.12
            : 0.14
          : isRealistic
            ? 0.22
            : 0.26;
      pos.x += randRange(rng, -jitter, jitter);
      // Überall volle Büschel, aber ihr Zentrum liegt gezielt unterhalb der Ast-Mitte,
      // damit die Ast-Oberseite frei bleibt, auf der die Tiere sitzen & laufen!
      if (cfg.growthStyle !== 'conifer') {
        pos.y -= localBranchR + randRange(rng, 0.1, 0.24);
      } else {
        pos.y -= localBranchR * 0.7 + randRange(rng, 0.04, 0.14);
      }
      pos.z += randRange(rng, -jitter, jitter);

      // Laub strikt nah an der 2D-Silhouette halten (ohne es wieder über den Ast anzuheben)
      if (!envelope.contains2D(pos.x, pos.y)) {
        pos.copy(seg.end);
        pos.y -= seg.radiusEnd + (cfg.growthStyle !== 'conifer' ? 0.14 : 0.06);
      }

      const baseScale = randRange(rng, cfg.foliageScale[0], cfg.foliageScale[1]);
      let scale: THREE.Vector3;
      if (cfg.growthStyle === 'conifer') {
        const mult = isRealistic ? 1.18 : 1.0;
        scale = new THREE.Vector3(
          baseScale * randRange(rng, 1.15, 1.55) * mult,
          baseScale * randRange(rng, 0.95, 1.35) * mult,
          baseScale * randRange(rng, 1.25, 1.65) * mult
        );
      } else if (isRealistic) {
        // Einzelblattgröße konstant halten; voluminösere Büschel entstehen durch 15–17 Blätter pro Spray + mehr Büschel
        const spMult = cfg.id === 'oak' ? 1.06 : cfg.id === 'birch' ? 0.88 : 1.06;
        const s = baseScale * spMult * randRange(rng, 0.84, 1.22);
        scale = new THREE.Vector3(s, s * randRange(rng, 0.88, 1.14), s);
      } else {
        scale = new THREE.Vector3(
          baseScale * randRange(rng, 0.85, 1.15),
          baseScale * randRange(rng, 0.68, 0.96),
          baseScale * randRange(rng, 0.85, 1.15)
        );
      }

      const paletteIndex = Math.floor(rng() * cfg.foliageColors.length);
      // Oben leicht heller (Mond-/Sonnenlicht), innen tieferes Waldgrün
      const heightRatio = THREE.MathUtils.clamp(
        (pos.y - envelope.minY) / Math.max(0.5, envelope.height),
        0,
        1
      );
      const tint: LeafTint = {
        paletteIndex,
        hue: randRange(rng, -0.025, 0.025),
        saturation: randRange(rng, -0.04, 0.06),
        lightness: (heightRatio - 0.45) * (isRealistic ? 0.16 : 0.12)
      };

      // Bei Kiefer/Tanne: Nadelbüschel sauber in Ast-Wuchsrichtung nach außen fächern!
      const rot =
        cfg.growthStyle === 'conifer'
          ? new THREE.Euler(
              randRange(rng, -0.18, 0.24),
              segYaw + (i % 3 === 0 ? 0 : i % 3 === 1 ? 0.48 : -0.48) + randRange(rng, -0.24, 0.24),
              randRange(rng, -0.16, 0.16)
            )
          : isRealistic
            ? new THREE.Euler(
                randRange(rng, -0.52, 0.52),
                randRange(rng, 0, Math.PI * 2),
                randRange(rng, -0.52, 0.52)
              )
            : new THREE.Euler(
                randRange(rng, 0, Math.PI),
                randRange(rng, 0, Math.PI),
                randRange(rng, 0, Math.PI)
              );

      clusterTransforms.push({
        pos,
        scale,
        rot,
        tint
      });
    }
  }

  // Bei Kiefer auch ganz oben eine markante, nadelige Baumspitze setzen
  if (cfg.growthStyle === 'conifer' && skeleton.nodes.length > 0) {
    let topNode = skeleton.nodes[0];
    for (const n of skeleton.nodes) {
      if (n.position.y > topNode.position.y) topNode = n;
    }
    const tipCount = isRealistic ? 5 : 4;
    for (let k = 0; k < tipCount; k++) {
      const a = (k / tipCount) * Math.PI * 2;
      clusterTransforms.push({
        pos: topNode.position.clone().add(new THREE.Vector3(0, 0.12, 0)),
        scale: isRealistic ? new THREE.Vector3(0.62, 0.84, 0.68) : new THREE.Vector3(0.52, 0.72, 0.58),
        rot: new THREE.Euler(-0.82, a, 0),
        tint: { paletteIndex: 1, hue: 0, saturation: 0, lightness: 0 }
      });
    }
  }

  if (clusterTransforms.length > 0) {
    let geom: THREE.BufferGeometry;
    if (isRealistic) {
      geom =
        cfg.growthStyle === 'conifer'
          ? createRealisticConiferSprayGeometry()
          : createRealisticBroadleafSprayGeometry(cfg.id as 'oak' | 'birch' | 'willow');
    } else {
      geom =
        cfg.growthStyle === 'conifer'
          ? createConiferTuftGeometry()
          : createOrganicLeafPuffGeometry(cfg.id === 'birch' ? 0.22 : 0.16);
    }

    const mat = createWindFoliageMaterial(
      cfg.windFlexibility,
      wind,
      false,
      snowUniform,
      isRealistic ? cfg.id : undefined
    );
    outMaterials.push(mat);

    layers.push(createLeafLayer('TreeFoliage', geom, mat, shuffled(clusterTransforms, 8191), false));
  }

  // 2. Spezielle hängende Zweigvorhänge für die Trauerweide!
  if (cfg.growthStyle === 'willow') {
    const curtains = buildWillowCurtains(
      skeleton,
      cfg,
      rng,
      wind,
      snowUniform,
      foliageStyle,
      outMaterials
    );
    if (curtains) layers.push(curtains);
  }

  return layers;
}

function createLeafLayer(
  name: string,
  geom: THREE.BufferGeometry,
  mat: THREE.Material,
  clusters: Array<{ pos: THREE.Vector3; scale: THREE.Vector3; rot: THREE.Euler; tint: LeafTint }>,
  isHanging: boolean
): LeafLayer {
  const mesh = new THREE.InstancedMesh(geom, mat, clusters.length);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = name;
  // Die Farben trägt die Jahreszeit ein
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(clusters.length * 3), 3);

  const dummy = new THREE.Object3D();
  clusters.forEach(({ pos, scale, rot }, i) => {
    dummy.position.copy(pos);
    dummy.rotation.copy(rot);
    dummy.scale.copy(scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  });
  return { mesh, tints: clusters.map((c) => c.tint), isHanging };
}

function buildWillowCurtains(
  skeleton: TreeSkeleton,
  cfg: SpeciesConfig,
  rng: () => number,
  wind: WindSystem | undefined,
  snowUniform: SnowUniform | undefined,
  foliageStyle: FoliageStyle,
  outMaterials: THREE.MeshStandardMaterial[]
): LeafLayer | null {
  const outerSegments = skeleton.segments.filter((s) => !s.isTrunk && s.depth >= 2 && s.end.y > 2.1);
  if (outerSegments.length === 0) return null;

  const isRealistic = foliageStyle === 'realistic';
  let frondGeom: THREE.BufferGeometry;
  if (isRealistic) {
    frondGeom = createRealisticWillowStrandGeometry();
  } else {
    // Schlanker, leicht gekrümmter hängender Zweig (Ursprung oben bei y=0, hängt bis y=-1)
    frondGeom = new THREE.ConeGeometry(0.055, 1.0, 5, 5);
    frondGeom.rotateX(Math.PI); // Spitze zeigt nach unten
    frondGeom.translate(0, -0.5, 0);
  }

  const mat = createWindFoliageMaterial(
    cfg.windFlexibility * 1.4,
    wind,
    true,
    snowUniform,
    isRealistic ? 'willow' : undefined
  );
  outMaterials.push(mat);

  const strands: Array<{ pos: THREE.Vector3; len: number; width: number; tint: LeafTint }> = [];

  for (const seg of outerSegments) {
    if (rng() > (isRealistic ? 0.78 : 0.65)) continue;
    const count = isRealistic ? 2 + Math.floor(rng() * 2) : 1 + Math.floor(rng() * 2);
    for (let i = 0; i < count; i++) {
      const anchor = seg.start.clone().lerp(seg.end, randRange(rng, 0.55, 1.0));
      anchor.x += randRange(rng, -0.2, 0.2);
      anchor.z += randRange(rng, -0.2, 0.2);
      const maxLen = Math.max(0.8, anchor.y - 0.55);
      const len = Math.min(maxLen, randRange(rng, 1.3, 2.7));
      const tint: LeafTint = {
        paletteIndex: Math.floor(rng() * cfg.foliageColors.length),
        hue: randRange(rng, -0.02, 0.02),
        saturation: 0.04,
        lightness: randRange(rng, -0.05, 0.08)
      };
      strands.push({
        pos: anchor,
        len,
        width: isRealistic ? randRange(rng, 0.85, 1.25) : randRange(rng, 0.65, 1.15),
        tint
      });
    }
  }

  const clusters = strands.map(({ pos, len, width, tint }) => ({
    pos,
    scale: new THREE.Vector3(width, len, width),
    rot: new THREE.Euler(
      randRange(rng, -0.08, 0.08),
      rng() * Math.PI * 2,
      randRange(rng, -0.08, 0.08)
    ),
    tint
  }));
  return createLeafLayer('WillowCurtains', frondGeom, mat, shuffled(clusters, 8193), true);
}

function createOrganicLeafPuffGeometry(irregularity: number): THREE.BufferGeometry {
  const geom = new THREE.IcosahedronGeometry(0.5, 1);
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const hash = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    const f = 1 + ((hash - Math.floor(hash)) * 2 - 1) * irregularity;
    pos.setXYZ(i, x * f, y * f, z * f);
  }
  geom.computeVertexNormals();
  return geom;
}

/**
 * Erzeugt ein markantes, nadeliges Low-Poly-Tannenzweig-Büschel aus 7 spitz zulaufenden,
 * fächerförmig nach vorn (+Z) und leicht schräg nach außen strahlenden Nadel-Trieben.
 */
function createConiferTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  let vOff = 0;

  // Hilfsfunktion: fügt eine spitz zulaufende, 4-seitige Nadel-Pyramide hinzu (Basis bei origin, Spitze bei tip)
  const addSpike = (
    origin: THREE.Vector3,
    tip: THREE.Vector3,
    baseRadius: number
  ): void => {
    const dir = tip.clone().sub(origin);
    const len = dir.length();
    if (len < 1e-4) return;
    dir.divideScalar(len);

    const ref = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const side = new THREE.Vector3().crossVectors(dir, ref).normalize();
    const up = new THREE.Vector3().crossVectors(side, dir).normalize();

    // 4 Basis-Ecken (leicht abgeflachte Raute für echte Zweig-Silhouette) + 1 Spitze
    const b0 = origin.clone().addScaledVector(side, baseRadius);
    const b1 = origin.clone().addScaledVector(up, baseRadius * 0.72);
    const b2 = origin.clone().addScaledVector(side, -baseRadius);
    const b3 = origin.clone().addScaledVector(up, -baseRadius * 0.72);
    const baseCenter = origin.clone();

    const pts = [b0, b1, b2, b3, tip, baseCenter];
    for (const p of pts) positions.push(p.x, p.y, p.z);

    // 4 Seitenflächen zur Spitze (sauber nach außen gerichtet: (tip-b0) x (b1-b0) zeigt nach außen)
    indices.push(vOff + 0, vOff + 4, vOff + 1);
    indices.push(vOff + 1, vOff + 4, vOff + 2);
    indices.push(vOff + 2, vOff + 4, vOff + 3);
    indices.push(vOff + 3, vOff + 4, vOff + 0);
    // Geschlossener Boden (zeigt nach -dir)
    indices.push(vOff + 0, vOff + 1, vOff + 5);
    indices.push(vOff + 1, vOff + 2, vOff + 5);
    indices.push(vOff + 2, vOff + 3, vOff + 5);
    indices.push(vOff + 3, vOff + 0, vOff + 5);

    vOff += pts.length;
  };

  // 7 fächerförmig angeordnete spitz-nadelige Zweigtriebe (Haupttrieb + Seiten- & Obertriebe)
  addSpike(new THREE.Vector3(0, 0, -0.12), new THREE.Vector3(0, 0.04, 0.92), 0.14);
  addSpike(new THREE.Vector3(0.02, 0, 0.05), new THREE.Vector3(0.46, -0.04, 0.72), 0.115);
  addSpike(new THREE.Vector3(-0.02, 0, 0.05), new THREE.Vector3(-0.46, -0.04, 0.72), 0.115);
  addSpike(new THREE.Vector3(0.03, 0, -0.06), new THREE.Vector3(0.62, -0.1, 0.36), 0.11);
  addSpike(new THREE.Vector3(-0.03, 0, -0.06), new THREE.Vector3(-0.62, -0.1, 0.36), 0.11);
  addSpike(new THREE.Vector3(0, 0.02, -0.02), new THREE.Vector3(0.24, 0.34, 0.56), 0.105);
  addSpike(new THREE.Vector3(0, 0.02, -0.02), new THREE.Vector3(-0.24, 0.34, 0.56), 0.105);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function createWindFoliageMaterial(
  flexibility: number,
  wind?: WindSystem,
  isHanging = false,
  snowUniform?: SnowUniform,
  realisticSpecies?: TreeSpeciesId
): THREE.MeshStandardMaterial {
  const isRealistic = realisticSpecies !== undefined;
  const leafTex = realisticSpecies ? createRealisticFoliageTexture(realisticSpecies) : null;

  const mat = new THREE.MeshStandardMaterial({
    ...(leafTex ? { map: leafTex } : {}),
    color: 0xffffff,
    roughness: isRealistic ? 0.64 : 0.86,
    metalness: 0.02,
    flatShading: !isRealistic,
    ...(isRealistic ? { side: THREE.DoubleSide } : {})
  });

  if (wind) {
    mat.customProgramCacheKey = () =>
      `wind_foliage_${isHanging ? 'hang' : 'puff'}_${isRealistic ? 'real' : 'abs'}`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = wind.uniforms.uTime;
      shader.uniforms.uWindStrength = wind.uniforms.uWindStrength;
      shader.uniforms.uWindDir = wind.uniforms.uWindDir;
      shader.uniforms.uGust = wind.uniforms.uGust;
      shader.uniforms.uFlex = { value: flexibility };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uTime;
          uniform float uWindStrength;
          uniform vec2 uWindDir;
          uniform float uGust;
          uniform float uFlex;
        `
        )
        .replace(
          '#include <begin_vertex>',
          isHanging
            ? /* glsl */ `
          #include <begin_vertex>
          vec4 wPos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float hangT = clamp(-position.y, 0.0, 1.0);
          float phase = wPos.x * 0.55 + wPos.z * 0.45 + wPos.y * 0.25;
          float wave = sin(uTime * 1.9 - phase) * 0.65 + sin(uTime * 3.3 - phase * 1.4) * 0.35;
          float sway = (0.09 + uGust * 0.16) * uWindStrength * uFlex * hangT * hangT;
          transformed.x += uWindDir.x * wave * sway;
          transformed.z += uWindDir.y * wave * sway;
          transformed.y += abs(wave) * sway * 0.18;
        `
            : /* glsl */ `
          #include <begin_vertex>
          vec4 wPos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float phase = wPos.x * 0.65 + wPos.z * 0.55 + wPos.y * 0.35;
          float flutter = sin(uTime * 2.2 - phase) * 0.65 + sin(uTime * 4.1 - phase * 1.7) * 0.35;
          // Am Ansatz fest, damit sich kahle Zweige nicht vom Ast lösen
          float amp = (0.055 + uGust * 0.095) * uWindStrength * uFlex * smoothstep(0.0, 0.25, length(position));
          transformed.x += uWindDir.x * flutter * amp;
          transformed.z += uWindDir.y * flutter * amp;
          transformed.y += cos(uTime * 1.8 - phase) * amp * 0.35;
        `
        );
    };
  }

  // Sanfter weißer Schneefilm auf den Oberseiten der Blätter & Nadel-Etagen (weniger an hängenden Zweigen)
  applyTopSnowShader(mat, snowUniform, {
    maxCover: isHanging ? 0.36 : 0.86,
    minSlopeY: isHanging ? 0.42 : 0.22,
    maxSlopeY: isHanging ? 0.88 : 0.72,
    cacheTag: isHanging ? 'willow_snow' : 'foliage_snow'
  });

  return mat;
}

/**
 * Erzeugt eine durchgehende, flache, organisch verlaufende 3D-Schneedecke über den
 * Oberseiten aller flacheren Hauptäste, Astgabeln und Wurzelanläufe (1 Draw-Call).
 * Die Ränder laufen seitlich nahtlos in die Rinde aus – keine einzelnen Klümpchen!
 */
function buildContinuousBranchSnowBlanket(
  skeleton: TreeSkeleton,
  rng: () => number,
  snowUniform?: SnowUniform
): THREE.Mesh | null {
  if (!snowUniform) return null;

  const positions: number[] = [];
  const snowOffsets: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  const worldUp = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const upCrest = new THREE.Vector3();
  const sideH = new THREE.Vector3();
  const radial = new THREE.Vector3();
  const basePt = new THREE.Vector3();
  const offsetVec = new THREE.Vector3();

  const arcSteps = 6; // Glatter Bogen über die Astoberseite (-66° .. +66°)
  const maxArc = 1.16;
  // 6 Ringe entlang des Asts: Enden (0.0 & 1.0) tauchen weich geschlossen in die Rinde ab -> nie hohl!
  const ringTs = [0.0, 0.12, 0.36, 0.64, 0.88, 1.0];
  const lengthRings = ringTs.length;
  let vertexOffset = 0;

  for (const seg of skeleton.segments) {
    dir.subVectors(seg.end, seg.start);
    const len = dir.length();
    if (len < 0.14) continue;
    dir.divideScalar(len);

    // Sowohl flachere Äste als auch schräg nach außen laufende Wurzelanläufe berücksichtigen
    const isRootSeg = seg.isTrunk && seg.depth >= 1 && seg.start.y < 0.75;
    if (seg.isTrunk && !isRootSeg) continue;
    if (Math.abs(dir.y) > 0.72) continue;

    const avgR = (seg.radiusStart + seg.radiusEnd) * 0.5;
    if (avgR < 0.048) continue;

    // Senkrecht zum Ast nach oben ausgerichteter Scheitelvektor
    upCrest.copy(worldUp).addScaledVector(dir, -worldUp.dot(dir));
    if (upCrest.lengthSq() < 1e-4) continue;
    upCrest.normalize();
    sideH.crossVectors(dir, upCrest).normalize();

    // Großzügige Überlappung an beiden Enden, damit die abgerundeten Abschlüsse an Biegungen
    // nahtlos ineinander übergehen und nirgends eine offene Kante entsteht
    const overlapStart = seg.radiusStart * 0.52;
    const overlapEnd = seg.radiusEnd * 0.52;
    const pStart = seg.start.clone().addScaledVector(dir, -overlapStart);
    const pEnd = seg.end.clone().addScaledVector(dir, overlapEnd);

    const driftPhase = rng() * Math.PI * 2;
    const slopeFactor = 1 - Math.abs(dir.y) * 0.55;
    const ringStride = arcSteps + 1;

    for (let rIdx = 0; rIdx < lengthRings; rIdx++) {
      const t = ringTs[rIdx];
      const isClosedCapRing = rIdx === 0 || rIdx === lengthRings - 1;
      const center = pStart.clone().lerp(pEnd, t);
      const localR = THREE.MathUtils.lerp(seg.radiusStart, seg.radiusEnd, t);

      // Dezente, weiche Schneeverwehung entlang des Asts (flach & durchgehend, nie klumpig)
      const gentleDrift = 0.88 + 0.16 * Math.sin(t * Math.PI * 1.5 + driftPhase);
      const maxThickness = THREE.MathUtils.clamp(localR * 0.24, 0.024, 0.068) * slopeFactor * gentleDrift;

      for (let i = 0; i <= arcSteps; i++) {
        const u = i / arcSteps; // 0..1
        const alpha = (u * 2 - 1) * maxArc; // -maxArc .. +maxArc
        const cosA = Math.cos(alpha);
        const sinA = Math.sin(alpha);

        radial
          .set(0, 0, 0)
          .addScaledVector(upCrest, cosA)
          .addScaledVector(sideH, sinA)
          .normalize();

        // Kissen-Profil: in der Scheitelmitte voll, an Seitenrändern & End-Kappen weich auf 0 in die Rinde abfallend
        const edgeFade = Math.pow(Math.max(0, Math.cos((u * 2 - 1) * Math.PI * 0.5)), 1.35);
        const ridgeLift = isClosedCapRing ? 0 : maxThickness * edgeFade;

        // Basisposition leicht unter der Rindenoberfläche -> bei Schnee wächst die geschlossene Decke nahtlos heraus
        basePt.copy(center).addScaledVector(radial, localR * (isClosedCapRing ? 0.92 : 0.96));
        if (isClosedCapRing) {
          offsetVec.set(0, 0, 0);
        } else {
          offsetVec
            .copy(radial)
            .multiplyScalar(localR * 0.045 + ridgeLift * 0.45)
            .addScaledVector(worldUp, ridgeLift * 0.72);
        }

        positions.push(basePt.x, basePt.y, basePt.z);
        snowOffsets.push(offsetVec.x, offsetVec.y, offsetVec.z);
        normals.push(radial.x, radial.y, radial.z);
      }
    }

    for (let rIdx = 0; rIdx < lengthRings - 1; rIdx++) {
      for (let i = 0; i < arcSteps; i++) {
        const a = vertexOffset + rIdx * ringStride + i;
        const b = a + 1;
        const c = a + ringStride;
        const d = c + 1;
        // Nach außen gerichtete Wicklung: (b-a) x (c-a) = (+sideH) x (+dir) = +upCrest (außen!)
        indices.push(a, b, c);
        indices.push(b, d, c);
      }
    }

    vertexOffset += lengthRings * ringStride;
  }

  if (positions.length === 0) return null;

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('aSnowOffset', new THREE.Float32BufferAttribute(snowOffsets, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setIndex(indices);
  geom.computeBoundingSphere();

  const mat = new THREE.MeshStandardMaterial({
    color: 0xecf4fc,
    roughness: 0.92,
    metalness: 0.01
  });
  mat.customProgramCacheKey = () => 'branch_snow_blanket_v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowAmount = snowUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        attribute vec3 aSnowOffset;
        uniform float uSnowAmount;
      `
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        float grow = smoothstep(0.05, 0.95, uSnowAmount);
        transformed += aSnowOffset * grow;
      `
      );
  };

  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'BranchSnowBlanket';
  mesh.receiveShadow = true;
  return mesh;
}
