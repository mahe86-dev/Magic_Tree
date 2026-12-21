import * as THREE from 'three';
import type { BarkOpening } from './barkCut';

export type TreeSpeciesId = 'oak' | 'willow' | 'pine' | 'birch';
export type FoliageStyle = 'abstract' | 'realistic';
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

export interface Point2D {
  x: number;
  y: number;
}

export interface TreeSketchData {
  canopyStrokes: Point2D[][];
  trunkStrokes: Point2D[][];
}

export interface BranchNode {
  id: number;
  parentId: number | null;
  position: THREE.Vector3;
  radius: number;
  depth: number;
  isTrunk: boolean;
}

export interface BranchSegment {
  id: number;
  /** ID des Segments, an dessen Ende dieses beginnt (null = wächst direkt aus dem Boden) */
  parentId: number | null;
  start: THREE.Vector3;
  end: THREE.Vector3;
  radiusStart: number;
  radiusEnd: number;
  depth: number;
  isTrunk: boolean;
}

export interface PerchPoint {
  id: string;
  segmentId: number;
  position: THREE.Vector3;
  normal: THREE.Vector3;
  tangent: THREE.Vector3;
  radius: number;
  occupiedBy: string | null;
}

export interface TreeSkeleton {
  species: TreeSpeciesId;
  nodes: BranchNode[];
  segments: BranchSegment[];
  perchPoints: PerchPoint[];
  rootPoints: Array<{ position: THREE.Vector3; normal: THREE.Vector3 }>;
  canopyBounds: THREE.Box3;
  bounds: THREE.Box3;
}

export interface GeneratedTree {
  group: THREE.Group;
  barkMesh: THREE.Mesh;
  /** Die Rinde ohne ausgeschnittene Öffnungen */
  barkGeometry: THREE.BufferGeometry;
  foliageMeshes: THREE.Object3D[];
  skeleton: TreeSkeleton;
  /** Stellen in der Krone, von denen Blätter und Blüten herabfallen können */
  leafSpots: THREE.Vector3[];
  setFoliageXRay(enabled: boolean): void;
  /** Färbt das Laub um und lässt es sprießen bzw. fallen; `animate` = sanfter Übergang über `update` */
  setSeason(season: Season, animate: boolean): void;
  update(dt: number): void;
  updateSnowVisibility?(snowAmount: number): void;
  /** Schneidet Platz für Türen und Fenster in Rinde und Schneedecke; ohne Änderung geschieht nichts */
  cutOpenings(openings: readonly BarkOpening[]): void;
  dispose(): void;
}
