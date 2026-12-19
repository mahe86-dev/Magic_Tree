import * as THREE from 'three';
import type { GroundClearing } from '../environment/GroundClearing';
import {
  mergeRegions,
  TERRAIN_CELL,
  TERRAIN_RADIUS,
  type HeightAt,
  type TerrainRegion,
  type TerrainTool
} from '../environment/TerrainMap';
import { GroundFollower } from '../objects/groundFollow';
import type { SceneObjectManager } from '../objects/ObjectRegistry';
import { screenToNdc, type ScreenPoint } from './ProjectionMapper';

export interface TerrainEditorHost {
  ground: GroundClearing;
  objects: SceneObjectManager;
  getCamera: () => THREE.Camera;
  getSize: () => { width: number; height: number };
  getBrush: () => { tool: TerrainTool; radius: number };
  /** Der Boden ändert sich gerade unter dem Finger */
  onSculpt: (region: TerrainRegion) => void;
  /** Ein Strich ist fertig und hat etwas verändert */
  onCommit: (tool: TerrainTool) => void;
  onMessage: (text: string) => void;
}

/** Linien auf dem Boden, die beim Formen zur Orientierung dienen */
export interface TerrainGuide {
  /** Höhenlinien: Von schräg oben wären Hügel und Mulden auf der grünen Wiese sonst kaum zu erkennen */
  contours: Array<{ from: THREE.Vector3; to: THREE.Vector3; isRaised: boolean }>;
  protectedArea: THREE.Vector3[];
  brush: { outline: THREE.Vector3[]; isLocked: boolean } | null;
}

export type TerrainPointerPhase = 'down' | 'move' | 'up' | 'leave';

interface Stroke {
  tool: TerrainTool;
  radius: number;
  /**
   * Gezielt wird auf den Boden, wie er beim Ansetzen war. Auf dem gewachsenen Hügel träfe der Finger
   * eine Stelle näher an der Kamera, und der Pinsel würde beim Halten davonwandern.
   */
  before: HeightAt;
  /** Derselbe Stand zum Zurückholen, falls der Strich nichts Sichtbares bewirkt */
  savedTerrain: string;
  follower: GroundFollower;
  last: THREE.Vector3;
  region: TerrainRegion | null;
}

/** Meter je Sekunde in der Mitte des Pinsels, solange der Finger liegt */
const SCULPT_SPEED = 1.5;
/** So viel bewirkt schon ein kurzes Antippen */
const TAP_AMOUNT = 0.1;
/** Glättungsdurchgänge je Sekunde */
const SMOOTH_SPEED = 14;
/** Darunter ist ein Strich nicht zu sehen und zählt nicht als Änderung (in Metern) */
const MIN_VISIBLE_CHANGE: Record<TerrainTool, number> = { raise: 0.02, lower: 0.02, smooth: 0.004 };
const OUTLINE_STEPS = 56;

const NOTHING_CHANGED: Record<TerrainTool, string> = {
  raise: 'Höher geht es hier nicht',
  lower: 'Tiefer geht es hier nicht',
  smooth: 'Hier ist der Boden schon glatt'
};
const LOCKED = {
  tree: '🔒 Rund um den Baum bleibt der Boden, wie er ist',
  rim: 'So weit draußen lässt sich der Boden nicht formen'
};

const raycaster = new THREE.Raycaster();

/** Werkzeuge im Bereich „Gelände“: Der Boden wächst, sinkt oder glättet sich, solange der Finger liegt. */
export class TerrainEditor {
  private stroke: Stroke | null = null;
  private pointer: ScreenPoint | null = null;

  constructor(private readonly host: TerrainEditorHost) {}

  public handlePointer(phase: TerrainPointerPhase, pt: ScreenPoint): void {
    this.pointer = phase === 'leave' ? null : pt;
    if (phase === 'down') this.begin();
    else if (phase === 'up') this.finish();
  }

  public update(dt: number): void {
    const { stroke } = this;
    if (stroke) this.sculptTo(stroke, (stroke.tool === 'smooth' ? SMOOTH_SPEED : SCULPT_SPEED) * dt);
  }

  /** Schließt einen laufenden Strich ab, auch wenn der Finger noch liegt */
  public finish(): void {
    const { stroke } = this;
    if (!stroke) return;
    this.stroke = null;
    const { tool, region, follower, savedTerrain } = stroke;
    const { ground } = this.host;
    ground.terrain.roundToSaved();
    const isVisible = this.getPeakChange(stroke.before) >= MIN_VISIBLE_CHANGE[tool];
    if (region && !isVisible) {
      ground.loadTerrain(savedTerrain);
      this.host.onSculpt(region);
    }
    follower.apply();
    if (isVisible) this.host.onCommit(tool);
    else this.host.onMessage(NOTHING_CHANGED[tool]);
  }

  public getGuide(): TerrainGuide {
    const { ground } = this.host;
    const onGround = (x: number, z: number): THREE.Vector3 =>
      new THREE.Vector3(x, ground.getHeightAt(x, z) + 0.04, z);
    const center = this.findTarget();
    const radius = this.stroke?.radius ?? this.host.getBrush().radius;
    return {
      contours: ground.terrain.getContours().map(({ from, to, level }) => ({
        from: onGround(from.x, from.z),
        to: onGround(to.x, to.z),
        isRaised: level > 0
      })),
      protectedArea: ground.terrain.getProtectedOutline(OUTLINE_STEPS).map(({ x, z }) => onGround(x, z)),
      brush: center && {
        isLocked: !this.stroke && ground.terrain.getLock(center.x, center.z) !== null,
        outline: Array.from({ length: OUTLINE_STEPS }, (_, i) => {
          const angle = (i / OUTLINE_STEPS) * Math.PI * 2;
          return onGround(center.x + Math.cos(angle) * radius, center.z + Math.sin(angle) * radius);
        })
      }
    };
  }

  /** Ändert sich mit allem, was die Linien verschiebt */
  public getGuideKey(): string {
    const target = this.stroke ? performance.now() : `${this.pointer?.x},${this.pointer?.y}`;
    return `${target},${this.host.ground.terrain.revision}`;
  }

  private begin(): void {
    const { ground, objects, getBrush } = this.host;
    const target = this.findTarget();
    if (!target) return;
    const lock = ground.terrain.getLock(target.x, target.z);
    if (lock) {
      this.host.onMessage(LOCKED[lock]);
      return;
    }
    const { tool, radius } = getBrush();
    const before = ground.snapshotHeights();
    this.stroke = {
      tool,
      radius,
      before,
      savedTerrain: ground.terrain.encode(),
      follower: new GroundFollower(objects, ground, before),
      last: target,
      region: null
    };
    this.sculptTo(this.stroke, tool === 'smooth' ? 1 : TAP_AMOUNT);
  }

  private sculptTo(stroke: Stroke, amount: number): void {
    // Über dem Horizont gibt es keinen Boden: Der Pinsel wartet, bis der Finger zurückkommt
    const target = this.findTarget();
    if (!target) return;
    const { tool, radius, last, follower } = stroke;
    // Auch ein schneller Wisch soll eine durchgehende Spur hinterlassen
    const steps = Math.max(1, Math.ceil(last.distanceTo(target) / (radius * 0.35)));
    const path = Array.from({ length: steps }, (_, i) => last.clone().lerp(target, (i + 1) / steps));
    stroke.last = target;
    const region = this.host.ground.sculpt(tool, path, radius, amount / steps);
    if (!region) return;
    stroke.region = mergeRegions(stroke.region, region);
    follower.preview();
    this.host.onSculpt(region);
  }

  private getPeakChange(before: HeightAt): number {
    const { ground } = this.host;
    let peak = 0;
    for (let x = -TERRAIN_RADIUS; x <= TERRAIN_RADIUS; x += TERRAIN_CELL) {
      for (let z = -TERRAIN_RADIUS; z <= TERRAIN_RADIUS; z += TERRAIN_CELL) {
        peak = Math.max(peak, Math.abs(ground.getHeightAt(x, z) - before(x, z)));
      }
    }
    return peak;
  }

  private findTarget(): THREE.Vector3 | null {
    if (!this.pointer) return null;
    const { width, height } = this.host.getSize();
    raycaster.setFromCamera(screenToNdc(this.pointer, width, height), this.host.getCamera());
    return this.host.ground.findHit(raycaster.ray, this.stroke?.before);
  }
}
