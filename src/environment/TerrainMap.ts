import * as THREE from 'three';

export type TerrainTool = 'raise' | 'lower' | 'smooth';

/** So weit lässt sich der Boden gegenüber der natürlichen Lichtung heben und senken (Meter) */
export const MAX_TERRAIN_OFFSET = 2.5;
/** Weiter draußen verliert sich die Lichtung im Dunst, dort bleibt der Boden, wie er ist */
export const TERRAIN_RADIUS = 22.5;

/** Das Höhenraster: 97 × 97 Punkte im Abstand von einem halben Meter */
export const TERRAIN_CELL = 0.5;
export const TERRAIN_HALF = 24;
export const GRID_SIZE = (TERRAIN_HALF * 2) / TERRAIN_CELL + 1;
const SIZE = GRID_SIZE;

/** Höchster Unterschied zwischen Nachbarpunkten: Steiler als etwa 50° hält keine Erde */
const MAX_STEP = 0.6;
/** Abstand der Höhenlinien; die erste liegt schon bei der Hälfte und zeigt so den Umriss eines Hügels */
const CONTOUR_STEP = 0.5;
/** Um den Baum bleibt erst ein Streifen unverändert, dann läuft das Gelände sanft aus */
const PROTECTED_MARGIN = 0.6;
const PROTECTED_FADE = 3;
const RIM_FADE = 4;

/** Stelle, an der der Baum im Boden steht */
export interface GroundContact {
  x: number;
  z: number;
  radius: number;
}

export interface TerrainRegion {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export type HeightAt = (x: number, z: number) => number;

/** Ein kurzes Stück Höhenlinie; `level` ist der Höhenunterschied zur natürlichen Lichtung */
export interface ContourSegment {
  from: { x: number; z: number };
  to: { x: number; z: number };
  level: number;
}

/** Was tiefer ansetzt, steht am Boden: Stamm, Wurzeln und gezeichnete Nebenstämme */
const FOOT_HEIGHT = 0.5;
/** So weit reichen die Wurzeln eines Stamms höchstens; weiter entfernt beginnt ein eigener Stamm */
const ROOT_REACH = 3;

/** Liest aus dem Astgerüst ab, wo der Baum am Boden steht. Der erste Eintrag ist der Hauptstamm. */
export function findGroundContacts(
  nodes: ReadonlyArray<{ position: THREE.Vector3; radius: number }>
): GroundContact[] {
  const contacts: GroundContact[] = [];
  for (const { position, radius } of nodes) {
    if (position.y > FOOT_HEIGHT) continue;
    const distanceTo = (c: GroundContact): number => Math.hypot(position.x - c.x, position.z - c.z);
    const stem = contacts.find((c) => distanceTo(c) < ROOT_REACH);
    if (stem) stem.radius = Math.max(stem.radius, distanceTo(stem) + radius);
    else contacts.push({ x: position.x, z: position.z, radius });
  }
  return contacts;
}

const toIndex = (v: number): number => (v + TERRAIN_HALF) / TERRAIN_CELL;
const toWorld = (i: number): number => i * TERRAIN_CELL - TERRAIN_HALF;

/** Platz eines Rasterpunkts auf der Lichtung */
export const getGridPoint = (index: number): { x: number; z: number } => ({
  x: toWorld(index % SIZE),
  z: toWorld(Math.floor(index / SIZE))
});

/** Der nächste Rasterpunkt zu einer Stelle innerhalb des Rasters */
export const getGridIndex = (x: number, z: number): number =>
  Math.round(toIndex(z)) * SIZE + Math.round(toIndex(x));

/** Liefert alle Rasterpunkte in einem Ausschnitt; der äußerste Rand gehört nie dazu */
export function getGridIndices(region: TerrainRegion): number[] {
  const first = (v: number): number => Math.max(1, Math.ceil(toIndex(v)));
  const last = (v: number): number => Math.min(SIZE - 2, Math.floor(toIndex(v)));
  const indices: number[] = [];
  for (let iz = first(region.minZ); iz <= last(region.maxZ); iz++) {
    for (let ix = first(region.minX); ix <= last(region.maxX); ix++) indices.push(iz * SIZE + ix);
  }
  return indices;
}

export const growRegion = (r: TerrainRegion, by: number): TerrainRegion => ({
  minX: r.minX - by,
  maxX: r.maxX + by,
  minZ: r.minZ - by,
  maxZ: r.maxZ + by
});

/** Der kleinste Ausschnitt, der beide enthält */
export function mergeRegions(a: TerrainRegion | null, b: TerrainRegion): TerrainRegion {
  if (!a) return b;
  return {
    minX: Math.min(a.minX, b.minX),
    maxX: Math.max(a.maxX, b.maxX),
    minZ: Math.min(a.minZ, b.minZ),
    maxZ: Math.max(a.maxZ, b.maxZ)
  };
}

/**
 * Kleinere Änderungen, gemessen an der Stärke in der Pinselmitte, zählen nicht. Sonst kriecht der Boden
 * endlos in unsichtbaren Schritten weiter, statt irgendwann seine Grenze zu erreichen.
 */
const NEGLIGIBLE: Record<TerrainTool, number> = { raise: 0.02, lower: 0.02, smooth: 0.001 };

/**
 * Was der Nutzer am Boden verändert hat, als Raster von Höhenunterschieden zur natürlichen Lichtung.
 * Der Platz um den Baum und der äußere Rand bleiben immer natürlich: Das Raster wird dort ausgeblendet
 * statt überschrieben, damit das Gelände zu jedem Baum passt.
 */
export class TerrainMap {
  private readonly heights = new Float32Array(SIZE * SIZE);
  /** 0 = gesperrt, 1 = frei formbar */
  private readonly mask = new Float32Array(SIZE * SIZE);
  private contacts: GroundContact[] = [];
  private encoded: string | null = '';
  private contours: ContourSegment[] | null = null;
  private changeCount = 0;

  constructor() {
    this.setContacts([]);
  }

  /** Zählt mit jeder Änderung der Form hoch */
  public get revision(): number {
    return this.changeCount;
  }

  public get isFlat(): boolean {
    return this.encode() === '';
  }

  /** Sperrt den Boden rund um den Baum. false = es ändert sich nichts */
  public setContacts(contacts: GroundContact[]): boolean {
    this.contacts = contacts;
    let changed = false;
    for (let iz = 0; iz < SIZE; iz++) {
      for (let ix = 0; ix < SIZE; ix++) {
        const value = this.computeMask(toWorld(ix), toWorld(iz));
        const i = iz * SIZE + ix;
        if (Math.abs(this.mask[i] - value) > 1e-6) changed = true;
        this.mask[i] = value;
      }
    }
    if (changed) this.markChanged();
    return changed;
  }

  /** Höhenunterschied zur natürlichen Lichtung */
  public getOffsetAt(x: number, z: number): number {
    return sampleGrid((i) => this.heights[i] * this.mask[i], x, z);
  }

  /** Höhenunterschied zur natürlichen Lichtung an einem Rasterpunkt */
  public getOffset(index: number): number {
    return this.heights[index] * this.mask[index];
  }

  /** Wie stark sich der Boden an einem Rasterpunkt formen lässt (0–1) */
  public getMask(index: number): number {
    return this.mask[index];
  }

  /** Die Höhen selbst, auch dort, wo der Baum sie gerade ausblendet */
  public copyHeights(): Float32Array {
    return this.heights.slice();
  }

  /** Trägt fertig berechnete Höhen ein, etwa für das Bett eines Sees */
  public write(changes: ReadonlyArray<[index: number, height: number]>): void {
    for (const [i, height] of changes) {
      this.heights[i] = THREE.MathUtils.clamp(height, -MAX_TERRAIN_OFFSET, MAX_TERRAIN_OFFSET);
    }
    this.encoded = null;
    this.markChanged();
  }

  /** Hält den jetzigen Stand fest, um Objekte später von dort aus nachzuführen */
  public snapshot(): HeightAt {
    const copy = this.heights.map((h, i) => h * this.mask[i]);
    return (x, z) => sampleGrid((i) => copy[i], x, z);
  }

  /** Ist der Boden an dieser Stelle gesperrt, und wenn ja: wegen des Baums oder weil sie zu weit draußen liegt? */
  public getLock(x: number, z: number): 'tree' | 'rim' | null {
    if (Math.hypot(x, z) >= TERRAIN_RADIUS) return 'rim';
    return this.computeMask(x, z) === 0 ? 'tree' : null;
  }

  /** Abstand zum gesperrten Platz am Baum, innerhalb davon negativ */
  public getDistanceToTree(x: number, z: number): number {
    return (
      Math.min(Infinity, ...this.contacts.map((c) => Math.hypot(x - c.x, z - c.z) - c.radius)) -
      PROTECTED_MARGIN
    );
  }

  /** Höhenlinien aller Hügel und Mulden, als lose Streckenstücke */
  public getContours(): ContourSegment[] {
    if (this.contours) return this.contours;
    const contours: ContourSegment[] = [];
    const { heights } = this;
    const corner = (ix: number, iz: number) => {
      const i = iz * SIZE + ix;
      return { x: toWorld(ix), z: toWorld(iz), height: heights[i] * this.mask[i] };
    };
    for (let iz = 0; iz < SIZE - 1; iz++) {
      for (let ix = 0; ix < SIZE - 1; ix++) {
        const i = iz * SIZE + ix;
        // Der größte Teil der Lichtung ist unverändert
        if (!heights[i] && !heights[i + 1] && !heights[i + SIZE] && !heights[i + SIZE + 1]) continue;
        const a = corner(ix, iz);
        const c = corner(ix + 1, iz + 1);
        for (const triangle of [
          [a, corner(ix + 1, iz), c],
          [a, c, corner(ix, iz + 1)]
        ]) {
          const [h1, h2, h3] = triangle.map((p) => p.height);
          const highest = Math.max(h1, h2, h3);
          let step = Math.ceil(Math.min(h1, h2, h3) / CONTOUR_STEP - 0.5);
          for (; (step + 0.5) * CONTOUR_STEP < highest; step++) {
            const level = (step + 0.5) * CONTOUR_STEP;
            // Eine Höhe schneidet ein Dreieck immer an genau zwei Kanten
            const cuts = triangle.flatMap((p, k) => {
              const q = triangle[(k + 1) % 3];
              if (p.height > level === q.height > level) return [];
              const t = (level - p.height) / (q.height - p.height);
              return [{ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t }];
            });
            if (cuts.length === 2) contours.push({ from: cuts[0], to: cuts[1], level });
          }
        }
      }
    }
    this.contours = contours;
    return contours;
  }

  /** Umriss des gesperrten Bereichs um den Baum, auf Wunsch mit zusätzlichem Abstand */
  public getProtectedOutline(steps: number, distance = 0): Array<{ x: number; z: number }> {
    const [trunk] = this.contacts;
    if (!trunk) return [];
    return Array.from({ length: steps }, (_, i) => {
      const angle = (i / steps) * Math.PI * 2;
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);
      let reach = 0;
      for (const c of this.contacts) {
        // Wo der Strahl vom Stamm nach außen diesen Kreis wieder verlässt
        const along = (c.x - trunk.x) * dx + (c.z - trunk.z) * dz;
        const asideSq = (c.x - trunk.x) ** 2 + (c.z - trunk.z) ** 2 - along ** 2;
        const halfSq = (c.radius + PROTECTED_MARGIN + distance) ** 2 - asideSq;
        if (halfSq >= 0) reach = Math.max(reach, along + Math.sqrt(halfSq));
      }
      return { x: trunk.x + dx * reach, z: trunk.z + dz * reach };
    });
  }

  /**
   * Formt den Boden mit einem weichen Pinsel. `amount`: beim Heben und Senken Meter in der Mitte des
   * Pinsels, beim Glätten der Anteil (0–1), um den sich die Höhen angleichen.
   * Liefert den veränderten Ausschnitt oder null, wenn sich hier nichts ändern lässt.
   */
  public brush(
    tool: TerrainTool,
    x: number,
    z: number,
    radius: number,
    amount: number
  ): TerrainRegion | null {
    const reach = Math.ceil(radius / TERRAIN_CELL);
    const cx = Math.round(toIndex(x));
    const cz = Math.round(toIndex(z));
    const minIx = Math.max(1, cx - reach);
    const maxIx = Math.min(SIZE - 2, cx + reach);
    const minIz = Math.max(1, cz - reach);
    const maxIz = Math.min(SIZE - 2, cz + reach);
    const negligible = amount * NEGLIGIBLE[tool];
    const changes: Array<[index: number, height: number]> = [];

    for (let iz = minIz; iz <= maxIz; iz++) {
      for (let ix = minIx; ix <= maxIx; ix++) {
        const i = iz * SIZE + ix;
        if (this.mask[i] === 0) continue;
        const t = Math.hypot(toWorld(ix) - x, toWorld(iz) - z) / radius;
        if (t >= 1) continue;
        const next = this.shape(tool, i, amount * (1 - t * t) ** 2, 1 - t * t);
        if (Math.abs(next - this.heights[i]) > negligible) changes.push([i, next]);
      }
    }
    if (changes.length === 0) return null;
    // Erst jetzt eintragen: Alle Punkte sollen sich auf denselben Stand ihrer Nachbarn beziehen
    this.write(changes);
    return { minX: toWorld(minIx), maxX: toWorld(maxIx), minZ: toWorld(minIz), maxZ: toWorld(maxIz) };
  }

  public reset(): void {
    this.heights.fill(0);
    this.encoded = '';
    this.markChanged();
  }

  /** Rundet auf die Genauigkeit des Speicherstands, damit nach dem Laden alles unverändert steht */
  public roundToSaved(): void {
    this.heights.forEach((h, i) => (this.heights[i] = Math.round(h * 1000) / 1000));
  }

  /** Kompakter Text für Speicher und Export; leer = nichts verändert. Auflösung: ein Millimeter */
  public encode(): string {
    if (this.encoded === null) {
      const values = Int16Array.from(this.heights, (h) => Math.round(h * 1000));
      this.encoded = values.some((v) => v !== 0) ? toBase64(new Uint8Array(values.buffer)) : '';
    }
    return this.encoded;
  }

  /** Übernimmt einen gespeicherten Stand; ein unlesbarer Text ergibt den natürlichen Boden. */
  public load(text: string): void {
    const values = decodeTerrain(text);
    this.reset();
    if (!values) return;
    this.heights.set(values);
    this.encoded = null;
  }

  private markChanged(): void {
    this.contours = null;
    this.changeCount++;
  }

  /** `steepness`: Zum Rand des Pinsels hin bleiben die Hänge flacher, damit der Hügel weich ausläuft */
  private shape(tool: TerrainTool, i: number, amount: number, steepness: number): number {
    const { heights } = this;
    const old = heights[i];
    const beside = [heights[i - 1], heights[i + 1], heights[i - SIZE], heights[i + SIZE]];
    const diagonal = [
      heights[i - SIZE - 1],
      heights[i - SIZE + 1],
      heights[i + SIZE - 1],
      heights[i + SIZE + 1]
    ];
    const sum = (list: number[]): number => list.reduce((a, b) => a + b, 0);
    const average = (old * 4 + sum(beside) * 2 + sum(diagonal)) / 16;
    if (tool === 'smooth') return old + (average - old) * Math.min(1, amount);

    // Senken ist Heben auf dem Kopf
    const sign = tool === 'raise' ? 1 : -1;
    const room = MAX_TERRAIN_OFFSET - old * sign;
    const grown = old * sign + amount * THREE.MathUtils.clamp(room / 0.6, 0, 1);
    const step = MAX_STEP * (0.2 + 0.8 * steepness);
    const slopeLimit = Math.min(
      ...beside.map((h) => h * sign + step),
      ...diagonal.map((h) => h * sign + step * Math.SQRT2)
    );
    // Rundet Spitzen ab, die an der Steilheitsgrenze entstehen
    const rounded = grown + (average * sign - old * sign) * Math.min(0.5, amount * 5);
    return Math.max(old * sign, Math.min(rounded, slopeLimit, MAX_TERRAIN_OFFSET)) * sign;
  }

  private computeMask(x: number, z: number): number {
    const rim = 1 - THREE.MathUtils.smoothstep(Math.hypot(x, z), TERRAIN_RADIUS - RIM_FADE, TERRAIN_RADIUS);
    return rim * THREE.MathUtils.smoothstep(this.getDistanceToTree(x, z), 0, PROTECTED_FADE);
  }
}

/** Liest einen gespeicherten Stand; null = kein gültiges Gelände */
export function decodeTerrain(text: string): Float32Array | null {
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    return null;
  }
  if (binary.length !== SIZE * SIZE * 2) return null;
  const values = new Int16Array(Uint8Array.from(binary, (c) => c.charCodeAt(0)).buffer);
  const limit = MAX_TERRAIN_OFFSET;
  return Float32Array.from(values, (v) => THREE.MathUtils.clamp(v / 1000, -limit, limit));
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Liest zwischen den vier umliegenden Rasterpunkten ab; außerhalb des Rasters ist nichts verändert */
export function sampleGrid(valueAt: (index: number) => number, x: number, z: number): number {
  const fx = toIndex(x);
  const fz = toIndex(z);
  if (!(fx >= 0 && fz >= 0 && fx < SIZE - 1 && fz < SIZE - 1)) return 0;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = fx - ix;
  const tz = fz - iz;
  const i = iz * SIZE + ix;
  return (
    (valueAt(i) * (1 - tx) + valueAt(i + 1) * tx) * (1 - tz) +
    (valueAt(i + SIZE) * (1 - tx) + valueAt(i + SIZE + 1) * tx) * tz
  );
}

/**
 * Findet die Stelle, an der ein Strahl von oben auf den Boden trifft. Deutlich schneller als der Test
 * gegen alle Dreiecke des Bodens, der beim Formen in jedem Bild nötig wäre.
 */
export function castRayOnGround(
  ray: THREE.Ray,
  getHeightAt: HeightAt,
  halfExtent: number,
  maxHeight: number
): THREE.Vector3 | null {
  const { origin, direction } = ray;
  // Darüber ist sicher Luft: gleich bis zur höchstmöglichen Erhebung springen
  let t = origin.y > maxHeight && direction.y < 0 ? (maxHeight - origin.y) / direction.y : 0;
  const point = new THREE.Vector3();
  const gapAt = (at: number): number => {
    ray.at(at, point);
    return point.y - getHeightAt(point.x, point.z);
  };

  // Steiler als dieses Gefälle wird der Boden nirgends, deshalb kann kein Schritt durch ihn hindurchgehen
  const steepest = 2.5;
  const closing = steepest * Math.hypot(direction.x, direction.z) - direction.y;
  if (closing <= 0) return null;
  for (let i = 0; i < 400; i++) {
    const gap = gapAt(t);
    if (gap < 0 && i === 0) return null;
    if (gap < 0.002) return Math.max(Math.abs(point.x), Math.abs(point.z)) <= halfExtent ? point : null;
    const isLeaving =
      (direction.y >= 0 && point.y > maxHeight) ||
      (Math.abs(point.x) > halfExtent && point.x * direction.x > 0) ||
      (Math.abs(point.z) > halfExtent && point.z * direction.z > 0);
    if (isLeaving) return null;
    t += Math.max(0.004, gap / closing);
  }
  return null;
}
