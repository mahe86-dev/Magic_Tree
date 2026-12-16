import * as THREE from 'three';
import { createRng, randRange } from '../utils/rng';
import type { Point2D, TreeSketchData } from './types';

export interface GuideBranchPath {
  points: THREE.Vector3[];
  isGroundedStem: boolean;
}

export interface VolumeEnvelope {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
  gridCols: number;
  gridRows: number;
  depthFactor: number;
  /** Normierte 2D-Innen-Dicke pro Grid-Zelle (0 = außerhalb der 2D-Silhouette, >0 = maximale 3D-Z-Halbtiefe) */
  halfDepthGrid: Float32Array;
  trunkPath: THREE.Vector3[];
  /** Zusätzliche vom Nutzer gezeichnete Stamm- oder Hauptast-Linien */
  guideBranches: GuideBranchPath[];
  contains2D(x: number, y: number): boolean;
  getMaxHalfDepth(x: number, y: number): number;
  contains3D(p: THREE.Vector3): boolean;
  sampleInterior3D(count: number, seed: number): THREE.Vector3[];
  getHorizontalSpanAtY(y: number): { minX: number; maxX: number } | null;
}

/**
 * Konvertiert eine 2D-Freihandskizze (Umrisse und/oder gemalte Flächen + optionaler Stamm)
 * in eine volumetrische 3D-Hülle, deren Frontprojektion (XY) exakt der 2D-Skizze entspricht.
 */
export function buildVolumeFromSketch(
  sketch: TreeSketchData,
  depthFactor = 0.85
): VolumeEnvelope {
  const validCanopy = sketch.canopyStrokes.filter((s) => s.length >= 2);
  const validTrunk = sketch.trunkStrokes.filter((s) => s.length >= 2);

  // Fallback, falls nur sehr wenig gezeichnet wurde
  const canopyStrokes: Point2D[][] =
    validCanopy.length > 0
      ? validCanopy
      : [
          [
            { x: -2.4, y: 4.5 },
            { x: 0, y: 7.4 },
            { x: 2.4, y: 4.5 },
            { x: 0, y: 3.1 },
            { x: -2.4, y: 4.5 }
          ]
        ];

  // Bounding Box der 2D-Krone bestimmen
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const stroke of canopyStrokes) {
    for (const pt of stroke) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
  }

  // Sinnvolle Mindestgröße und Bodenschutz
  const brushPadding = 0.45;
  minX -= brushPadding;
  maxX += brushPadding;
  minY = Math.max(0.45, minY - brushPadding);
  maxY = Math.max(minY + 1.4, maxY + brushPadding);

  const width = Math.max(1.2, maxX - minX);
  const height = Math.max(1.4, maxY - minY);

  const gridCols = 64;
  const gridRows = 64;
  const mask = new Uint8Array(gridCols * gridRows);

  const cellW = width / gridCols;
  const cellH = height / gridRows;

  // 1. Rasterisierung der 2D-Skizze:
  //    a) Jeder Strich wird wie in der Zeichen-Vorschau als Fläche gefüllt (offene Enden gerade verbunden)
  //    b) Zusätzlich wird er als dicker Pinselstrich rasterisiert
  //    c) Mehrere offene Striche, deren Enden zueinander passen, bilden einen gemeinsamen Umriss
  //    d) Rundum eingeschlossene Lücken werden gefüllt, damit keine hohle Krone entsteht
  const strokeRadius = Math.max(0.38, Math.min(width, height) * 0.09);
  const strokeRadiusSq = strokeRadius * strokeRadius;

  for (const rawStroke of canopyStrokes) {
    const stroke = resamplePolyline(rawStroke, 0.14);
    const treatAsPolygon = stroke.length >= 6;

    for (let row = 0; row < gridRows; row++) {
      const cy = minY + (row + 0.5) * cellH;
      for (let col = 0; col < gridCols; col++) {
        const idx = row * gridCols + col;
        if (mask[idx] === 1) continue;
        const cx = minX + (col + 0.5) * cellW;

        if (treatAsPolygon && pointInPolygon(cx, cy, stroke)) {
          mask[idx] = 1;
          continue;
        }

        // Abstand zur Strichlinie prüfen (Pinsel-Modus)
        for (let i = 0; i < stroke.length - 1; i++) {
          if (distToSegmentSq(cx, cy, stroke[i], stroke[i + 1]) <= strokeRadiusSq) {
            mask[idx] = 1;
            break;
          }
        }
      }
    }
  }

  for (const outline of joinOpenStrokes(canopyStrokes, Math.hypot(width, height) * 0.3)) {
    for (let row = 0; row < gridRows; row++) {
      const cy = minY + (row + 0.5) * cellH;
      for (let col = 0; col < gridCols; col++) {
        const idx = row * gridCols + col;
        if (mask[idx] === 0 && pointInPolygon(minX + (col + 0.5) * cellW, cy, outline)) {
          mask[idx] = 1;
        }
      }
    }
  }
  fillEnclosedHoles(mask, gridCols, gridRows);

  // Sicherstellen, dass mindestens ein Kernbereich gefüllt ist
  let filledCount = 0;
  for (let i = 0; i < mask.length; i++) filledCount += mask[i];
  if (filledCount < 16) {
    for (let row = 16; row < 48; row++) {
      for (let col = 16; col < 48; col++) {
        mask[row * gridCols + col] = 1;
      }
    }
  }

  // 2. 2D-Distanzfeld nach innen berechnen -> daraus entsteht die maximale 3D-Tiefe (Z).
  //    In der Mitte der 2D-Silhouette ist die Krone tief, zu den Rändern hin läuft sie weich auf 0 aus.
  const distGrid = computeInteriorDistanceField(mask, gridCols, gridRows, cellW, cellH);
  const halfDepthGrid = new Float32Array(gridCols * gridRows);

  // Horizontale Spannen pro Zeile für zusätzliche Volumen-Proportion
  const maxHalfDepthCap = Math.min(width * 0.55, Math.max(1.2, (width + height) * 0.27)) * depthFactor;

  for (let row = 0; row < gridRows; row++) {
    let rowMinCol = gridCols;
    let rowMaxCol = -1;
    for (let col = 0; col < gridCols; col++) {
      if (mask[row * gridCols + col] === 1) {
        if (col < rowMinCol) rowMinCol = col;
        if (col > rowMaxCol) rowMaxCol = col;
      }
    }
    const rowSpanW = rowMaxCol >= rowMinCol ? (rowMaxCol - rowMinCol + 1) * cellW : 0;

    for (let col = 0; col < gridCols; col++) {
      const idx = row * gridCols + col;
      if (mask[idx] === 0) {
        halfDepthGrid[idx] = 0;
        continue;
      }
      const edgeDist = distGrid[idx];
      // Elliptisches Aufblasen basierend auf Randabstand + lokaler Breite
      const normalized = Math.min(1, edgeDist / Math.max(0.35, rowSpanW * 0.42));
      const dome = Math.sqrt(Math.max(0, 1 - (1 - normalized) * (1 - normalized)));
      const localMaxZ = Math.min(maxHalfDepthCap, Math.max(0.45, rowSpanW * 0.5 * depthFactor));
      halfDepthGrid[idx] = Math.max(0.18, dome * localMaxZ);
    }
  }

  // 3. Hauptstamm + alle zusätzlichen gezeichneten Stamm-/Astlinien bestimmen
  const { trunkPath, guideBranches } = buildTrunkAndGuideBranches(
    validTrunk,
    minX,
    maxX,
    minY,
    maxY,
    mask,
    gridCols,
    gridRows,
    halfDepthGrid,
    width,
    height
  );

  const getCellIndex = (x: number, y: number): number => {
    const col = Math.floor(((x - minX) / width) * gridCols);
    const row = Math.floor(((y - minY) / height) * gridRows);
    if (col < 0 || col >= gridCols || row < 0 || row >= gridRows) return -1;
    return row * gridCols + col;
  };

  const getMaxHalfDepth = (x: number, y: number): number => {
    const idx = getCellIndex(x, y);
    return idx >= 0 ? halfDepthGrid[idx] : 0;
  };

  const contains2D = (x: number, y: number): boolean => getMaxHalfDepth(x, y) > 0;

  const contains3D = (p: THREE.Vector3): boolean => {
    const maxZ = getMaxHalfDepth(p.x, p.y);
    return maxZ > 0 && Math.abs(p.z) <= maxZ;
  };

  const getHorizontalSpanAtY = (y: number): { minX: number; maxX: number } | null => {
    const row = Math.floor(((y - minY) / height) * gridRows);
    if (row < 0 || row >= gridRows) return null;
    let first = -1;
    let last = -1;
    for (let col = 0; col < gridCols; col++) {
      if (mask[row * gridCols + col] === 1) {
        if (first === -1) first = col;
        last = col;
      }
    }
    if (first === -1) return null;
    return {
      minX: minX + first * cellW,
      maxX: minX + (last + 1) * cellW
    };
  };

  const sampleInterior3D = (count: number, seed: number): THREE.Vector3[] => {
    const rng = createRng(seed);
    const filledCells: Array<{ col: number; row: number; maxZ: number }> = [];
    for (let row = 0; row < gridRows; row++) {
      for (let col = 0; col < gridCols; col++) {
        const z = halfDepthGrid[row * gridCols + col];
        if (z > 0) filledCells.push({ col, row, maxZ: z });
      }
    }
    const pts: THREE.Vector3[] = [];
    if (filledCells.length === 0) return pts;

    for (let i = 0; i < count; i++) {
      const cell = filledCells[Math.floor(rng() * filledCells.length)];
      const x = minX + (cell.col + rng()) * cellW;
      const y = minY + (cell.row + rng()) * cellH;
      // Leicht zur Hülle hin verteilen (wie echtes Wachstum zum Licht)
      const u = rng() * 2 - 1;
      const z = Math.sign(u) * Math.pow(Math.abs(u), 0.72) * cell.maxZ;
      pts.push(new THREE.Vector3(x, y, z));
    }
    return pts;
  };

  return {
    minX,
    maxX,
    minY,
    maxY,
    width,
    height,
    gridCols,
    gridRows,
    depthFactor,
    halfDepthGrid,
    trunkPath,
    guideBranches,
    contains2D,
    getMaxHalfDepth,
    contains3D,
    sampleInterior3D,
    getHorizontalSpanAtY
  };
}

function buildTrunkAndGuideBranches(
  trunkStrokes: Point2D[][],
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  mask: Uint8Array,
  cols: number,
  rows: number,
  halfDepthGrid: Float32Array,
  width: number,
  height: number
): { trunkPath: THREE.Vector3[]; guideBranches: GuideBranchPath[] } {
  const sampleMaxZ = (x: number, y: number): number => {
    const col = Math.floor(((x - minX) / width) * cols);
    const row = Math.floor(((y - minY) / height) * rows);
    if (col < 0 || col >= cols || row < 0 || row >= rows) return 0.45;
    return Math.max(0.28, halfDepthGrid[row * cols + col]);
  };

  if (trunkStrokes.length > 0) {
    // Hauptstamm wählen: der Strich, der am tiefsten am Boden startet (bei Gleichstand der längste)
    let primaryIdx = 0;
    let bestScore = Infinity;
    for (let i = 0; i < trunkStrokes.length; i++) {
      const s = trunkStrokes[i];
      const lowestY = Math.min(s[0].y, s[s.length - 1].y);
      const len = polylineLength(s);
      const score = lowestY * 2.5 - len * 0.25;
      if (score < bestScore) {
        bestScore = score;
        primaryIdx = i;
      }
    }

    const primaryRaw = trunkStrokes[primaryIdx];
    const orderedPrimary =
      primaryRaw[0].y <= primaryRaw[primaryRaw.length - 1].y
        ? [...primaryRaw]
        : [...primaryRaw].reverse();
    const resampled = resamplePolyline(orderedPrimary, 0.45);
    const trunkPath = resampled.map((p, idx) => {
      const t = resampled.length > 1 ? idx / (resampled.length - 1) : 0;
      const z = Math.sin(t * Math.PI) * 0.14;
      return new THREE.Vector3(p.x, Math.max(0, p.y), z);
    });

    if (trunkPath.length > 0 && trunkPath[0].y > 0.25) {
      trunkPath.unshift(new THREE.Vector3(trunkPath[0].x, 0, 0));
    } else if (trunkPath.length > 0) {
      trunkPath[0].y = 0;
    }

    // Falls es nur einen kurzen Stamm gibt und keine weiteren Äste gezeichnet wurden, leicht in die Krone verlängern
    const top = trunkPath[trunkPath.length - 1];
    const targetTopY = minY + (maxY - minY) * 0.24;
    if (trunkStrokes.length === 1 && top.y < targetTopY) {
      const midX = (top.x + (minX + maxX) * 0.5) * 0.5;
      trunkPath.push(new THREE.Vector3(midX, (top.y + targetTopY) * 0.5, 0.08));
      trunkPath.push(new THREE.Vector3((minX + maxX) * 0.5, targetTopY, 0));
    }

    // Alle weiteren gezeichneten Stamm-/Ast-Linien als echte 3D-Astführungen übernehmen
    const guideBranches: GuideBranchPath[] = [];
    const referencePoints: THREE.Vector3[] = [...trunkPath];

    let branchOrder = 0;
    for (let i = 0; i < trunkStrokes.length; i++) {
      if (i === primaryIdx) continue;
      const raw = trunkStrokes[i];
      if (raw.length < 2) continue;

      const startPt = raw[0];
      const endPt = raw[raw.length - 1];
      const isGroundedStem = Math.min(startPt.y, endPt.y) < 0.72;

      let ordered: Point2D[];
      if (isGroundedStem) {
        ordered = startPt.y <= endPt.y ? [...raw] : [...raw].reverse();
      } else {
        // Das Ende wählen, das näher am bisherigen Stamm/Astgerüst liegt -> von innen nach außen anordnen
        const dStart = minDist2DToPoints(startPt, referencePoints);
        const dEnd = minDist2DToPoints(endPt, referencePoints);
        ordered = dStart <= dEnd ? [...raw] : [...raw].reverse();
      }

      const sampled = resamplePolyline(ordered, 0.42);
      // Sanfte alternierende 3D-Tiefenstaffelung, damit mehrere gezeichnete Äste plastisch im Raum stehen
      const zSign = branchOrder % 2 === 0 ? 1 : -1;
      const zMagnitude = 0.25 + ((branchOrder % 3) * 0.22);
      branchOrder++;

      const pts3D = sampled.map((p, idx) => {
        const t = sampled.length > 1 ? idx / (sampled.length - 1) : 0;
        const maxZ = sampleMaxZ(p.x, p.y);
        const z = zSign * Math.min(maxZ * 0.65, zMagnitude * t);
        return new THREE.Vector3(p.x, Math.max(0, p.y), z);
      });

      if (isGroundedStem && pts3D.length > 0) {
        pts3D[0].y = 0;
      }

      guideBranches.push({ points: pts3D, isGroundedStem });
      referencePoints.push(...pts3D);
    }

    return { trunkPath, guideBranches };
  }

  // Kein Stamm gezeichnet -> automatisch vom Boden zum unteren Schwerpunkt der Krone
  let sumX = 0;
  let count = 0;
  const cellW = (maxX - minX) / cols;
  const lowerRows = Math.max(4, Math.floor(rows * 0.4));
  for (let r = 0; r < lowerRows; r++) {
    for (let c = 0; c < cols; c++) {
      if (mask[r * cols + c] === 1) {
        sumX += minX + (c + 0.5) * cellW;
        count++;
      }
    }
  }
  const cx = count > 0 ? sumX / count : (minX + maxX) * 0.5;
  const topY = Math.max(1.8, minY + (maxY - minY) * 0.34);
  const segments = 6;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const swayX = Math.sin(t * Math.PI) * 0.12;
    const swayZ = Math.sin(t * Math.PI * 1.2) * 0.1;
    pts.push(new THREE.Vector3(cx + swayX, t * topY, swayZ));
  }
  return { trunkPath: pts, guideBranches: [] };
}

function minDist2DToPoints(pt: Point2D, refs: THREE.Vector3[]): number {
  let best = Infinity;
  for (const r of refs) {
    const d = Math.hypot(pt.x - r.x, pt.y - r.y);
    if (d < best) best = d;
  }
  return best;
}

function computeInteriorDistanceField(
  mask: Uint8Array,
  cols: number,
  rows: number,
  cellW: number,
  cellH: number
): Float32Array {
  const dist = new Float32Array(cols * rows);
  const INF = 1e6;
  for (let i = 0; i < dist.length; i++) {
    dist[i] = mask[i] === 1 ? INF : 0;
  }

  // Randzellen des Grids sind auch Außenkante
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (mask[idx] === 1 && (r === 0 || r === rows - 1 || c === 0 || c === cols - 1)) {
        dist[idx] = Math.min(cellW, cellH) * 0.5;
      }
    }
  }

  const diag = Math.hypot(cellW, cellH);

  // Zweipass-Chamfer-Distanztransformation (schnell & exakt genug für weiche 3D-Hülle)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (dist[idx] === 0) continue;
      let d = dist[idx];
      if (c > 0) d = Math.min(d, dist[idx - 1] + cellW);
      if (r > 0) d = Math.min(d, dist[idx - cols] + cellH);
      if (c > 0 && r > 0) d = Math.min(d, dist[idx - cols - 1] + diag);
      if (c < cols - 1 && r > 0) d = Math.min(d, dist[idx - cols + 1] + diag);
      dist[idx] = d;
    }
  }

  for (let r = rows - 1; r >= 0; r--) {
    for (let c = cols - 1; c >= 0; c--) {
      const idx = r * cols + c;
      if (dist[idx] === 0) continue;
      let d = dist[idx];
      if (c < cols - 1) d = Math.min(d, dist[idx + 1] + cellW);
      if (r < rows - 1) d = Math.min(d, dist[idx + cols] + cellH);
      if (c < cols - 1 && r < rows - 1) d = Math.min(d, dist[idx + cols + 1] + diag);
      if (c > 0 && r < rows - 1) d = Math.min(d, dist[idx + cols - 1] + diag);
      dist[idx] = d;
    }
  }

  return dist;
}

/**
 * Setzt einen in mehreren Zügen gezeichneten Umriss (z. B. linke + rechte Hälfte) wieder zusammen:
 * Offene Striche werden an ihren nächstgelegenen Enden zu geschlossenen Linienzügen verkettet.
 */
function joinOpenStrokes(strokes: Point2D[][], maxGap: number): Point2D[][] {
  const gap = (a: Point2D, b: Point2D): number => Math.hypot(a.x - b.x, a.y - b.y);
  const open = strokes.filter((s) => gap(s[0], s[s.length - 1]) > polylineLength(s) * 0.25);
  const outlines: Point2D[][] = [];

  while (open.length > 0) {
    let chain = [...open.shift()!];
    let parts = 1;

    for (;;) {
      const head = chain[0];
      const tail = chain[chain.length - 1];
      let best: { index: number; dist: number; join: () => Point2D[] } | null = null;
      for (let i = 0; i < open.length; i++) {
        const s = open[i];
        const first = s[0];
        const last = s[s.length - 1];
        const current = chain;
        const options: Array<{ dist: number; join: () => Point2D[] }> = [
          { dist: gap(tail, first), join: () => [...current, ...s] },
          { dist: gap(tail, last), join: () => [...current, ...[...s].reverse()] },
          { dist: gap(head, last), join: () => [...s, ...current] },
          { dist: gap(head, first), join: () => [...[...s].reverse(), ...current] }
        ];
        for (const opt of options) {
          if (opt.dist <= maxGap && (!best || opt.dist < best.dist)) best = { index: i, ...opt };
        }
      }
      if (!best) break;
      chain = best.join();
      open.splice(best.index, 1);
      parts++;
    }

    if (parts > 1) outlines.push(chain);
  }
  return outlines;
}

/** Füllt alle leeren Zellen, die vom Rand des Rasters aus nicht erreichbar sind. */
function fillEnclosedHoles(mask: Uint8Array, cols: number, rows: number): void {
  const outside = new Uint8Array(mask.length);
  const stack: number[] = [];
  const visit = (col: number, row: number): void => {
    if (col < 0 || col >= cols || row < 0 || row >= rows) return;
    const idx = row * cols + col;
    if (mask[idx] === 1 || outside[idx] === 1) return;
    outside[idx] = 1;
    stack.push(idx);
  };

  for (let c = 0; c < cols; c++) {
    visit(c, 0);
    visit(c, rows - 1);
  }
  for (let r = 0; r < rows; r++) {
    visit(0, r);
    visit(cols - 1, r);
  }
  while (stack.length > 0) {
    const idx = stack.pop()!;
    const c = idx % cols;
    const r = (idx - c) / cols;
    visit(c - 1, r);
    visit(c + 1, r);
    visit(c, r - 1);
    visit(c, r + 1);
  }
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 0 && outside[i] === 0) mask[i] = 1;
  }
}

function pointInPolygon(x: number, y: number, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-10) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToSegmentSq(px: number, py: number, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return (px - a.x) ** 2 + (py - a.y) ** 2;
  const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / lenSq));
  const cx = a.x + t * dx;
  const cy = a.y + t * dy;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

function polylineLength(pts: Point2D[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return len;
}

export function resamplePolyline(pts: Point2D[], spacing: number): Point2D[] {
  if (pts.length <= 1) return [...pts];
  const out: Point2D[] = [pts[0]];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (segLen < 1e-5) continue;
    let dist = spacing - acc;
    while (dist <= segLen) {
      const t = dist / segLen;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      dist += spacing;
    }
    acc = segLen - (dist - spacing);
  }
  const last = pts[pts.length - 1];
  const prev = out[out.length - 1];
  if (Math.hypot(last.x - prev.x, last.y - prev.y) > spacing * 0.25) {
    out.push(last);
  }
  return out;
}

export { randRange };
