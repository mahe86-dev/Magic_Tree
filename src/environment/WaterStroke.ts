import * as THREE from 'three';
import { fbm2D } from '../utils/rng';
import {
  getGridIndex,
  getGridIndices,
  getGridPoint,
  GRID_SIZE,
  growRegion,
  mergeRegions,
  TERRAIN_RADIUS,
  type TerrainMap,
  type TerrainRegion
} from './TerrainMap';
import { getFlowMark, STILL_WATER, WATER_LEVEL, type WaterMap } from './WaterMap';

export type WaterTool = 'lake' | 'river' | 'drain';

interface PathPoint {
  x: number;
  z: number;
}

const COUNT = GRID_SIZE * GRID_SIZE;
const MAX_DEPTH = 0.9;
/** So weit steigt das Ufer höchstens an, bis es auch durch den höchsten Hügel gebrochen ist */
const BANK_REACH = 5;
/** Abstand zum gesperrten Platz am Baum und zum Rand der Lichtung, ab dem Wasser stehen kann */
export const TREE_DISTANCE = 1.5;
const RIM_DISTANCE = 2;
/** Über diese Strecke wird die Fließrichtung gemittelt, damit ein zittriger Finger sie nicht verdreht */
const HEADING_LENGTH = 1.2;
const DRAIN_FADE = 1;
/** An Quelle und Ende läuft ein Fluss auf dieser Strecke schmal aus (Vielfaches seiner halben Breite) */
const TAPER_LENGTH = 3;

/** Höhe gegenüber dem Wasserspiegel. `inside`: so viele Meter vom Ufer entfernt im Wasser, an Land negativ */
function getBasinHeight(inside: number): number {
  if (inside >= 0) return -MAX_DEPTH * (1 - Math.exp(-inside * (0.45 + 0.25 * inside)));
  // Am Wasser ganz flach, erst weiter weg steiler: So bleibt der Blick auf das Wasser frei
  return -inside * (0.2 - 0.11 * inside);
}

/** Das Kleinere von beiden, mit einem weichen Übergang, wo sie sich treffen */
function blendMin(a: number, b: number, width: number): number {
  const overlap = Math.max(0, width - Math.abs(a - b)) / width;
  return Math.min(a, b) - (overlap * overlap * width) / 4;
}

/** Schmaler wird der Fluss nur, wo er im Trockenen endet und nicht in anderes Wasser mündet */
function getTaper(distanceToEnd: number, radius: number, isMouth: boolean): number {
  return isMouth ? 0 : radius * 0.5 * (1 - THREE.MathUtils.smoothstep(distanceToEnd, 0, radius * TAPER_LENGTH));
}

function getDistanceToSegment(x: number, z: number, a: PathPoint, b: PathPoint): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq === 0 ? 0 : THREE.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / lengthSq, 0, 1);
  return Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
}

/** Wie nah am Baum oder am Rand eine Stelle liegt; unter 0 kann dort kein Wasser stehen */
export function getRoomForWater(terrain: TerrainMap, x: number, z: number): number {
  return Math.min(
    terrain.getDistanceToTree(x, z) - TREE_DISTANCE,
    TERRAIN_RADIUS - RIM_DISTANCE - Math.hypot(x, z)
  );
}

/**
 * Ein Strich mit einem der Wasser-Werkzeuge. Gerechnet wird immer vom Stand vor dem Strich aus, deshalb
 * gräbt sich das Bett nicht tiefer, wenn der Finger mehrmals über dieselbe Stelle fährt.
 */
export class WaterStroke {
  private readonly heights: Float32Array;
  private readonly marks: Uint8Array;
  private readonly wasWet: Uint8Array;
  /** Wie nah Wasser vor dem Strich war: Nur dort füllt `drain` den Boden wieder auf */
  private readonly distances: Float32Array;
  /** Abstand jedes Rasterpunkts zur bisher gemalten Linie; wo ein Fluss schmaler ist, entsprechend mehr */
  private readonly toPath = new Float32Array(COUNT).fill(Infinity);
  private path: PathPoint[] = [];
  /** Länge der Linie bis zu jedem ihrer Punkte */
  private lengths: number[] = [];
  private isComplete = false;
  /** Wo der Strich den Boden bisher verändert hat */
  private touched: TerrainRegion | null = null;

  constructor(
    public readonly tool: WaterTool,
    private readonly radius: number,
    private readonly terrain: TerrainMap,
    private readonly water: WaterMap,
    /** Höhe der natürlichen Lichtung je Rasterpunkt */
    private readonly natural: Float32Array
  ) {
    this.heights = terrain.copyHeights();
    this.marks = water.copyMarks();
    this.wasWet = Uint8Array.from({ length: COUNT }, (_, i) => (water.isWet(i) ? 1 : 0));
    this.distances = Float32Array.from({ length: COUNT }, (_, i) => {
      const { x, z } = getGridPoint(i);
      return water.getDistanceAt(x, z);
    });
  }

  /** Verlängert den Strich. Liefert den Ausschnitt, in dem sich der Boden geändert hat. */
  public extend(points: readonly PathPoint[]): TerrainRegion | null {
    const changed = new Set<number>();
    const reach = this.tool === 'drain' ? this.radius + DRAIN_FADE : this.radius * 1.2 + BANK_REACH;
    const total = this.isComplete ? this.measure(points) : Infinity;
    for (const { x, z } of points) {
      const from = this.path[this.path.length - 1] ?? { x, z };
      const to = { x, z };
      this.path.push(to);
      const length = (this.lengths[this.lengths.length - 1] ?? 0) + Math.hypot(x - from.x, z - from.z);
      this.lengths.push(length);
      const taper =
        this.tool === 'river'
          ? getTaper(length, this.radius, this.isMouth(this.path[0])) +
            getTaper(total - length, this.radius, this.isMouth(points[points.length - 1]))
          : 0;
      const part = growRegion(
        {
          minX: Math.min(from.x, x),
          maxX: Math.max(from.x, x),
          minZ: Math.min(from.z, z),
          maxZ: Math.max(from.z, z)
        },
        reach
      );
      const flow = this.getHeadingMark(this.path.length - 1, 0);
      for (const i of getGridIndices(part)) {
        const p = getGridPoint(i);
        const distance = getDistanceToSegment(p.x, p.z, from, to) + taper;
        if (distance >= this.toPath[i] || distance >= reach) continue;
        this.toPath[i] = distance;
        changed.add(i);
        this.mark(i, flow);
      }
    }
    return this.shape(changed);
  }

  /** Schließt den Strich ab: umrandete Seen füllen, die Strömung am fertigen Flusslauf ausrichten */
  public finish(): TerrainRegion | null {
    if (this.tool === 'lake') return this.fillOutline();
    const isRiver = this.tool === 'river' && this.measure(this.path) > this.radius * 2;
    return isRiver ? this.completeRiver() : null;
  }

  private shape(indices: Iterable<number>): TerrainRegion | null {
    const changes: Array<[number, number]> = [];
    let region: TerrainRegion | null = null;
    for (const i of indices) {
      const next = this.tool === 'drain' ? this.getDrainedHeight(i) : this.getCarvedHeight(i);
      if (next === null) continue;
      changes.push([i, next]);
      const { x, z } = getGridPoint(i);
      region = mergeRegions(region, { minX: x, maxX: x, minZ: z, maxZ: z });
    }
    if (!region) return null;
    this.terrain.write(changes);
    this.touched = mergeRegions(this.touched, region);
    return region;
  }

  /** So viele Meter liegt der Punkt im neuen Gewässer, an Land negativ */
  private getInside(i: number): number {
    const { x, z } = getGridPoint(i);
    // Ein gemaltes Ufer ist nie ganz gerade
    const wobble = (fbm2D(x * 0.42 + 3, z * 0.42 + 71, 2) - 0.5) * Math.min(1.1, this.radius * 0.55);
    return Math.min(this.radius + wobble - this.toPath[i], getRoomForWater(this.terrain, x, z));
  }

  private getCarvedHeight(i: number): number | null {
    const mask = this.terrain.getMask(i);
    if (mask === 0) return null;
    const ground = this.natural[i] + this.heights[i] * mask;
    const next = blendMin(ground, WATER_LEVEL + getBasinHeight(this.getInside(i)), 0.25);
    if (next >= ground) return null;
    // Nahe am Baum wirkt nur ein Teil des Höhenrasters, dafür gräbt der Strich dort tiefer
    return (next - this.natural[i]) / Math.max(mask, 0.35);
  }

  /** Schüttet das Bett samt Ufer wieder auf die Höhe der natürlichen Lichtung auf */
  private getDrainedHeight(i: number): number | null {
    const old = this.heights[i];
    if (old >= 0) return null;
    const { smoothstep } = THREE.MathUtils;
    const share =
      (1 - smoothstep(this.toPath[i], this.radius, this.radius + DRAIN_FADE)) *
      (1 - smoothstep(this.distances[i], 1.5, 2.9));
    return share > 0 ? old * (1 - share) : null;
  }

  private mark(i: number, flow: number): void {
    if (this.tool === 'drain') {
      if (this.toPath[i] < this.radius + DRAIN_FADE / 2) this.water.writeMarks([[i, 0]]);
      return;
    }
    if (this.getInside(i) <= 0) return;
    // Wo ein Fluss durch einen See führt, bleibt das Wasser still
    const isLake = this.tool === 'lake' || (this.wasWet[i] === 1 && this.marks[i] <= STILL_WATER);
    this.water.writeMarks([[i, isLake ? STILL_WATER : flow]]);
  }

  /** Richtung des Flusslaufs an einem Punkt der Linie, gemittelt über ein Stück davor und dahinter */
  private getHeadingMark(at: number, ahead: number): number {
    const { path } = this;
    const walk = (step: -1 | 1, length: number): PathPoint => {
      let i = at;
      while (path[i + step] && Math.hypot(path[i].x - path[at].x, path[i].z - path[at].z) < length) i += step;
      return path[i];
    };
    const from = walk(-1, HEADING_LENGTH);
    const to = walk(1, ahead);
    if (Math.hypot(to.x - from.x, to.z - from.z) < 0.3) return STILL_WATER;
    return getFlowMark(to.x - from.x, to.z - from.z);
  }

  /** Erst am Ende steht fest, wo der Fluss aufhört: noch einmal graben, diesmal mit schmalem Auslauf */
  private completeRiver(): TerrainRegion | null {
    const end = this.path.length - 1;
    let last: PathPoint | null = null;
    // Für den fertigen Lauf genügen weniger Stützpunkte
    const points = this.path.filter((p, i) => {
      const isFar = !last || Math.hypot(p.x - last.x, p.z - last.z) > 0.4;
      if (isFar) last = p;
      return isFar || i === end;
    });
    this.path = [];
    this.lengths = [];
    this.toPath.fill(Infinity);
    this.terrain.write([...this.heights].map((height, i) => [i, height]));
    this.water.writeMarks([...this.marks].map((mark, i) => [i, mark]));
    this.isComplete = true;
    this.extend(points);
    this.alignFlow();
    return this.touched;
  }

  private measure(points: readonly PathPoint[]): number {
    return points.reduce(
      (sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p.x - points[i - 1].x, p.z - points[i - 1].z)),
      0
    );
  }

  private isMouth({ x, z }: PathPoint): boolean {
    return Math.hypot(x, z) < TERRAIN_RADIUS && this.distances[getGridIndex(x, z)] < 0.8;
  }

  private alignFlow(): void {
    const marks = this.path.map((_, at) => this.getHeadingMark(at, HEADING_LENGTH));
    for (let i = 0; i < COUNT; i++) {
      if (this.toPath[i] > this.radius * 1.3) continue;
      const { x, z } = getGridPoint(i);
      let nearest = 0;
      let best = Infinity;
      this.path.forEach((p, at) => {
        const distance = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (distance < best) [best, nearest] = [distance, at];
      });
      this.mark(i, marks[nearest]);
    }
  }

  /** Wer einen See nur umrandet, meint die ganze Fläche */
  private fillOutline(): TerrainRegion | null {
    const { path, radius } = this;
    const [first] = path;
    const last = path[path.length - 1];
    if (path.length < 4 || Math.hypot(last.x - first.x, last.z - first.z) > radius * 2 + 1) return null;
    const filled: number[] = [];
    for (let i = 0; i < COUNT; i++) {
      const { x, z } = getGridPoint(i);
      if (this.toPath[i] <= 0 || !isInside(path, x, z)) continue;
      const distance = path.reduce(
        (min, p, k) => Math.min(min, getDistanceToSegment(x, z, p, path[(k + 1) % path.length])),
        Infinity
      );
      // Zur Mitte hin wird es tiefer, als läge der Punkt noch weiter innen im Strich
      this.toPath[i] = -distance;
      filled.push(i);
      this.mark(i, STILL_WATER);
    }
    return this.shape(filled);
  }
}

/** Liegt ein Punkt innerhalb der geschlossenen Linie? */
function isInside(path: readonly PathPoint[], x: number, z: number): boolean {
  let inside = false;
  path.forEach((a, i) => {
    const b = path[(i + 1) % path.length];
    if (a.z > z !== b.z > z && x < a.x + ((z - a.z) / (b.z - a.z)) * (b.x - a.x)) inside = !inside;
  });
  return inside;
}
