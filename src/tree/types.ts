import * as THREE from 'three';

export type TreeSpeciesId = 'oak' | 'willow' | 'pine' | 'birch';
export type FoliageStyle = 'abstract' | 'realistic';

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
  foliageMeshes: THREE.Object3D[];
  skeleton: TreeSkeleton;
  setFoliageXRay(enabled: boolean): void;
  updateSnowVisibility?(snowAmount: number): void;
  dispose(): void;
}
