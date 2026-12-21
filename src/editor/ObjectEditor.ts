import * as THREE from 'three';
import {
  applyPose,
  clampScale,
  getPoseMatrix,
  MAX_OBJECT_SCALE,
  MIN_OBJECT_SCALE,
  moveAttachedGroups,
  readPose,
  type ObjectPose,
  type SurfaceSnap
} from '../objects/objectPose';
import {
  findPlaceFor,
  getPlaceHeight,
  getSpotHeight,
  scatterAshore,
  scatterSpot,
  type ObjectGround
} from '../objects/groundFollow';
import type { SceneObjectManager } from '../objects/ObjectRegistry';
import { getSurfaceHeight } from '../environment/GroundClearing';
import { findPlantsOnStone } from '../objects/stonePlants';
import { toSurfaceSpot, type SurfaceSpot } from '../objects/treeAttachment';
import type { PlacedObjectInstance, SceneObjectPlugin } from '../objects/types';
import type { TreeSkeleton } from '../tree/types';
import {
  mapTapToBarkHits,
  mapTapToPerchPoint,
  projectWorldToScreen,
  screenToNdc,
  type ScreenPoint,
  type SurfaceHit
} from './ProjectionMapper';

export interface ObjectEditorHost {
  objects: SceneObjectManager;
  getCamera: () => THREE.Camera;
  getSize: () => { width: number; height: number };
  getTree: () => { barkMesh: THREE.Object3D; skeleton: TreeSkeleton } | null;
  groundMesh: THREE.Object3D;
  ground: ObjectGround;
  /** Die Szene hat sich geändert: Schritt merken & speichern */
  onCommit: (done: string, undone: string) => void;
  onSelectionChange: () => void;
  onMessage: (text: string) => void;
}

export interface SelectionInfo {
  label: string;
  icon: string;
  isFixed: boolean;
  canTurn: boolean;
  canGrow: boolean;
  canShrink: boolean;
}

/** Auswahlkreis auf dem Bildschirm */
export interface SelectionMark extends ScreenPoint {
  radius: number;
  /** Sitzt auf Ästen: freie Sitzplätze einblenden */
  showPerches: boolean;
}

interface TargetPose extends ObjectPose {
  /** Neigung der Fläche am neuen Platz, wenn sie von der bisherigen abweichen kann (Pilze) */
  surface?: THREE.Vector3;
}

/** Laufende, noch nicht übernommene Änderung am ausgewählten Objekt */
interface LiveEdit {
  from: ObjectPose;
  to: TargetPose;
  parts: Array<{ object: THREE.Object3D; base: THREE.Matrix4 }>;
  /** Moos & Efeu, das auf dem bewegten Stein wächst */
  attached: Array<{ id: string; isMoving: boolean[] }>;
}

interface Gesture {
  pointers: Map<number, ScreenPoint>;
  start: ScreenPoint;
  onObject: boolean;
  isDragging: boolean;
  pinch: { angle: number; distance: number; pose: TargetPose } | null;
}

const UP = new THREE.Vector3(0, 1, 0);
/** Kleinere Fingerbewegungen gelten noch als Antippen */
const DRAG_THRESHOLD_PX = 7;
const TOUCH_RADIUS_PX = 34;
const MIN_MARK_RADIUS_PX = 26;
/** Weiter draußen verschwinden Objekte hinter den Hügeln */
const MAX_GROUND_DISTANCE = 20;
/** Höher über dem Boden wachsen Pilze am Baum */
const ON_TREE_HEIGHT = 0.5;
const HIGHLIGHT_COLOR = new THREE.Color(0xffb84d);

const raycaster = new THREE.Raycaster();

/**
 * Werkzeug „Bewegen“: Objekte antippen, ziehen, drehen, vergrößern, verdoppeln und löschen.
 * Während einer Geste bewegt sich nur die Darstellung; erst beim Loslassen ändern sich die Daten.
 */
export class ObjectEditor {
  private selectedId: string | null = null;
  private readonly bounds = new THREE.Sphere();
  private edit: LiveEdit | null = null;
  private gesture: Gesture | null = null;
  private restoreHighlight: (() => void) | null = null;

  constructor(private readonly host: ObjectEditorHost) {}

  /** Läuft gerade eine Geste? Dann darf sich die Szene nicht unter dem Finger ändern. */
  public isBusy(): boolean {
    return this.gesture !== null || this.edit !== null;
  }

  /** Verdeckt der Finger gerade das Objekt? */
  public isDragging(): boolean {
    return this.gesture !== null && this.edit !== null;
  }

  public getSelection(): SelectionInfo | null {
    const target = this.getTarget();
    if (!target) return null;
    const { label, icon, movement, canTurn } = target.plugin;
    const { scale } = readPose(target.inst.data);
    return {
      label,
      icon,
      canTurn,
      isFixed: movement === 'fixed',
      canGrow: scale < MAX_OBJECT_SCALE,
      canShrink: scale > MIN_OBJECT_SCALE
    };
  }

  public getMark(): SelectionMark | null {
    const target = this.getTarget();
    if (!target) return null;
    const { width, height } = this.host.getSize();
    const camera = this.host.getCamera();
    const center = this.bounds.center.clone();
    let radius = this.bounds.radius;
    if (this.edit) {
      center.applyMatrix4(getPoseMatrix(this.edit.from, this.edit.to));
      radius *= this.edit.to.scale / this.edit.from.scale;
    }
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const mid = projectWorldToScreen(center, camera, width, height);
    const edge = projectWorldToScreen(center.addScaledVector(right, radius), camera, width, height);
    return {
      x: mid.x,
      y: mid.y,
      radius: Math.max(MIN_MARK_RADIUS_PX, Math.hypot(edge.x - mid.x, edge.y - mid.y)),
      showPerches: target.plugin.movement === 'branch'
    };
  }

  public select(id: string | null): void {
    this.cancel();
    this.restoreHighlight?.();
    this.restoreHighlight = null;
    this.selectedId = id;
    this.refresh();
  }

  /** Nach jeder Änderung an der Szene: Das ausgewählte Objekt kann neu aufgebaut oder weg sein. */
  public refresh(): void {
    this.restoreHighlight?.();
    this.restoreHighlight = null;
    const target = this.getTarget();
    if (!target) this.selectedId = null;
    this.host.objects.pausedId = target?.plugin.roams ? target.inst.id : null;
    if (target) {
      const { object3D } = target.inst;
      object3D.updateWorldMatrix(true, true);
      const size = new THREE.Vector3();
      const box = new THREE.Box3().setFromObject(object3D);
      box.getCenter(this.bounds.center);
      box.getSize(size);
      this.bounds.radius = Math.max(size.x, size.y, size.z) * 0.55;
      this.restoreHighlight = highlight(object3D);
    }
    this.host.onSelectionChange();
  }

  // --- Maus & Finger ---

  public pointerDown(pointerId: number, pt: ScreenPoint): void {
    if (this.gesture) {
      this.gesture.pointers.set(pointerId, pt);
      if (this.gesture.pointers.size === 2) this.startPinch();
      return;
    }
    // Ein gehaltener Knopf der Leiste hat Vorrang
    if (this.edit) return;
    const picked = this.pick(pt);
    if (picked && picked.id !== this.selectedId) this.select(picked.id);
    this.gesture = {
      pointers: new Map([[pointerId, pt]]),
      start: pt,
      onObject: picked !== null,
      isDragging: false,
      pinch: null
    };
  }

  public pointerMove(pointerId: number, pt: ScreenPoint): void {
    const { gesture } = this;
    if (!gesture?.pointers.has(pointerId)) return;
    gesture.pointers.set(pointerId, pt);

    if (gesture.pinch) {
      if (gesture.pointers.size === 2) this.updatePinch(gesture.pinch);
      return;
    }
    if (!gesture.onObject) return;
    const delta = { x: pt.x - gesture.start.x, y: pt.y - gesture.start.y };
    if (!gesture.isDragging) {
      if (Math.hypot(delta.x, delta.y) < DRAG_THRESHOLD_PX) return;
      gesture.isDragging = true;
      if (!this.beginEdit()) gesture.onObject = false;
    }
    this.dragBy(delta);
  }

  public pointerUp(pointerId: number): void {
    const { gesture } = this;
    if (!gesture?.pointers.delete(pointerId) || gesture.pointers.size > 0) return;
    this.gesture = null;
    if (this.edit) {
      this.finishEdit();
    } else if (!gesture.onObject && !gesture.pinch && !gesture.isDragging) {
      this.select(null);
    }
  }

  /** Bricht eine laufende Geste ab und stellt das Objekt zurück. */
  public cancel(): void {
    this.gesture = null;
    if (!this.edit) return;
    this.edit.to = this.edit.from;
    this.showEdit();
    this.edit = null;
  }

  // --- Leiste am Objekt ---

  /** Dreht bzw. vergrößert Stück für Stück, solange ein Knopf gehalten wird; `finishEdit` übernimmt. */
  public nudge(turn: number, scaleFactor: number): void {
    if (this.gesture || (!this.edit && !this.beginEdit())) return;
    const { to } = this.edit!;
    this.edit!.to = { ...to, rotY: to.rotY + turn, scale: clampScale(to.scale * scaleFactor) };
    this.showEdit();
  }

  public finishEdit(): void {
    const { edit } = this;
    const target = this.getTarget();
    if (!edit || !target) {
      this.edit = null;
      return;
    }
    const change = describeChange(target.plugin, edit.from, edit.to);
    if (!change) {
      this.cancel();
      return;
    }
    this.edit = null;
    const { inst, plugin } = target;
    const { objects } = this.host;
    const matrix = getPoseMatrix(edit.from, edit.to);
    objects.replaceData(
      inst.id,
      applyPose(inst.data, edit.from, edit.to, plugin.canTurn, this.createSnap(inst, plugin, edit.to))
    );
    for (const { id, isMoving } of edit.attached) {
      const plant = objects.getById(id);
      if (plant) objects.replaceData(id, moveAttachedGroups(plant.data, isMoving, matrix));
    }
    this.host.onCommit(change.done, change.undone);
  }

  public duplicate(): void {
    const target = this.getTarget();
    if (!target || this.isBusy()) return;
    const { inst, plugin } = target;
    const from = this.getLivePose(inst, plugin);
    const to = this.findPlaceForCopy(inst, plugin, from);
    if (!to) {
      this.host.onMessage('Hier ist kein Platz mehr frei');
      return;
    }
    const data = applyPose(inst.data, from, to, plugin.canTurn, this.createSnap(inst, plugin, to));
    // Tiere bekommen ihren eigenen Rhythmus, sonst blinzeln und zucken beide im Gleichtakt
    const isAnimal = plugin.category === 'animals' || plugin.category === 'water';
    const seed = isAnimal ? Math.floor(Math.random() * 1_000_000) : inst.seed;
    const copy = this.host.objects.spawnFromData(inst.pluginId, seed, data);
    if (!copy) return;
    this.select(copy.id);
    this.host.onCommit(`${plugin.label} verdoppelt`, `${plugin.label}: Kopie entfernt`);
  }

  /** Entfernt das ausgewählte Objekt und liefert seinen Namen. */
  public removeSelected(): string | null {
    const target = this.getTarget();
    if (!target || this.isBusy()) return null;
    this.select(null);
    this.host.objects.removeById(target.inst.id);
    return target.plugin.label;
  }

  // --- Intern ---

  private getTarget(): { inst: PlacedObjectInstance; plugin: SceneObjectPlugin } | null {
    const inst = this.selectedId === null ? null : this.host.objects.getById(this.selectedId);
    const plugin = inst && this.host.objects.registry.get(inst.pluginId);
    return inst && plugin ? { inst, plugin } : null;
  }

  private castRay(pt: ScreenPoint): THREE.Raycaster {
    const { width, height } = this.host.getSize();
    raycaster.setFromCamera(screenToNdc(pt, width, height), this.host.getCamera());
    raycaster.near = 0;
    raycaster.far = Infinity;
    return raycaster;
  }

  private pick(pt: ScreenPoint): PlacedObjectInstance | null {
    const { objects } = this.host;
    const byObject = new Map(objects.getAll().map((inst) => [inst.object3D, inst]));
    const hits = new Set<PlacedObjectInstance>();
    for (const hit of this.castRay(pt).intersectObjects([...byObject.keys()], true)) {
      let node: THREE.Object3D | null = hit.object;
      while (node && !byObject.has(node)) node = node.parent;
      if (node) hits.add(byObject.get(node)!);
    }

    // Das ausgewählte Objekt lässt sich auch greifen, wenn es halb verdeckt ist oder der Finger danebenliegt
    const selected = this.getTarget()?.inst ?? null;
    if (selected && hits.has(selected)) return selected;
    const [first] = hits;
    if (first) return first;
    const mark = this.getMark();
    if (selected && mark && Math.hypot(pt.x - mark.x, pt.y - mark.y) <= mark.radius) return selected;

    const { width, height } = this.host.getSize();
    const camera = this.host.getCamera();
    let best: PlacedObjectInstance | null = null;
    let bestDist = TOUCH_RADIUS_PX;
    for (const inst of objects.getAll()) {
      for (const point of getTouchPoints(inst)) {
        const p = projectWorldToScreen(point, camera, width, height);
        const dist = Math.hypot(p.x - pt.x, p.y - pt.y);
        if (p.z < 1 && dist < bestDist) {
          bestDist = dist;
          best = inst;
        }
      }
    }
    return best;
  }

  /** Tiere sind oft längst woanders als beim Setzen: Es zählt, wo sie gerade sind. */
  private getLivePose(inst: PlacedObjectInstance, plugin: SceneObjectPlugin): ObjectPose {
    const pose = readPose(inst.data);
    if (!plugin.roams) return pose;
    pose.center.copy(inst.object3D.position);
    if (plugin.canTurn) pose.rotY = inst.object3D.rotation.y;
    return pose;
  }

  private beginEdit(): boolean {
    const target = this.getTarget();
    if (!target) return false;
    const { inst, plugin } = target;
    if (plugin.movement === 'fixed') {
      this.host.onMessage(`${plugin.icon} ${plugin.label} ist fest angewachsen und lässt sich nur löschen`);
      return false;
    }
    const from = this.getLivePose(inst, plugin);
    this.edit = { from, to: from, parts: [], attached: [] };
    this.addPart(inst.object3D);
    if (plugin.category === 'stones') this.attachPlantsOn(inst);
    return true;
  }

  private addPart(object: THREE.Object3D): void {
    object.updateMatrix();
    this.edit!.parts.push({ object, base: object.matrix.clone() });
  }

  /** Moos und Efeu sollen auf ihrem Stein bleiben, statt ohne ihn in der Luft zu hängen. */
  private attachPlantsOn(stone: PlacedObjectInstance): void {
    for (const { plant, isOnStone } of findPlantsOnStone(stone.object3D, this.host.objects.getAll())) {
      this.edit!.attached.push({ id: plant.id, isMoving: isOnStone });
      // Teilweise mitwandernde Pflanzen rücken erst beim Loslassen nach
      if (!isOnStone.includes(false)) this.addPart(plant.object3D);
    }
  }

  private showEdit(): void {
    const { from, to, parts } = this.edit!;
    const matrix = getPoseMatrix(from, to);
    for (const { object, base } of parts) {
      new THREE.Matrix4()
        .multiplyMatrices(matrix, base)
        .decompose(object.position, object.quaternion, object.scale);
    }
  }

  private startPinch(): void {
    const gesture = this.gesture!;
    if (!this.getTarget() || (!this.edit && !this.beginEdit())) return;
    const { angle, distance } = measurePointers(gesture.pointers);
    gesture.pinch = { angle, distance, pose: this.edit!.to };
  }

  private updatePinch(pinch: NonNullable<Gesture['pinch']>): void {
    const { angle, distance } = measurePointers(this.gesture!.pointers);
    const canTurn = this.getTarget()?.plugin.canTurn ?? false;
    this.edit!.to = {
      ...pinch.pose,
      // Im Uhrzeigersinn auf dem Bildschirm = im Uhrzeigersinn von oben gesehen
      rotY: canTurn ? pinch.pose.rotY - (angle - pinch.angle) : pinch.pose.rotY,
      scale: clampScale((pinch.pose.scale * distance) / Math.max(20, pinch.distance))
    };
    this.showEdit();
  }

  private dragBy(delta: ScreenPoint): void {
    const target = this.getTarget();
    if (!this.edit || !target) return;
    const { from } = this.edit;
    const { width, height } = this.host.getSize();
    const origin = projectWorldToScreen(from.center, this.host.getCamera(), width, height);
    const to = this.findPose(target.inst, target.plugin, from, {
      x: origin.x + delta.x,
      y: origin.y + delta.y
    });
    // Neben dem Baum oder über dem Horizont gibt es keinen Platz: Das Objekt wartet am letzten
    if (!to) return;
    this.edit.to = to;
    this.showEdit();
  }

  /** Sucht die Lage, in der das Objekt an dieser Bildschirmstelle stehen kann. */
  private findPose(
    inst: PlacedObjectInstance,
    plugin: SceneObjectPlugin,
    from: ObjectPose,
    pt: ScreenPoint
  ): TargetPose | null {
    const tree = this.host.getTree();
    const camera = this.host.getCamera();
    const { width, height } = this.host.getSize();

    if (plugin.movement === 'branch') {
      const perch =
        tree && mapTapToPerchPoint(pt, tree.skeleton, camera, width, height, true, inst.id);
      return perch ? { ...from, center: perch.position.clone() } : null;
    }

    if (plugin.movement === 'bark') {
      const hits = tree ? mapTapToBarkHits(pt, tree.barkMesh, camera, width, height) : [];
      const hit = plugin.fitToTrunk ? this.fitToTrunk(plugin, hits, from.scale) : hits[0];
      if (!hit) return null;
      const { position: center, normal } = hit;
      const old = meanNormal(inst.data);
      return {
        ...from,
        center,
        rotY: from.rotY + Math.atan2(normal.x, normal.z) - Math.atan2(old.x, old.z)
      };
    }

    if (plugin.movement === 'air') {
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
        camera.getWorldDirection(new THREE.Vector3()),
        from.center
      );
      const center = this.castRay(pt).ray.intersectPlane(plane, new THREE.Vector3());
      if (!center) return null;
      const lowest = getSurfaceHeight(this.host.ground, center.x, center.z) + 0.6;
      center.y = THREE.MathUtils.clamp(center.y, lowest, 14);
      return { ...from, center };
    }

    // Pilze wachsen auch an Wurzeln, Stamm und Ästen
    const surfaces = plugin.category === 'mushrooms' && tree ? [tree.barkMesh] : [];
    const hit = this.castRay(pt).intersectObjects([this.host.groundMesh, ...surfaces], true)[0];
    if (!hit) return null;
    if (hit.object !== this.host.groundMesh && hit.face) {
      const surface = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
      return { ...from, center: hit.point.clone(), surface };
    }
    const center = this.placeOnGround(inst, plugin, hit.point, from.center);
    return { ...from, center, surface: UP.clone() };
  }

  private placeOnGround(
    { data }: PlacedObjectInstance,
    plugin: SceneObjectPlugin,
    point: THREE.Vector3,
    old: THREE.Vector3
  ): THREE.Vector3 {
    const { ground } = this.host;
    const center = new THREE.Vector3(point.x, 0, point.z).clampLength(0, MAX_GROUND_DISTANCE);
    // Landtiere rutschen am Ufer entlang, Wassertiere bleiben auf der anderen Seite davon
    Object.assign(center, findPlaceFor(ground, plugin, data, center) ?? { x: old.x, z: old.z });
    this.keepOutOfTrunk(center);
    // Steine stecken etwas im Boden, Pilze stehen knapp darüber: Dieser Versatz bleibt erhalten
    const lift = THREE.MathUtils.clamp(old.y - getPlaceHeight(ground, plugin, data, old.x, old.z), -0.1, 0.1);
    center.y = getPlaceHeight(ground, plugin, data, center.x, center.z) + lift;
    return center;
  }

  private keepOutOfTrunk(point: THREE.Vector3): void {
    const footHeight = this.host.ground.getHeightAt(point.x, point.z) + 0.4;
    const margin = Math.min(0.35, this.bounds.radius * 0.5);
    for (const seg of this.host.getTree()?.skeleton.segments ?? []) {
      if (!seg.isTrunk || seg.end.y <= seg.start.y || seg.start.y > footHeight) continue;
      const t = THREE.MathUtils.clamp((footHeight - seg.start.y) / (seg.end.y - seg.start.y), 0, 1);
      const axis = seg.start.clone().lerp(seg.end, t);
      const minDist = THREE.MathUtils.lerp(seg.radiusStart, seg.radiusEnd, t) + margin;
      const away = new THREE.Vector3(point.x - axis.x, 0, point.z - axis.z);
      if (away.length() >= minDist) continue;
      if (away.lengthSq() < 1e-6) away.set(0, 0, 1);
      away.setLength(minDist);
      point.x = axis.x + away.x;
      point.z = axis.z + away.z;
    }
  }

  /** Rückt Tür oder Fenster an die passende Stelle; null = dort ist kein Platz dafür */
  private fitToTrunk(plugin: SceneObjectPlugin, hits: SurfaceHit[], scale: number): SurfaceHit | null {
    const skeleton = this.host.getTree()?.skeleton;
    const spot =
      skeleton &&
      plugin.fitToTrunk?.(hits.map(toSurfaceSpot), scale, skeleton, (x, z) =>
        this.host.ground.getHeightAt(x, z)
      );
    if (!spot) return null;
    return {
      position: new THREE.Vector3(spot.x, spot.y, spot.z),
      normal: new THREE.Vector3(spot.nx, spot.ny, spot.nz)
    };
  }

  /** Gruppen (Blumen, Pilze) setzen jedes Pflänzchen einzeln auf den unebenen Boden bzw. die Rinde. */
  private createSnap(
    inst: PlacedObjectInstance,
    plugin: SceneObjectPlugin,
    to: TargetPose
  ): SurfaceSnap | undefined {
    if (!Array.isArray(inst.data.spots)) return undefined;
    if (plugin.fitToTrunk) {
      return (point, normal) => {
        const fitted = this.fitToTrunk(plugin, [{ position: point, normal }], to.scale);
        return { point: fitted?.position ?? point, normal: fitted?.normal ?? normal };
      };
    }
    if (plugin.category !== 'mushrooms') {
      return (point, normal) => {
        this.keepOutOfTrunk(point);
        Object.assign(point, scatterSpot(this.host.ground, plugin, point));
        point.y = getSpotHeight(this.host.ground, plugin, point);
        return { point, normal };
      };
    }

    const bark = this.host.getTree()?.barkMesh;
    const surfaces = [
      ...(bark ? [bark] : []),
      ...(plugin.movement === 'bark' ? [] : [this.host.groundMesh])
    ];
    // Vom Boden an den Stamm (und umgekehrt) kippt die Gruppe mit der Fläche, auf der sie wächst
    const tilt = new THREE.Quaternion();
    if (to.surface) {
      const turn = to.rotY - readPose(inst.data).rotY;
      tilt.setFromUnitVectors(meanNormal(inst.data).applyAxisAngle(UP, turn), to.surface);
    }
    return (point, normal) => {
      point.sub(to.center).applyQuaternion(tilt).add(to.center);
      normal.applyQuaternion(tilt);
      raycaster.set(point.clone().addScaledVector(normal, 0.6), normal.clone().negate());
      raycaster.near = 0;
      raycaster.far = 1.8;
      const hit = raycaster.intersectObjects(surfaces, true)[0];
      if (!hit?.face) return { point, normal };
      const spot = {
        point: hit.point.clone(),
        normal: hit.face.normal.clone().transformDirection(hit.object.matrixWorld)
      };
      const { ground } = this.host;
      if (hit.object === this.host.groundMesh && ground.isWater(spot.point.x, spot.point.z)) {
        Object.assign(spot.point, scatterAshore(ground, spot.point));
        spot.point.y = ground.getHeightAt(spot.point.x, spot.point.z);
        ground.getNormalAt(spot.point.x, spot.point.z, spot.normal);
      }
      return spot;
    };
  }

  private findPlaceForCopy(
    inst: PlacedObjectInstance,
    plugin: SceneObjectPlugin,
    from: ObjectPose
  ): TargetPose | null {
    const right = new THREE.Vector3().setFromMatrixColumn(this.host.getCamera().matrixWorld, 0);
    if (plugin.movement === 'branch') {
      const free = (this.host.getTree()?.skeleton.perchPoints ?? []).filter((p) => p.occupiedBy === null);
      const distance = (p: { position: THREE.Vector3 }) => p.position.distanceToSquared(from.center);
      free.sort((a, b) => distance(a) - distance(b));
      return free[0] ? { ...from, center: free[0].position.clone() } : null;
    }
    const height = from.center.y - this.host.ground.getHeightAt(from.center.x, from.center.z);
    const isOnTree = plugin.category === 'mushrooms' && height > ON_TREE_HEIGHT;
    if (plugin.movement === 'bark' || isOnTree) {
      const size = this.host.getSize();
      const origin = projectWorldToScreen(from.center, this.host.getCamera(), size.width, size.height);
      // Zwei Fenster sollen sich nicht überlappen, Pilze dürfen dicht beieinander wachsen
      const gap = Math.max(40, (this.getMark()?.radius ?? 0) * (plugin.fitToTrunk ? 1.9 : 1));
      for (const [dx, dy] of [[0, -1], [0, 1], [1, 0], [-1, 0]]) {
        const pose = this.findPose(inst, plugin, from, { x: origin.x + dx * gap, y: origin.y + dy * gap });
        if (pose && pose.center.distanceTo(from.center) < 3) return pose;
      }
      return null;
    }
    const gap = Math.max(0.5, this.bounds.radius * 1.7);
    if (plugin.movement === 'air') {
      return { ...from, center: from.center.clone().addScaledVector(right, Math.min(gap, 2)) };
    }
    for (const side of [1, -1]) {
      const beside = from.center.clone().addScaledVector(right, gap * side);
      const center = this.placeOnGround(inst, plugin, beside, from.center);
      if (center.distanceTo(from.center) > gap * 0.6) return { ...from, center };
    }
    return null;
  }
}

function measurePointers(pointers: Map<number, ScreenPoint>): { angle: number; distance: number } {
  const [a, b] = [...pointers.values()];
  return { angle: Math.atan2(b.y - a.y, b.x - a.x), distance: Math.hypot(b.x - a.x, b.y - a.y) };
}

function meanNormal(data: Record<string, unknown>): THREE.Vector3 {
  const sum = new THREE.Vector3();
  for (const s of data.spots as SurfaceSpot[]) sum.add(new THREE.Vector3(s.nx, s.ny, s.nz));
  return sum.lengthSq() < 1e-6 ? UP.clone() : sum.normalize();
}

/** Stellen, an denen man ein Objekt auch knapp daneben noch erwischt */
function getTouchPoints(inst: PlacedObjectInstance): THREE.Vector3[] {
  if (inst.getTouchPoints) return inst.getTouchPoints();
  if (inst.pluginId === 'firefly') {
    return inst.object3D.children.map((bug) => bug.getWorldPosition(new THREE.Vector3()));
  }
  if (Array.isArray(inst.data.spots)) {
    return (inst.data.spots as SurfaceSpot[]).map((s) => new THREE.Vector3(s.x, s.y, s.z));
  }
  return [inst.anchorPosition];
}

function describeChange(
  { label, canTurn }: SceneObjectPlugin,
  from: ObjectPose,
  to: ObjectPose
): { done: string; undone: string } | null {
  const isMoved = from.center.distanceTo(to.center) > 1e-3;
  const isTurned = canTurn && Math.abs(to.rotY - from.rotY) > 1e-3;
  const isScaled = to.scale !== from.scale;
  if (Number(isMoved) + Number(isTurned) + Number(isScaled) > 1) {
    return { done: `${label} verändert`, undone: `${label} wieder wie vorher` };
  }
  if (isMoved) return { done: `${label} verschoben`, undone: `${label} wieder am alten Platz` };
  if (isTurned) return { done: `${label} gedreht`, undone: `${label} zurückgedreht` };
  if (!isScaled) return null;
  const verb = to.scale > from.scale ? 'vergrößert' : 'verkleinert';
  return { done: `${label} ${verb}`, undone: `${label} wieder in alter Größe` };
}

/** Lässt ein Objekt golden aufleuchten; die zurückgegebene Funktion stellt das Aussehen wieder her. */
function highlight(object: THREE.Object3D): () => void {
  const originals = new Map<THREE.MeshStandardMaterial, { color: THREE.Color; intensity: number }>();
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    for (const material of [node.material].flat()) {
      if (!(material instanceof THREE.MeshStandardMaterial) || originals.has(material)) continue;
      originals.set(material, { color: material.emissive.clone(), intensity: material.emissiveIntensity });
      material.emissive.copy(HIGHLIGHT_COLOR);
      material.emissiveIntensity = 0.32;
    }
  });
  return () => {
    for (const [material, { color, intensity }] of originals) {
      material.emissive.copy(color);
      material.emissiveIntensity = intensity;
    }
  };
}
