import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type Triple = readonly [number, number, number];

/** Berechnet die Farbe je Punkt aus seiner Lage im noch nicht verschobenen Teil */
export type Coat = (x: number, y: number, z: number, target: THREE.Color) => THREE.Color;
export type PartColor = number | Coat;

export interface PartPlacement {
  position?: Triple;
  rotation?: Triple;
  scale?: Triple | number;
}

/**
 * Setzt ein Tier aus vielen Einzelteilen zu einer einzigen Form mit Farben an den Eckpunkten zusammen.
 * So kostet es die Grafikkarte einen Zeichenaufruf statt zwanzig.
 */
export class ModelBuilder {
  private readonly parts: THREE.BufferGeometry[] = [];

  /** Übernimmt die Form; sie wird danach nicht mehr gebraucht. */
  public add(geometry: THREE.BufferGeometry, color: PartColor, placement: PartPlacement = {}): this {
    const { position = [0, 0, 0], rotation = [0, 0, 0], scale = 1 } = placement;
    const points = geometry.attributes.position;
    const colors = new Float32Array(points.count * 3);
    const tint = new THREE.Color();
    for (let i = 0; i < points.count; i++) {
      if (typeof color === 'number') tint.setHex(color);
      else color(points.getX(i), points.getY(i), points.getZ(i), tint);
      tint.toArray(colors, i * 3);
    }
    const part = new THREE.BufferGeometry();
    part.setAttribute('position', points);
    part.setAttribute('normal', geometry.attributes.normal);
    part.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    part.setIndex(geometry.index ?? Array.from({ length: points.count }, (_, i) => i));
    const size = typeof scale === 'number' ? ([scale, scale, scale] as const) : scale;
    this.parts.push(
      part.applyMatrix4(
        new THREE.Matrix4().compose(
          new THREE.Vector3(...position),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
          new THREE.Vector3(...size)
        )
      )
    );
    return this;
  }

  /** Dasselbe Teil links und rechts */
  public addPair(createGeometry: () => THREE.BufferGeometry, color: PartColor, placement: PartPlacement): this {
    const { position = [0, 0, 0], rotation = [0, 0, 0], scale } = placement;
    this.add(createGeometry(), color, placement);
    return this.add(createGeometry(), color, {
      position: [-position[0], position[1], position[2]],
      rotation: [rotation[0], -rotation[1], -rotation[2]],
      scale
    });
  }

  public build(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts);
    for (const part of this.parts) part.dispose();
    return merged;
  }
}

const overlay = new THREE.Color();

/** Mischt eine zweite Farbe in `target`, z. B. für Tupfen oder einen helleren Bauch */
export function blend(target: THREE.Color, hex: number, amount: number): THREE.Color {
  return target.lerp(overlay.setHex(hex), THREE.MathUtils.clamp(amount, 0, 1));
}

/** Formt eine Kugel Punkt für Punkt um, z. B. zu einem Entenkörper */
export function createShapedSphere(
  widthSegments: number,
  heightSegments: number,
  shape: (point: THREE.Vector3) => void
): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(1, widthSegments, heightSegments);
  const points = geometry.attributes.position;
  const point = new THREE.Vector3();
  for (let i = 0; i < points.count; i++) {
    shape(point.fromBufferAttribute(points, i));
    points.setXYZ(i, point.x, point.y, point.z);
  }
  geometry.computeVertexNormals();
  weldSeam(geometry, widthSegments, heightSegments);
  return geometry;
}

/** An der Naht der Kugel liegen Punkte doppelt; ohne gemeinsame Neigung wäre dort eine Kante zu sehen. */
function weldSeam(geometry: THREE.BufferGeometry, widthSegments: number, heightSegments: number): void {
  const normals = geometry.attributes.normal;
  const row = widthSegments + 1;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const setAll = (indices: number[], normal: THREE.Vector3): void => {
    for (const i of indices) normals.setXYZ(i, normal.x, normal.y, normal.z);
  };
  for (let y = 1; y < heightSegments; y++) {
    const [first, last] = [y * row, y * row + widthSegments];
    a.fromBufferAttribute(normals, first).add(b.fromBufferAttribute(normals, last)).normalize();
    setAll([first, last], a);
  }
  for (const start of [0, heightSegments * row]) {
    const pole = Array.from({ length: row }, (_, i) => start + i);
    a.set(0, 0, 0);
    for (const i of pole) a.add(b.fromBufferAttribute(normals, i));
    setAll(pole, a.normalize());
  }
}
