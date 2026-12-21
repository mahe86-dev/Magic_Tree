import * as THREE from 'three';

/** Rundes Loch in der Rinde, in dem eine Tür oder ein Fenster sitzt */
export interface BarkOpening {
  /** Lage des Objekts in der Welt; alle Maße gelten in seinen eigenen Einheiten, +Z zeigt nach draußen */
  matrix: THREE.Matrix4;
  radius: number;
  back: number;
  front: number;
}

/** Anteil der drei Ecken eines Dreiecks an einem Punkt darin */
type Weights = readonly [number, number, number];
type Polygon = Weights[];

const CORNERS: Polygon = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1]
];
/** Das Loch ist ein Vieleck; die Einfassung verdeckt seine Kanten */
const SIDES = 24;
const DIRECTIONS = Array.from({ length: SIDES }, (_, i) => {
  const angle = (i / SIDES) * Math.PI * 2;
  return [Math.cos(angle), Math.sin(angle)] as const;
});
const EPS = 1e-6;

/** Teilt ein Vieleck an einer Ebene; `distances` = Abstand der drei Dreiecksecken, negativ liegt innen */
function split(polygon: Polygon, distances: Weights): { inside: Polygon; outside: Polygon } {
  const inside: Polygon = [];
  const outside: Polygon = [];
  const side = polygon.map((w) => w[0] * distances[0] + w[1] * distances[1] + w[2] * distances[2]);
  for (let i = 0; i < polygon.length; i++) {
    const next = (i + 1) % polygon.length;
    const [a, b] = [side[i], side[next]];
    if (a <= EPS) inside.push(polygon[i]);
    if (a >= -EPS) outside.push(polygon[i]);
    if ((a > EPS && b < -EPS) || (a < -EPS && b > EPS)) {
      const t = a / (a - b);
      const [p, q] = [polygon[i], polygon[next]];
      const cut: Weights = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
      inside.push(cut);
      outside.push(cut);
    }
  }
  return { inside: inside.length > 2 ? inside : [], outside: outside.length > 2 ? outside : [] };
}

const corner = new THREE.Vector3();

/** Eckpunkte eines Dreiecks in den Einheiten des Objekts */
function readTriangle(
  position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  index: ArrayLike<number>,
  first: number,
  toLocal: THREE.Matrix4,
  target: Float64Array
): void {
  for (let k = 0; k < 3; k++) {
    corner.fromBufferAttribute(position, index[first + k]).applyMatrix4(toLocal).toArray(target, k * 3);
  }
}

/** Liegt das Dreieck ganz neben, hinter oder vor dem Bereich? */
function isOutside(t: Float64Array, radius: number, back: number, front: number): boolean {
  return (
    Math.min(t[0], t[3], t[6]) > radius ||
    Math.max(t[0], t[3], t[6]) < -radius ||
    Math.min(t[1], t[4], t[7]) > radius ||
    Math.max(t[1], t[4], t[7]) < -radius ||
    Math.min(t[2], t[5], t[8]) > front ||
    Math.max(t[2], t[5], t[8]) < back
  );
}

/** Schneidet das Loch aus einem Dreieck; null = es wird gar nicht berührt */
function cutTriangle(pieces: Polygon[], t: Float64Array, { radius, back, front }: BarkOpening): Polygon[] | null {
  const planes: Weights[] = [
    [back - t[2], back - t[5], back - t[8]],
    [t[2] - front, t[5] - front, t[8] - front],
    ...DIRECTIONS.map(
      ([x, y]): Weights => [
        t[0] * x + t[1] * y - radius,
        t[3] * x + t[4] * y - radius,
        t[6] * x + t[7] * y - radius
      ]
    )
  ];
  let isTouched = false;
  const kept = pieces.flatMap((piece) => {
    const parts: Polygon[] = [];
    let rest = piece;
    for (const plane of planes) {
      const { inside, outside } = split(rest, plane);
      if (outside.length > 0) parts.push(outside);
      rest = inside;
      if (rest.length === 0) return [piece];
    }
    isTouched = true;
    return parts;
  });
  return isTouched ? kept : null;
}

const sphere = new THREE.Sphere();
const point = new THREE.Vector3();

/**
 * Schneidet runde Löcher in ein Rindenmesh. Das geschieht einmal beim Setzen oder Verschieben und kostet
 * danach keine Zeit mehr. Angetippt wird weiter die ganze Rinde, als wäre das Loch nicht da.
 */
export class BarkCutter {
  private readonly whole: THREE.BufferGeometry;
  private cut: THREE.BufferGeometry | null = null;
  private readonly key: number[] = [];
  /** Dreiecke, die im vorigen Schnitt ersetzt wurden */
  private replaced: number[] = [];
  private spareVertices = 0;

  constructor(private readonly mesh: THREE.Mesh) {
    this.whole = mesh.geometry;
    const { whole } = this;
    mesh.raycast = function (raycaster, hits) {
      const shown = this.geometry;
      this.geometry = whole;
      THREE.Mesh.prototype.raycast.call(this, raycaster, hits);
      this.geometry = shown;
    };
  }

  public update(openings: readonly BarkOpening[]): void {
    const key = openings.flatMap(({ matrix, radius, back, front }) => [...matrix.elements, radius, back, front]);
    if (key.length === this.key.length && key.every((value, i) => value === this.key[i])) return;
    this.key.splice(0, Infinity, ...key);
    if (openings.length === 0) {
      this.mesh.geometry = this.whole;
      return;
    }
    this.write(this.findPieces(openings));
  }

  public dispose(): void {
    this.mesh.geometry = this.whole;
    this.cut?.dispose();
    this.cut = null;
  }

  /** Alle angeschnittenen Dreiecke mit dem, was von ihnen übrig bleibt */
  private findPieces(openings: readonly BarkOpening[]): Map<number, Polygon[]> {
    const { position } = this.whole.attributes;
    const index = this.whole.index!.array;
    this.mesh.updateWorldMatrix(true, false);
    const pieces = new Map<number, Polygon[]>();
    const triangle = new Float64Array(9);
    for (const opening of openings) {
      const toWorld = this.mesh.matrixWorld.clone().invert().multiply(opening.matrix);
      const toLocal = toWorld.clone().invert();
      const depth = (opening.front - opening.back) / 2;
      sphere.set(point.set(0, 0, opening.back + depth), Math.hypot(opening.radius, depth)).applyMatrix4(toWorld);
      const { center, radius } = sphere;
      const array = position.array;
      const isFar = (vertex: number, axis: number): number => {
        const offset = array[vertex * 3 + axis] - center.getComponent(axis);
        return offset > radius ? 1 : offset < -radius ? -1 : 0;
      };
      for (let i = 0; i < index.length; i += 3) {
        // Die meisten Dreiecke liegen weit weg; das zeigt schon ein Blick auf eine Achse
        let isNear = true;
        for (let axis = 1; axis < 4 && isNear; axis++) {
          const side = isFar(index[i], axis % 3);
          isNear = side === 0 || side !== isFar(index[i + 1], axis % 3) || side !== isFar(index[i + 2], axis % 3);
        }
        if (!isNear) continue;
        readTriangle(position, index, i, toLocal, triangle);
        if (isOutside(triangle, opening.radius, opening.back, opening.front)) continue;
        const kept = cutTriangle(pieces.get(i) ?? [CORNERS], triangle, opening);
        if (kept) pieces.set(i, kept);
      }
    }
    return pieces;
  }

  private write(pieces: Map<number, Polygon[]>): void {
    let needed = 0;
    for (const polygons of pieces.values()) for (const polygon of polygons) needed += polygon.length;
    if (!this.cut || needed > this.spareVertices) this.reserve(Math.max(1500, needed * 2));

    const { attributes } = this.cut!;
    const index = this.cut!.index!;
    const source = this.whole.index!;
    for (const i of this.replaced) {
      for (let k = 0; k < 3; k++) index.setX(i + k, source.getX(i + k));
      index.addUpdateRange(i, 3);
    }
    this.replaced = [...pieces.keys()];
    const firstVertex = this.whole.attributes.position.count;
    let vertex = firstVertex;
    let end = source.count;
    for (const [i, polygons] of pieces) {
      const corners = [source.getX(i), source.getX(i + 1), source.getX(i + 2)];
      // Ein Dreieck ohne Fläche wird nicht gezeichnet
      for (let k = 0; k < 3; k++) index.setX(i + k, corners[0]);
      index.addUpdateRange(i, 3);
      for (const polygon of polygons) {
        for (let k = 2; k < polygon.length; k++) {
          index.setX(end++, vertex);
          index.setX(end++, vertex + k - 1);
          index.setX(end++, vertex + k);
        }
        for (const [a, b, c] of polygon) {
          for (const name in attributes) {
            const { array, itemSize } = attributes[name];
            for (let n = 0; n < itemSize; n++) {
              array[vertex * itemSize + n] =
                array[corners[0] * itemSize + n] * a +
                array[corners[1] * itemSize + n] * b +
                array[corners[2] * itemSize + n] * c;
            }
          }
          vertex++;
        }
      }
    }
    index.addUpdateRange(source.count, end - source.count);
    index.needsUpdate = true;
    for (const name in attributes) {
      const attribute = attributes[name] as THREE.BufferAttribute;
      attribute.addUpdateRange(firstVertex * attribute.itemSize, (vertex - firstVertex) * attribute.itemSize);
      attribute.needsUpdate = true;
    }
    this.cut!.setDrawRange(0, end);
    this.mesh.geometry = this.cut!;
  }

  /** Kopie der Rinde mit Platz für die Schnittkanten am Ende. So muss später nur dieses Ende neu zur Grafikkarte. */
  private reserve(spareVertices: number): void {
    this.cut?.dispose();
    const cut = new THREE.BufferGeometry();
    const { attributes, index } = this.whole;
    for (const name in attributes) {
      const { array, itemSize } = attributes[name];
      const copy = new Float32Array(array.length + spareVertices * itemSize);
      copy.set(array);
      cut.setAttribute(name, new THREE.BufferAttribute(copy, itemSize).setUsage(THREE.DynamicDrawUsage));
    }
    // Ein Vieleck mit n Ecken wird zu n − 2 Dreiecken
    const indices = new Uint32Array(index!.count + spareVertices * 3);
    indices.set(index!.array);
    cut.setIndex(new THREE.BufferAttribute(indices, 1).setUsage(THREE.DynamicDrawUsage));
    cut.boundingSphere = this.whole.boundingSphere?.clone() ?? null;
    cut.boundingBox = this.whole.boundingBox?.clone() ?? null;
    this.cut = cut;
    this.spareVertices = spareVertices;
    this.replaced = [];
  }
}

/** Die Rinde rund um eine Stelle, von vorn betrachtet wie ein Höhenprofil */
export class BarkRelief {
  private readonly triangles: Float64Array[] = [];

  /**
   * @param toLocal Weltkoordinaten → Einheiten des Objekts, +Z zeigt nach draußen
   * @param reach So weit neben der Mitte lässt sich die Höhe später abfragen
   * @param back Rinde weiter hinten zählt nicht
   * @param front Äste weiter vorn zählen nicht
   */
  constructor(
    bark: THREE.BufferGeometry,
    toLocal: THREE.Matrix4,
    reach: number,
    private readonly back: number,
    private readonly front: number
  ) {
    const index = bark.index!.array;
    const triangle = new Float64Array(9);
    for (let i = 0; i < index.length; i += 3) {
      readTriangle(bark.attributes.position, index, i, toLocal, triangle);
      if (!isOutside(triangle, reach, back, front)) this.triangles.push(triangle.slice());
    }
  }

  /** Vorderste Rinde an dieser Stelle; null = daneben */
  public getHeight(x: number, y: number): number | null {
    let height: number | null = null;
    for (const [ax, ay, az, bx, by, bz, cx, cy, cz] of this.triangles) {
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-10) continue;
      const b = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area;
      const c = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
      if (b < 0 || c < 0 || b + c > 1) continue;
      const z = az + (bz - az) * b + (cz - az) * c;
      if (z >= this.back && z <= this.front && (height === null || z > height)) height = z;
    }
    return height;
  }
}
