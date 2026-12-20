import * as THREE from 'three';
import {
  getSurfaceHeight,
  isWaterTool,
  type GroundClearing,
  type GroundShape,
  type GroundTool
} from '../environment/GroundClearing';
import {
  mergeRegions,
  TERRAIN_CELL,
  TERRAIN_RADIUS,
  type TerrainRegion,
  type TerrainTool
} from '../environment/TerrainMap';
import { getRoomForWater, TREE_DISTANCE, type WaterStroke } from '../environment/WaterStroke';
import { GroundFollower } from '../objects/groundFollow';
import type { SceneObjectManager } from '../objects/ObjectRegistry';
import { screenToNdc, type ScreenPoint } from './ProjectionMapper';

export interface TerrainEditorHost {
  ground: GroundClearing;
  objects: SceneObjectManager;
  getCamera: () => THREE.Camera;
  getSize: () => { width: number; height: number };
  getBrush: () => { tool: GroundTool; radius: number };
  /** Der Boden ändert sich gerade unter dem Finger */
  onSculpt: (region: TerrainRegion) => void;
  /** Ein Strich ist fertig und hat etwas verändert. `lost`: Namen der Wassertiere, denen das Wasser fehlt */
  onCommit: (tool: GroundTool, lost: string[]) => void;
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
  tool: GroundTool;
  radius: number;
  /** Liegt der Anfang an einer Stelle, an der kein Wasser stehen kann? */
  lock: 'tree' | 'rim' | null;
  /** Nur bei den Wasser-Werkzeugen */
  water: WaterStroke | null;
  /**
   * Gezielt wird auf den Boden, wie er beim Ansetzen war. Auf dem gewachsenen Hügel träfe der Finger
   * eine Stelle näher an der Kamera, und der Pinsel würde beim Halten davonwandern.
   */
  before: GroundShape;
  /** Derselbe Stand zum Zurückholen, falls der Strich nichts Sichtbares bewirkt */
  savedTerrain: string;
  savedWater: string;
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
const MIN_VISIBLE_CHANGE: Record<GroundTool, number> = {
  raise: 0.02,
  lower: 0.02,
  smooth: 0.004,
  lake: 0.05,
  river: 0.05,
  drain: 0.05
};
/** Erst nach diesem Stück wächst ein Gewässer weiter (Meter) */
const WATER_STEP = 0.15;
const OUTLINE_STEPS = 56;

const NOTHING_CHANGED: Record<GroundTool, string> = {
  raise: 'Höher geht es hier nicht',
  lower: 'Tiefer geht es hier nicht',
  smooth: 'Hier ist der Boden schon glatt',
  lake: 'Hier ist schon Wasser',
  river: 'Hier ist schon Wasser',
  drain: 'Hier ist kein Wasser'
};
const LOCKED = {
  tree: '🔒 Rund um den Baum bleibt der Boden, wie er ist',
  rim: 'So weit draußen lässt sich der Boden nicht formen'
};
const LOCKED_FOR_WATER = {
  tree: '🔒 Direkt am Baum bleibt es trocken',
  rim: 'So weit draußen kann kein Wasser stehen'
};

const raycaster = new THREE.Raycaster();

/**
 * Werkzeuge im Bereich „Gelände“: Der Boden wächst, sinkt oder glättet sich, solange der Finger liegt.
 * Seen und Flüsse graben sich entlang der gemalten Linie ein.
 */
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
    if (!stroke) return;
    if (stroke.water) this.extendWater(stroke, stroke.water);
    else this.sculptTo(stroke, (stroke.tool === 'smooth' ? SMOOTH_SPEED : SCULPT_SPEED) * dt);
  }

  /** Schließt einen laufenden Strich ab, auch wenn der Finger noch liegt */
  public finish(): void {
    const { stroke } = this;
    if (!stroke) return;
    this.stroke = null;
    const { tool, lock, water, follower, savedTerrain, savedWater } = stroke;
    const { ground } = this.host;
    if (water) {
      this.extendWater(stroke, water);
      const filled = ground.finishWater(water);
      if (filled) {
        stroke.region = mergeRegions(stroke.region, filled);
        this.host.onSculpt(filled);
      }
    }
    ground.terrain.roundToSaved();
    const { region } = stroke;
    // Eine Delle am Ufer allein ist noch kein See: Bei Gewässern zählt, was sich im Nassen getan hat
    const addsWater = tool === 'lake' || tool === 'river';
    const isVisible = this.getPeakChange(stroke.before, addsWater) >= MIN_VISIBLE_CHANGE[tool];
    if (region && !isVisible) {
      ground.loadGround(savedTerrain, savedWater);
      this.host.onSculpt(region);
    }
    const lost = follower.apply();
    if (isVisible) this.host.onCommit(tool, lost);
    else this.host.onMessage(lock ? LOCKED_FOR_WATER[lock] : NOTHING_CHANGED[tool]);
  }

  public getGuide(): TerrainGuide {
    const { ground } = this.host;
    const onGround = (x: number, z: number): THREE.Vector3 =>
      new THREE.Vector3(x, ground.getSurfaceHeightAt(x, z) + 0.04, z);
    const center = this.findTarget();
    const { tool, radius } = this.stroke ?? this.host.getBrush();
    const canFlood = tool === 'lake' || tool === 'river';
    return {
      contours: ground.terrain
        .getContours()
        // Unter Wasser sieht man den Grund nicht, dort würden die Linien nur stören
        .filter(({ from, to }) => !ground.isWater((from.x + to.x) / 2, (from.z + to.z) / 2))
        .map(({ from, to, level }) => ({
          from: onGround(from.x, from.z),
          to: onGround(to.x, to.z),
          isRaised: level > 0
        })),
      protectedArea: ground.terrain
        .getProtectedOutline(OUTLINE_STEPS, canFlood ? TREE_DISTANCE : 0)
        .map(({ x, z }) => onGround(x, z)),
      brush: center && {
        isLocked: !this.stroke && this.getLock(tool, center) !== null,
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
    const { tool, radius } = getBrush();
    const lock = this.getLock(tool, target);
    // Ein Fluss darf am Rand der Lichtung oder am Baum beginnen: Wasser kommt erst, wo Platz dafür ist
    if (lock && !isWaterTool(tool)) {
      this.host.onMessage(LOCKED[lock]);
      return;
    }
    const before = ground.snapshotShape();
    this.stroke = {
      tool,
      radius,
      lock,
      water: isWaterTool(tool) ? ground.startWaterStroke(tool, radius) : null,
      before,
      savedTerrain: ground.terrain.encode(),
      savedWater: ground.water.encode(),
      follower: new GroundFollower(objects, ground, before),
      last: target,
      region: null
    };
    if (this.stroke.water) this.paintWater(this.stroke, this.stroke.water, [target]);
    else this.sculptTo(this.stroke, tool === 'smooth' ? 1 : TAP_AMOUNT);
  }

  private getLock(tool: GroundTool, { x, z }: THREE.Vector3): 'tree' | 'rim' | null {
    const { terrain } = this.host.ground;
    if (tool === 'drain') return null;
    if (!isWaterTool(tool)) return terrain.getLock(x, z);
    if (getRoomForWater(terrain, x, z) > 0) return null;
    return terrain.getDistanceToTree(x, z) < TREE_DISTANCE ? 'tree' : 'rim';
  }

  /** Führt das Gewässer bis unter den Finger weiter */
  private extendWater(stroke: Stroke, water: WaterStroke): void {
    const target = this.findTarget();
    if (!target || target.distanceTo(stroke.last) < WATER_STEP) return;
    // Auch ein schneller Wisch ergibt eine durchgehende Linie mit Stützpunkten für die Strömung
    const steps = Math.ceil(target.distanceTo(stroke.last) / 0.5);
    const path = Array.from({ length: steps }, (_, i) => stroke.last.clone().lerp(target, (i + 1) / steps));
    stroke.last = target;
    this.paintWater(stroke, water, path);
  }

  private paintWater(stroke: Stroke, water: WaterStroke, path: THREE.Vector3[]): void {
    const region = this.host.ground.extendWater(water, path);
    if (!region) return;
    stroke.region = mergeRegions(stroke.region, region);
    stroke.follower.preview();
    this.host.onSculpt(region);
  }

  private sculptTo(stroke: Stroke, amount: number): void {
    // Über dem Horizont gibt es keinen Boden: Der Pinsel wartet, bis der Finger zurückkommt
    const target = this.findTarget();
    if (!target) return;
    const { radius, last, follower } = stroke;
    const tool = stroke.tool as TerrainTool;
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

  /** Größter Höhenunterschied zu vorher, am Boden oder an der Wasseroberfläche */
  private getPeakChange(before: GroundShape, isOnlyInWater: boolean): number {
    const { ground } = this.host;
    let peak = 0;
    for (let x = -TERRAIN_RADIUS; x <= TERRAIN_RADIUS; x += TERRAIN_CELL) {
      for (let z = -TERRAIN_RADIUS; z <= TERRAIN_RADIUS; z += TERRAIN_CELL) {
        if (isOnlyInWater && !ground.isWater(x, z)) continue;
        peak = Math.max(
          peak,
          Math.abs(ground.getHeightAt(x, z) - before.getHeightAt(x, z)),
          Math.abs(ground.getSurfaceHeightAt(x, z) - getSurfaceHeight(before, x, z))
        );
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
