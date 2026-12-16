import * as THREE from 'three';
import type { WindSystem } from '../core/WindSystem';
import type { SnowUniform } from '../environment/snowShader';
import type {
  BranchAnchorHit,
  BranchArchHit,
  StoneShapeHit,
  SurfaceHit,
  VolumeZoneHit
} from '../editor/ProjectionMapper';
import type { PerchPoint, TreeSkeleton } from '../tree/types';
import type { TreeChange } from './treeAttachment';

export type PlacementMode =
  | 'branch-stroke'
  | 'surface-paint'
  | 'branch-perch'
  | 'tree-roam'
  | 'volume-zone'
  | 'ground-shape';

/** Wo das Werkzeug „Bewegen“ ein Objekt hinsetzen darf; 'fixed' = fest verwachsen, nur entfernbar */
export type ObjectMovement = 'ground' | 'branch' | 'bark' | 'air' | 'fixed';

export type ObjectCategory = 'animals' | 'mushrooms' | 'plants' | 'stones' | 'magic';

export interface PlacementPayload {
  branchAnchors?: BranchAnchorHit[];
  branchArches?: BranchArchHit[];
  surfaceHits?: SurfaceHit[];
  stoneShape?: StoneShapeHit | null;
  /** null = bewusst kein Sitzplatz getroffen, undefined = keine Angabe (Plugin darf selbst wählen) */
  perchPoint?: PerchPoint | null;
  volumeZone?: VolumeZoneHit;
}

export interface ObjectSceneContext {
  getSkeleton: () => TreeSkeleton | null;
  wind: WindSystem;
  isNight: () => boolean;
  snowUniform?: SnowUniform;
  getGroundHeight?: (x: number, z: number) => number;
}

export interface PlacedObjectInstance {
  id: string;
  pluginId: string;
  seed: number;
  object3D: THREE.Object3D;
  /** Referenzpunkt im 3D-Raum für Radiergummi/Entfernen */
  anchorPosition: THREE.Vector3;
  /** Serialisierbare Daten für Speichern/Laden */
  data: Record<string, unknown>;
  update?(dt: number, elapsed: number, ctx: ObjectSceneContext): void;
  onTreeChanged?(skeleton: TreeSkeleton): void;
  dispose(): void;
}

export interface SceneObjectPlugin {
  id: string;
  label: string;
  hint: string;
  icon: string;
  category: ObjectCategory;
  placementMode: PlacementMode;
  movement: ObjectMovement;
  /** false = richtet sich selbst aus (Spatz, Eichhörnchen) oder nach der Rinde (Baumpilz) */
  canTurn: boolean;
  /** Erzeugt eine Instanz aus einer interaktiven 2D-Edit-Eingabe */
  createFromPlacement(
    id: string,
    seed: number,
    payload: PlacementPayload,
    ctx: ObjectSceneContext
  ): PlacedObjectInstance | null;
  /** Stellt eine Instanz aus gespeicherten JSON-Daten wieder her */
  createFromData(
    id: string,
    seed: number,
    data: Record<string, unknown>,
    ctx: ObjectSceneContext
  ): PlacedObjectInstance | null;
  /**
   * Überträgt die gespeicherten Daten fest am Baum wachsender Objekte (Lianen, Efeu, Moos, Pilze)
   * auf einen neu gewachsenen Baum. null = unverändert, das Objekt bleibt stehen.
   */
  adaptDataToTree?(
    data: Record<string, unknown>,
    seed: number,
    change: TreeChange
  ): Record<string, unknown> | null;
}
