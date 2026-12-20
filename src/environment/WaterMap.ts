import { directRivers, NEIGHBORS } from './riverFlow';
import {
  getGridPoint,
  GRID_SIZE,
  growRegion,
  mergeRegions,
  sampleGrid,
  TERRAIN_CELL,
  TERRAIN_HALF,
  toBase64,
  type TerrainRegion
} from './TerrainMap';

/**
 * Alle Gewässer stehen gleich hoch: knapp unter der tiefsten natürlichen Senke der Lichtung. So ist
 * nur dort Wasser, wo jemand welches malt, und nie unbeabsichtigt nebenan.
 */
export const WATER_LEVEL = -0.88;

const SIZE = GRID_SIZE;
const COUNT = SIZE * SIZE;
/** Markierungen: nichts gemalt, stehendes Wasser, darüber die Fließrichtung in 254 Schritten */
const NO_WATER = 0;
export const STILL_WATER = 1;
const DIRECTIONS = 254;
/** Weiter entferntes Wasser zählt nirgends mehr */
export const MAX_WATER_DISTANCE = 3;

/** Markierung für fließendes Wasser; die Richtung zeigt flussabwärts, wie gemalt */
export function getFlowMark(dx: number, dz: number): number {
  const turn = (Math.atan2(dz, dx) / (Math.PI * 2) + 1) % 1;
  return 2 + (Math.round(turn * DIRECTIONS) % DIRECTIONS);
}

/** Zu jeder Markierung die gemalte Richtung, null für stehendes Wasser */
const PAINTED_DIRECTIONS = Array.from({ length: DIRECTIONS + 2 }, (_, mark) => {
  if (mark <= STILL_WATER) return null;
  const angle = ((mark - 2) / DIRECTIONS) * Math.PI * 2;
  return { x: Math.cos(angle), z: Math.sin(angle) };
});

/**
 * Wo Wasser steht. Gemalt wird nur, woher es kommt. Von dort läuft es in jede angrenzende Mulde, die
 * tiefer liegt als der Wasserspiegel; trockene Mulden ohne Verbindung bleiben trocken.
 */
export class WaterMap {
  /** Was gemalt wurde, je Rasterpunkt eine Markierung (siehe oben) */
  private readonly marks = new Uint8Array(COUNT);
  private readonly wet = new Uint8Array(COUNT);
  /** Wassertiefe in Metern; über dem Wasserspiegel negativ */
  public readonly depths = new Float32Array(COUNT);
  /** Fließrichtung je Punkt als (x, z), an den Übergängen zu stehendem Wasser schwächer */
  public readonly flows = new Float32Array(COUNT * 2);
  /** Abstand zum nächsten nassen Punkt, höchstens `MAX_WATER_DISTANCE` */
  private readonly distances = new Float32Array(COUNT).fill(MAX_WATER_DISTANCE);
  /** Abstand jedes nassen Punkts zum nächsten trockenen, höchstens `MAX_WATER_DISTANCE` */
  private readonly rooms = new Float32Array(COUNT);
  private encoded: string | null = '';
  private wetCount = 0;
  private changeCount = 0;

  /** Zählt mit jeder sichtbaren Änderung hoch */
  public get revision(): number {
    return this.changeCount;
  }

  public get hasWater(): boolean {
    return this.wetCount > 0;
  }

  public get isUnpainted(): boolean {
    return this.encode() === '';
  }

  public copyMarks(): Uint8Array {
    return this.marks.slice();
  }

  public writeMarks(changes: ReadonlyArray<[index: number, mark: number]>): void {
    for (const [i, mark] of changes) this.marks[i] = mark;
    this.encoded = null;
  }

  public isWet(index: number): boolean {
    return this.wet[index] === 1;
  }

  /** Hält fest, wo gerade Wasser an die Rasterpunkte grenzt (siehe `isNearWet`) */
  public snapshot(): (x: number, z: number) => boolean {
    const wet = this.wet.slice();
    return (x, z) => isBesideWet(wet, x, z);
  }

  /** Ist einer der vier umliegenden Rasterpunkte nass? Ob hier Wasser steht, entscheidet die Bodenhöhe. */
  public isNearWet(x: number, z: number): boolean {
    return this.wetCount > 0 && isBesideWet(this.wet, x, z);
  }

  public getDistanceAt(x: number, z: number): number {
    if (this.wetCount === 0 || Math.max(Math.abs(x), Math.abs(z)) >= TERRAIN_HALF) return MAX_WATER_DISTANCE;
    return sampleGrid((i) => this.distances[i], x, z);
  }

  /** Wie weit es von hier bis ans Ufer ist; an Land 0 */
  public getRoomAt(x: number, z: number): number {
    return this.wetCount === 0 ? 0 : sampleGrid((i) => this.rooms[i], x, z);
  }

  /** Wie stark das Wasser an dieser Stelle strömt (0–1) */
  public getFlowAt(x: number, z: number): number {
    return sampleGrid((i) => Math.hypot(this.flows[i * 2], this.flows[i * 2 + 1]), x, z);
  }

  /** Strömung als Richtung; ihre Länge ist die Stärke (0–1) */
  public getFlowVectorAt(x: number, z: number): { x: number; z: number } {
    return {
      x: sampleGrid((i) => this.flows[i * 2], x, z),
      z: sampleGrid((i) => this.flows[i * 2 + 1], x, z)
    };
  }

  /** Gibt es irgendwo fließendes Wasser? */
  public get hasRiver(): boolean {
    return this.wetCount > 0 && this.flows.some((v) => Math.abs(v) > 0.3);
  }

  /** Der nächste Rasterpunkt mit etwas trockenem Land ringsum, der die Bedingung erfüllt */
  public findNearestLand(
    x: number,
    z: number,
    isAllowed: (x: number, z: number) => boolean
  ): { x: number; z: number } | null {
    return findNearestPoint(x, z, (i) => this.distances[i] >= 1, isAllowed);
  }

  /** Der nächste Rasterpunkt im Wasser, der mindestens `room` Meter vom Ufer entfernt ist */
  public findNearestWater(
    x: number,
    z: number,
    room: number,
    isAllowed: (x: number, z: number) => boolean
  ): { x: number; z: number } | null {
    if (this.wetCount === 0) return null;
    return findNearestPoint(x, z, (i) => this.wet[i] === 1 && this.rooms[i] >= room, isAllowed);
  }

  /**
   * Lässt das Wasser neu einlaufen, nachdem sich der Boden oder das Gemalte geändert hat.
   * Liefert den Ausschnitt, in dem sich Ufer oder Nähe zum Wasser geändert haben, sonst null.
   */
  public flood(getHeight: (index: number) => number): TerrainRegion | null {
    if (this.wetCount === 0 && this.isUnpainted) return null;
    const before = this.wet.slice();
    this.wet.fill(0);
    const open: number[] = [];
    for (let i = 0; i < COUNT; i++) {
      this.depths[i] = WATER_LEVEL - getHeight(i);
      if (this.marks[i] !== NO_WATER && this.depths[i] > 0) open.push(i);
    }
    for (const i of open) this.wet[i] = 1;
    // `open` wächst, während es durchlaufen wird. Der Rand des Rasters ist immer trocken.
    for (let k = 0; k < open.length; k++) {
      for (const step of NEIGHBORS) {
        const next = open[k] + step;
        if (this.wet[next] || this.depths[next] <= 0 || isOnEdge(next)) continue;
        this.wet[next] = 1;
        open.push(next);
      }
    }
    this.wetCount = open.length;
    this.measureDistances();
    this.directFlow(open);
    this.changeCount++;

    let region: TerrainRegion | null = null;
    for (let i = 0; i < COUNT; i++) {
      if (before[i] === this.wet[i]) continue;
      const { x, z } = getGridPoint(i);
      region = mergeRegions(region, { minX: x, maxX: x, minZ: z, maxZ: z });
    }
    return region && growRegion(region, MAX_WATER_DISTANCE);
  }

  /** Kurzer Text für Speicher und Export; leer = nichts gemalt */
  public encode(): string {
    if (this.encoded === null) {
      // Lauflängen: Fast die ganze Lichtung ist trocken, und in Seen steht überall dasselbe
      const runs: number[] = [];
      for (const mark of this.marks) {
        if (runs.length > 0 && runs[runs.length - 1] === mark && runs[runs.length - 2] < 255) {
          runs[runs.length - 2]++;
        } else {
          runs.push(1, mark);
        }
      }
      this.encoded = this.marks.some((mark) => mark !== NO_WATER) ? toBase64(Uint8Array.from(runs)) : '';
    }
    return this.encoded;
  }

  /** Übernimmt einen gespeicherten Stand; ein unlesbarer Text ergibt eine trockene Lichtung. */
  public load(text: string): void {
    const marks = decodeWater(text);
    if (marks) this.marks.set(marks);
    else this.marks.fill(NO_WATER);
    this.encoded = null;
  }

  private measureDistances(): void {
    const { distances, rooms, wet } = this;
    for (let i = 0; i < COUNT; i++) {
      distances[i] = wet[i] ? 0 : MAX_WATER_DISTANCE;
      rooms[i] = wet[i] ? MAX_WATER_DISTANCE : 0;
    }
    if (this.wetCount === 0) return;
    spreadDistances(distances);
    spreadDistances(rooms);
  }

  private directFlow(wetIndices: readonly number[]): void {
    const { flows, marks } = this;
    flows.set(directRivers(this.wet, wetIndices, (i) => PAINTED_DIRECTIONS[marks[i]]));
    // Zweimal mit den Nachbarn mitteln: In Kurven und an Mündungen dreht die Strömung allmählich
    for (let pass = 0; pass < 2; pass++) {
      const old = flows.slice();
      for (const i of wetIndices) {
        let [sumX, sumZ, count] = [old[i * 2], old[i * 2 + 1], 1];
        for (const step of NEIGHBORS) {
          if (!this.wet[i + step]) continue;
          sumX += old[(i + step) * 2];
          sumZ += old[(i + step) * 2 + 1];
          count++;
        }
        flows[i * 2] = sumX / count;
        flows[i * 2 + 1] = sumZ / count;
      }
    }
  }
}

/** Rechnet von allen Punkten mit 0 aus, wie weit es zu ihnen ist */
function spreadDistances(distances: Float32Array): void {
  const straight = TERRAIN_CELL;
  const diagonal = TERRAIN_CELL * Math.SQRT2;
  const relax = (i: number, side: number): void => {
    distances[i] = Math.min(
      distances[i],
      distances[i + side] + straight,
      distances[i + side * SIZE] + straight,
      distances[i + side * (SIZE - 1)] + diagonal,
      distances[i + side * (SIZE + 1)] + diagonal
    );
  };
  // Einmal von oben links, einmal von unten rechts: Danach kennt jeder Punkt seinen Abstand
  for (let i = SIZE + 1; i < COUNT; i++) if (!isOnEdge(i)) relax(i, -1);
  for (let i = COUNT - SIZE - 2; i >= 0; i--) if (!isOnEdge(i)) relax(i, 1);
}

function findNearestPoint(
  x: number,
  z: number,
  isCandidate: (index: number) => boolean,
  isAllowed: (x: number, z: number) => boolean
): { x: number; z: number } | null {
  let best: { x: number; z: number } | null = null;
  let bestDistance = Infinity;
  for (let i = 0; i < COUNT; i++) {
    if (!isCandidate(i)) continue;
    const p = getGridPoint(i);
    const distance = Math.hypot(p.x - x, p.z - z);
    if (distance >= bestDistance || !isAllowed(p.x, p.z)) continue;
    best = p;
    bestDistance = distance;
  }
  return best;
}

/** Liest einen gespeicherten Stand; null = keine gültigen Gewässer */
export function decodeWater(text: string): Uint8Array | null {
  let runs: string;
  try {
    runs = atob(text);
  } catch {
    return null;
  }
  const marks = new Uint8Array(COUNT);
  let filled = 0;
  for (let i = 0; i + 1 < runs.length; i += 2) {
    const end = filled + runs.charCodeAt(i);
    if (end > COUNT) return null;
    marks.fill(runs.charCodeAt(i + 1), filled, end);
    filled = end;
  }
  return filled === COUNT ? marks : null;
}

function isOnEdge(index: number): boolean {
  const ix = index % SIZE;
  return ix === 0 || ix === SIZE - 1 || index < SIZE || index >= COUNT - SIZE;
}

function isBesideWet(wet: Uint8Array, x: number, z: number): boolean {
  const ix = Math.floor((x + TERRAIN_HALF) / TERRAIN_CELL);
  const iz = Math.floor((z + TERRAIN_HALF) / TERRAIN_CELL);
  if (!(ix >= 0 && iz >= 0 && ix < SIZE - 1 && iz < SIZE - 1)) return false;
  const i = iz * SIZE + ix;
  return (wet[i] | wet[i + 1] | wet[i + SIZE] | wet[i + SIZE + 1]) === 1;
}
