import * as THREE from 'three';
import type { WindSystem } from '../core/WindSystem';
import type { SceneWater } from '../environment/GroundClearing';
import type { SnowUniform } from '../environment/snowShader';
import type {
  BranchAnchorHit,
  BranchArchHit,
  StoneShapeHit,
  SurfaceHit,
  VolumeZoneHit
} from '../editor/ProjectionMapper';
import type { BarkOpening } from '../tree/barkCut';
import type { PerchPoint, TreeSkeleton } from '../tree/types';
import type { SurfaceSpot, TreeChange } from './treeAttachment';

export type PlacementMode =
  | 'branch-stroke'
  | 'surface-paint'
  | 'branch-perch'
  | 'tree-roam'
  | 'volume-zone'
  | 'ground-shape';

/** Wo das Werkzeug „Bewegen“ ein Objekt hinsetzen darf; 'fixed' = fest verwachsen, nur entfernbar */
export type ObjectMovement = 'ground' | 'branch' | 'bark' | 'air' | 'fixed';

/** Einmaliges Geräusch, das zu einer Bewegung gehört: Platscher, Schlag mit der Biberkelle, Nagen */
export type MovementSound = 'splash' | 'slap' | 'gnaw';

export type ObjectCategory = 'animals' | 'water' | 'mushrooms' | 'plants' | 'stones' | 'magic';

/**
 * Was ein Objekt am Boden mit Seen und Flüssen zu tun hat: Es steht darin auf dem Grund (Steine, Schilf),
 * treibt darauf, wenn es nicht an Land sitzt (Frosch), oder lebt nur im Wasser (Ente, Seerose).
 */
export type WaterHabit = 'stands' | 'floats' | 'lives';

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
  /** Form der Rinde ohne ausgeschnittene Öffnungen, in Weltkoordinaten */
  getBark?: () => THREE.BufferGeometry | null;
  wind: WindSystem;
  isNight: () => boolean;
  snowUniform?: SnowUniform;
  getGroundHeight?: (x: number, z: number) => number;
  water?: SceneWater;
  playSound?: (id: MovementSound) => void;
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
  /** Hier braucht das Objekt ein Loch in der Rinde */
  opening?: Omit<BarkOpening, 'matrix'>;
  /** Stellen, an denen man das Objekt antippen kann, wenn es aus mehreren Tieren besteht */
  getTouchPoints?(): THREE.Vector3[];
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
  /** Nur für `movement: 'ground'`; ohne Angabe weicht das Objekt dem Wasser aus */
  waterHabit?: WaterHabit;
  /** Wandert von selbst umher: Beim Bearbeiten zählt, wo es gerade ist, nicht wohin es gesetzt wurde */
  roams?: boolean;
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
   * Nur für `movement: 'bark'`: Rückt eine angetippte Stelle dorthin, wo das Objekt richtig sitzt
   * (Türen stehen auf dem Boden, Fenster schauen gerade vom Stamm weg). null = hier passt es nicht.
   * @param touched Rinde unter dem Finger, von vorn nach hinten
   */
  fitToTrunk?(
    touched: SurfaceSpot[],
    scale: number,
    skeleton: TreeSkeleton,
    getGroundHeight?: (x: number, z: number) => number
  ): SurfaceSpot | null;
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
