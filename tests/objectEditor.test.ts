import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import { WindSystem } from '../src/core/WindSystem';
import { ObjectEditor } from '../src/editor/ObjectEditor';
import { projectWorldToScreen, type ScreenPoint } from '../src/editor/ProjectionMapper';
import { readPose } from '../src/objects/objectPose';
import { SceneObjectManager } from '../src/objects/ObjectRegistry';
import { createDefaultObjectRegistry } from '../src/objects/plugins';
import type { PlacedObjectInstance, PlacementPayload, SceneObjectPlugin } from '../src/objects/types';
import { createPresetSketch } from '../src/tree/species';
import { generateTreeFromSketch } from '../src/tree/TreeGenerator';

const SIZE = { width: 800, height: 800 };
const registry = createDefaultObjectRegistry();
const tree = generateTreeFromSketch('oak', createPresetSketch('oak'), 1337);
tree.group.updateMatrixWorld(true);
const trunk = tree.skeleton.segments.find((s) => s.isTrunk && s.start.y > 0.8)!;
const branchEnds = tree.skeleton.segments.filter((s) => !s.isTrunk && s.depth >= 5).map((s) => s.end);

const groundHeight = (x: number, z: number): number => Math.sin(x * 0.4) * 0.1 + Math.cos(z * 0.4) * 0.1;
const groundGeometry = new THREE.PlaneGeometry(80, 80, 160, 160).rotateX(-Math.PI / 2);
const groundPos = groundGeometry.attributes.position;
for (let i = 0; i < groundPos.count; i++) {
  groundPos.setY(i, groundHeight(groundPos.getX(i), groundPos.getZ(i)));
}
const groundMesh = new THREE.Mesh(groundGeometry, new THREE.MeshBasicMaterial());

const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 200);
camera.position.set(0, 4.35, 29);
camera.lookAt(0, 4.35, 0);
camera.updateMatrixWorld(true);

function barkHit(y = trunk.start.y): { position: THREE.Vector3; normal: THREE.Vector3 } {
  const ray = new THREE.Raycaster(new THREE.Vector3(trunk.start.x, y, 9), new THREE.Vector3(0, 0, -1));
  const hit = ray.intersectObject(tree.barkMesh, true)[0];
  return { position: hit.point, normal: hit.face!.normal.clone() };
}

function createEditor() {
  for (const p of tree.skeleton.perchPoints) p.occupiedBy = null;
  const manager = new SceneObjectManager(new THREE.Scene(), registry, {
    getSkeleton: () => tree.skeleton,
    wind: new WindSystem(),
    isNight: () => false,
    getGroundHeight: groundHeight
  });
  const commits: string[] = [];
  const messages: string[] = [];
  const editor: ObjectEditor = new ObjectEditor({
    objects: manager,
    getCamera: () => camera,
    getSize: () => SIZE,
    getTree: () => tree,
    groundMesh,
    ground: {
      getHeightAt: groundHeight,
      getNormalAt: () => new THREE.Vector3(0, 1, 0),
      isWater: () => false,
      findShore: (x, z) => ({ x, z }),
      findWater: () => null
    },
    onCommit: (done, undone) => {
      commits.push(`${done} / ${undone}`);
      editor.refresh();
    },
    onSelectionChange: () => {},
    onMessage: (text) => messages.push(text)
  });
  const place = (pluginId: string, x = 3, z = 3): PlacedObjectInstance => {
    const onTree = pluginId === 'ivy' || registry.get(pluginId)?.movement === 'bark';
    const ground = (dx: number) => ({
      position: new THREE.Vector3(x + dx, groundHeight(x + dx, z), z),
      normal: new THREE.Vector3(0, 1, 0)
    });
    const payload: PlacementPayload = {
      // Hoch genug, dass auch eine doppelt so große Tür noch über dem Boden schwebt
      surfaceHits: onTree ? [barkHit(pluginId === 'gnome-door' ? 2 : undefined)] : [ground(0), ground(0.8)],
      branchAnchors: branchEnds.slice(0, 3).map((position) => ({ position, segmentId: 0, dropLength: 1 })),
      branchArches: [],
      perchPoint: tree.skeleton.perchPoints.find((p) => p.occupiedBy === null),
      stoneShape: {
        position: new THREE.Vector3(x, groundHeight(x, z) - 0.04, z),
        radiusX: 0.6,
        radiusY: 0.5,
        radiusZ: 0.5,
        rotY: 0.3
      },
      volumeZone: { center: new THREE.Vector3(x, 4, z), radiusX: 1, radiusY: 1, radiusZ: 1 }
    };
    const inst = manager.spawnFromPlacement(pluginId, payload, 42);
    expect(inst, pluginId).not.toBeNull();
    return inst!;
  };
  const toScreen = (p: THREE.Vector3): ScreenPoint => projectWorldToScreen(p, camera, SIZE.width, SIZE.height);
  return { manager, editor, commits, messages, place, toScreen };
}

const boxOf = (object: THREE.Object3D): THREE.Box3 => {
  object.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(object);
};
const sizeOf = (object: THREE.Object3D): THREE.Vector3 => boxOf(object).getSize(new THREE.Vector3());
const plugins = registry.getAll();
const movable = plugins.filter((p) => p.movement !== 'fixed');
// Was nur im Wasser lebt, prüft waterLife.test.ts auf einem richtigen See
const isAshore = (p: SceneObjectPlugin): boolean => p.waterHabit !== 'lives';
const onGround = plugins.filter((p) => p.movement === 'ground' && isAshore(p));

describe('Objekte bearbeiten', () => {
  let t: ReturnType<typeof createEditor>;
  beforeEach(() => {
    t = createEditor();
  });

  it('nur Efeu, Lianen und Moos sind fest angewachsen', () => {
    const fixed = plugins.filter((p) => p.movement === 'fixed').map((p) => p.id);
    expect(fixed.sort()).toEqual(['ivy', 'liana', 'moss']);
  });

  it.each(movable.map((p) => p.id))('%s: Vorschau und Ergebnis sind gleich groß, Grenzen 0,5 bis 2', (id) => {
    const { place, editor, manager, commits } = t;
    const inst = place(id);
    const before = sizeOf(inst.object3D);
    const start = readPose(inst.data).scale;
    editor.select(inst.id);
    editor.nudge(0, 1.5);
    const preview = sizeOf(inst.object3D);
    expect(preview.y / before.y).toBeCloseTo(1.5, 1);
    editor.finishEdit();

    const rebuilt = manager.getById(inst.id)!;
    expect(rebuilt).not.toBe(inst);
    expect(readPose(rebuilt.data).scale).toBeCloseTo(start * 1.5, 2);
    if (id !== 'firefly') {
      const after = sizeOf(rebuilt.object3D);
      for (const axis of ['x', 'y', 'z'] as const) {
        expect(Math.abs(after[axis] - preview[axis]), axis).toBeLessThan(0.16);
      }
    }
    expect(commits).toHaveLength(1);
    expect(commits[0]).toContain('vergrößert');

    editor.nudge(0, 100);
    editor.finishEdit();
    expect(readPose(manager.getById(inst.id)!.data).scale).toBe(2);
    expect(editor.getSelection()!.canGrow).toBe(false);
    editor.nudge(0, 0.001);
    editor.finishEdit();
    expect(readPose(manager.getById(inst.id)!.data).scale).toBe(0.5);
    expect(editor.getSelection()!.canShrink).toBe(false);
    // Am Anschlag passiert nichts mehr, also entsteht auch kein leerer Schritt
    editor.nudge(0, 0.5);
    editor.finishEdit();
    expect(commits).toHaveLength(3);
  });

  it.each(onGround.map((p) => p.id))('%s: folgt dem Finger und steht danach auf dem Boden', (id) => {
    const { place, editor, manager, commits, toScreen } = t;
    const inst = place(id);
    const from = readPose(inst.data);
    const target = new THREE.Vector3(-3.5, groundHeight(-3.5, 5), 5);
    const a = toScreen(from.center);
    const b = toScreen(target);
    editor.select(inst.id);
    const { x, y } = editor.getMark()!;
    editor.pointerDown(1, { x, y });
    editor.pointerMove(1, { x: x + (b.x - a.x) / 2, y: y + (b.y - a.y) / 2 });
    editor.pointerMove(1, { x: x + b.x - a.x, y: y + b.y - a.y });
    expect(editor.isDragging()).toBe(true);
    const preview = boxOf(inst.object3D).getCenter(new THREE.Vector3());
    editor.pointerUp(1);

    const moved = manager.getById(inst.id)!;
    const { center } = readPose(moved.data);
    expect(Math.hypot(center.x + 3.5, center.z - 5)).toBeLessThan(0.45);
    const points = (moved.data.spots as THREE.Vector3Like[] | undefined) ?? [center];
    for (const p of points) expect(Math.abs(p.y - groundHeight(p.x, p.z))).toBeLessThan(0.11);
    expect(boxOf(moved.object3D).getCenter(new THREE.Vector3()).distanceTo(preview)).toBeLessThan(0.2);
    expect(commits).toEqual([expect.stringContaining('verschoben')]);
  });

  it.each(plugins.filter((p) => p.canTurn).map((p) => p.id))('%s: lässt sich drehen', (id) => {
    const { place, editor, manager, commits } = t;
    const inst = place(id);
    const start = readPose(inst.data).rotY;
    const center = readPose(inst.data).center.clone();
    editor.select(inst.id);
    editor.nudge(Math.PI / 2, 1);
    editor.finishEdit();
    const pose = readPose(manager.getById(inst.id)!.data);
    expect(pose.rotY - start).toBeCloseTo(Math.PI / 2, 5);
    expect(Math.hypot(pose.center.x - center.x, pose.center.z - center.z)).toBeLessThan(0.05);
    expect(commits).toEqual([expect.stringMatching(/gedreht \/ .*zurückgedreht/)]);
  });

  it('setzt Vögel und Eichhörnchen auf freie Äste und gibt den alten Platz frei', () => {
    const { place, editor, manager, toScreen } = t;
    for (const id of ['owl', 'sparrow', 'squirrel']) {
      const inst = place(id);
      const old = tree.skeleton.perchPoints.find((p) => p.occupiedBy === inst.id)!;
      const taken = new Set(tree.skeleton.perchPoints.filter((p) => p.occupiedBy).map((p) => p.id));
      const goal = tree.skeleton.perchPoints
        .filter((p) => !taken.has(p.id))
        .sort((a, b) => b.position.distanceTo(old.position) - a.position.distanceTo(old.position))[0];
      editor.select(inst.id);
      const a = toScreen(inst.object3D.position);
      const b = toScreen(goal.position);
      const { x, y } = editor.getMark()!;
      editor.pointerDown(1, { x, y });
      editor.pointerMove(1, { x: x + b.x - a.x, y: y + b.y - a.y });
      editor.pointerUp(1);

      const moved = manager.getById(inst.id)!;
      const seat = tree.skeleton.perchPoints.filter((p) => p.occupiedBy === inst.id);
      expect(seat, id).toHaveLength(1);
      expect(seat[0]).not.toBe(old);
      expect(moved.object3D.position.distanceTo(seat[0].position)).toBeLessThan(1e-6);
      expect(old.occupiedBy, id).toBeNull();
    }
  });

  it('lässt ein Tier in derselben Bewegung auf seinen alten Ast zurück', () => {
    const { place, editor, commits } = t;
    const inst = place('owl');
    const home = inst.object3D.position.clone();
    editor.select(inst.id);
    const { x, y } = editor.getMark()!;
    editor.pointerDown(1, { x, y });
    editor.pointerMove(1, { x: x - 90, y: y + 60 });
    expect(inst.object3D.position.distanceTo(home)).toBeGreaterThan(0.1);
    editor.pointerMove(1, { x: x + 1, y });
    editor.pointerUp(1);
    expect(inst.object3D.position.distanceTo(home)).toBeLessThan(1e-6);
    expect(commits).toEqual([]);
  });

  it('hält ausgewählte Vögel fest, bis die Auswahl endet', () => {
    const { place, editor, manager } = t;
    const inst = place('sparrow');
    const { x, y, z } = inst.object3D.position;
    const fly = () => {
      for (let i = 0; i < 400; i++) manager.update(0.05, i * 0.05);
    };
    editor.select(inst.id);
    fly();
    expect(inst.object3D.position.toArray()).toEqual([x, y, z]);
    editor.select(null);
    fly();
    expect(inst.object3D.position.toArray()).not.toEqual([x, y, z]);
  });

  it('lässt Baumpilze an der Rinde entlangwandern', () => {
    const { place, editor, manager } = t;
    const inst = place('tree-mushroom');
    editor.select(inst.id);
    const { x, y } = editor.getMark()!;
    const old = readPose(inst.data).center;
    editor.pointerDown(1, { x, y });
    editor.pointerMove(1, { x: x + 4, y: y + 22 });
    // Weit neben dem Baum gibt es keine Rinde: Der Pilz bleibt am letzten guten Platz
    editor.pointerMove(1, { x: x + 390, y: y + 22 });
    editor.pointerUp(1);
    const [spot] = manager.getById(inst.id)!.data.spots as Array<Record<string, number>>;
    expect(spot.y).toBeLessThan(old.y - 0.2);
    const toAxis = new THREE.Vector3(spot.x, spot.y, spot.z);
    const ray = new THREE.Raycaster(
      toAxis.clone().addScaledVector(new THREE.Vector3(spot.nx, spot.ny, spot.nz), 0.1),
      new THREE.Vector3(-spot.nx, -spot.ny, -spot.nz)
    );
    expect(ray.intersectObject(tree.barkMesh, true)[0].distance).toBeCloseTo(0.1, 2);
    expect(manager.getById(inst.id)!.data.rotY).toBeUndefined();
  });

  it('hält jeden Pilz einer Gruppe beim Vergrößern direkt an der Rinde', () => {
    const { manager, editor } = t;
    const ray = (x: number, y: number) =>
      new THREE.Raycaster(new THREE.Vector3(x, y, 9), new THREE.Vector3(0, 0, -1)).intersectObject(
        tree.barkMesh,
        true
      )[0];
    const { x, y } = trunk.start;
    const hits = [ray(x - 0.28, y), ray(x + 0.28, y + 0.1)].map((hit) => ({
      position: hit.point,
      normal: hit.face!.normal.clone()
    }));
    const inst = manager.spawnFromPlacement('tree-mushroom', { surfaceHits: hits }, 42)!;
    editor.select(inst.id);
    editor.nudge(0, 1.5);
    editor.finishEdit();
    const spots = manager.getById(inst.id)!.data.spots as Array<Record<string, number>>;
    expect(spots).toHaveLength(2);
    for (const s of spots) {
      const normal = new THREE.Vector3(s.nx, s.ny, s.nz);
      const from = new THREE.Vector3(s.x, s.y, s.z).addScaledVector(normal, 0.1);
      const hit = new THREE.Raycaster(from, normal.negate()).intersectObject(tree.barkMesh, true)[0];
      expect(hit.distance).toBeCloseTo(0.1, 3);
    }
  });

  it('lässt Pilze am Stamm beim Vergrößern nicht auf den Boden fallen', () => {
    const { manager, editor } = t;
    const inst = manager.spawnFromPlacement('mushroom', { surfaceHits: [barkHit()] }, 42)!;
    const { y } = readPose(inst.data).center;
    editor.select(inst.id);
    editor.nudge(0, 1.12);
    editor.finishEdit();
    expect(readPose(manager.getById(inst.id)!.data).center.y).toBeCloseTo(y, 2);
  });

  it('hält Bodenobjekte aus dem Stamm heraus und in Sichtweite', () => {
    const { place, editor, manager, toScreen } = t;
    const inst = place('rabbit');
    const dragTo = (goal: ScreenPoint) => {
      const at = toScreen(readPose(manager.getById(inst.id)!.data).center);
      const { x, y } = editor.getMark()!;
      editor.pointerDown(1, { x, y });
      editor.pointerMove(1, { x: x + goal.x - at.x, y: y + goal.y - at.y });
      editor.pointerUp(1);
      return readPose(manager.getById(inst.id)!.data).center;
    };
    editor.select(inst.id);
    const foot = tree.skeleton.segments.find((s) => s.isTrunk)!;
    const atTrunk = dragTo(toScreen(new THREE.Vector3(foot.start.x, groundHeight(0, 0), foot.start.z)));
    expect(Math.hypot(atTrunk.x - foot.start.x, atTrunk.z - foot.start.z)).toBeGreaterThan(foot.radiusEnd);
    const far = dragTo(toScreen(new THREE.Vector3(4, 0, -35)));
    expect(Math.hypot(far.x, far.z)).toBeLessThanOrEqual(20.001);
  });

  it('dreht und vergrößert mit zwei Fingern in einem Schritt', () => {
    const { place, editor, manager, commits } = t;
    const inst = place('stag');
    const { facingY } = inst.data as { facingY: number };
    editor.select(inst.id);
    // Beide Finger dürfen neben dem Tier liegen
    editor.pointerDown(1, { x: 100, y: 100 });
    editor.pointerDown(2, { x: 200, y: 100 });
    editor.pointerMove(2, { x: 100, y: 250 });
    editor.pointerUp(2);
    editor.pointerMove(1, { x: 500, y: 500 });
    editor.pointerUp(1);
    const { data } = manager.getById(inst.id)!;
    expect(data.scale).toBeCloseTo(1.5, 3);
    expect(Number(data.facingY) - facingY).toBeCloseTo(-Math.PI / 2, 5);
    expect(commits).toEqual([expect.stringContaining('verändert')]);
    expect(editor.getSelection()).not.toBeNull();
  });

  it('wählt durch Antippen aus, hebt auf und bewegt dabei nichts', () => {
    const { place, editor, commits, toScreen } = t;
    const stone = place('granite', 3, 3);
    place('tulip', -3, 3);
    const tap = (p: ScreenPoint) => {
      editor.pointerDown(1, p);
      editor.pointerMove(1, { x: p.x + 3, y: p.y + 2 });
      editor.pointerUp(1);
    };
    tap(toScreen(boxOf(stone.object3D).getCenter(new THREE.Vector3())));
    expect(editor.getSelection()!.label).toBe('Granit');
    tap(toScreen(new THREE.Vector3(-3, groundHeight(-3, 3) + 0.2, 3)));
    expect(editor.getSelection()!.label).toBe('Märchen-Tulpe');
    tap({ x: 20, y: 20 });
    expect(editor.getSelection()).toBeNull();
    expect(commits).toEqual([]);
  });

  it('stellt beim Abbrechen alles zurück', () => {
    const { place, editor, manager, commits } = t;
    const inst = place('fawn');
    const before = JSON.stringify(manager.serialize());
    const matrix = inst.object3D.position.toArray();
    editor.select(inst.id);
    const { x, y } = editor.getMark()!;
    editor.pointerDown(1, { x, y });
    editor.pointerMove(1, { x: x - 120, y: y + 30 });
    expect(inst.object3D.position.toArray()).not.toEqual(matrix);
    editor.cancel();
    inst.object3D.position.toArray().forEach((v, i) => expect(v).toBeCloseTo(matrix[i], 6));
    expect(JSON.stringify(manager.serialize())).toBe(before);
    expect([editor.isBusy(), commits.length]).toEqual([false, 0]);
  });

  it('erklärt bei angewachsenen Pflanzen, dass sie nur löschbar sind', () => {
    const { place, editor, manager, messages, commits } = t;
    for (const id of ['ivy', 'liana', 'moss']) {
      const inst = place(id);
      const before = JSON.stringify(inst.data);
      editor.select(inst.id);
      expect(editor.getSelection()!.isFixed).toBe(true);
      const { x, y } = editor.getMark()!;
      editor.pointerDown(1, { x, y });
      editor.pointerMove(1, { x: x + 80, y });
      editor.pointerMove(1, { x: x + 90, y });
      editor.pointerUp(1);
      expect(JSON.stringify(manager.getById(inst.id)!.data)).toBe(before);
      expect(messages.splice(0)).toEqual([expect.stringContaining('fest angewachsen')]);
      expect(editor.removeSelected()).toBe(registry.get(id)!.label);
      expect(manager.getById(inst.id)).toBeNull();
    }
    expect(commits).toEqual([]);
  });

  it('nimmt Moos und Efeu auf einem Stein mit, das Moos daneben bleibt', () => {
    const { place, editor, manager } = t;
    const stone = place('granite', 3, 3);
    stone.object3D.updateMatrixWorld(true);
    const onStone = new THREE.Raycaster(new THREE.Vector3(3, 5, 3), new THREE.Vector3(0, -1, 0));
    const hit = onStone.intersectObject(stone.object3D, true)[0];
    const top = { position: hit.point, normal: hit.face!.normal.clone().transformDirection(hit.object.matrixWorld) };
    const beside = {
      position: new THREE.Vector3(6, groundHeight(6, 3), 3),
      normal: new THREE.Vector3(0, 1, 0)
    };
    const moss = manager.spawnFromPlacement('moss', { surfaceHits: [top, beside] }, 5)!;
    const [a0, b0] = structuredClone(moss.data.spots as THREE.Vector3Like[]);
    const c0 = readPose(stone.data).center.clone();

    editor.select(stone.id);
    const { x, y } = editor.getMark()!;
    editor.pointerDown(1, { x, y });
    editor.pointerMove(1, { x: x - 150, y: y + 10 });
    editor.pointerUp(1);

    const shift = readPose(manager.getById(stone.id)!.data).center.clone().sub(c0);
    expect(shift.length()).toBeGreaterThan(1);
    const [a1, b1] = manager.getById(moss.id)!.data.spots as THREE.Vector3Like[];
    expect(a1.x - a0.x).toBeCloseTo(shift.x, 4);
    expect(a1.y - a0.y).toBeCloseTo(shift.y, 4);
    expect(a1.z - a0.z).toBeCloseTo(shift.z, 4);
    expect(b1).toEqual(b0);
  });

  it.each(movable.filter(isAshore).map((p) => p.id))('%s: Verdoppeln stellt eine Kopie daneben', (id) => {
    const { place, editor, manager, commits } = t;
    const inst = place(id);
    editor.select(inst.id);
    editor.nudge(0, 1.3);
    editor.finishEdit();
    const original = JSON.stringify(manager.getById(inst.id)!.data);
    commits.length = 0;
    editor.duplicate();

    expect(manager.getCount()).toBe(2);
    const copy = manager.getAll()[1];
    expect(copy.id).not.toBe(inst.id);
    expect(JSON.stringify(manager.getById(inst.id)!.data)).toBe(original);
    expect(readPose(copy.data).scale).toBe(readPose(manager.getById(inst.id)!.data).scale);
    const gap = readPose(copy.data).center.distanceTo(readPose(manager.getById(inst.id)!.data).center);
    expect(gap).toBeGreaterThan(0.2);
    expect(gap).toBeLessThan(5);
    expect(commits).toEqual([expect.stringContaining('verdoppelt')]);
    // Die Kopie ist ausgewählt und lässt sich direkt weiterziehen
    editor.removeSelected();
    expect(manager.getAll().map((i) => i.id)).toEqual([inst.id]);
  });

  it('stellt jede Änderung über gespeicherte Daten exakt wieder her', () => {
    const { place, editor, manager } = t;
    const ids = movable.map((p, i) => place(p.id, -6 + (i % 8) * 1.6, 2 + Math.floor(i / 8) * 1.5).id);
    const before = manager.serialize();
    for (const id of ids) {
      editor.select(id);
      editor.nudge(registry.get(manager.getById(id)!.pluginId)!.canTurn ? 0.4 : 0, 1.2);
      editor.finishEdit();
    }
    const after = JSON.stringify(manager.serialize());
    editor.select(null);
    manager.restore(before);
    expect(JSON.stringify(manager.serialize())).toBe(JSON.stringify(before));
    manager.restore(JSON.parse(after));
    expect(JSON.stringify(manager.serialize())).toBe(after);
    // Gespeichert und neu geladen ist es dieselbe Szene
    manager.loadSerialized(JSON.parse(after));
    const reloaded = manager.serialize();
    (JSON.parse(after) as typeof reloaded).forEach((item, i) => {
      expect(reloaded[i].data.scale, item.id).toBe(item.data.scale);
      expect(reloaded[i].data.rotY, item.id).toBe(item.data.rotY);
    });
  });

  it('lässt alte Speicherstände ohne Größenangabe unverändert aussehen', () => {
    const { place, manager } = t;
    for (const plugin of movable.filter((p) => p.id !== 'owl')) {
      const inst = place(plugin.id);
      expect(JSON.parse(JSON.stringify(inst.data)).scale, plugin.id).toBeUndefined();
      const old = boxOf(inst.object3D);
      const same = boxOf(manager.replaceData(inst.id, { ...inst.data, scale: 1 })!.object3D);
      expect(same.min.distanceTo(old.min) + same.max.distanceTo(old.max), plugin.id).toBeLessThan(1e-6);
      manager.clear();
    }
  });

  it('begrenzt unsinnige Größen aus fremden Dateien', () => {
    const { manager } = t;
    const load = (scale: unknown) => {
      manager.loadSerialized([{ id: 'a', pluginId: 'granite', seed: 1, data: { x: 1, y: 0, z: 1, scale } }]);
      return manager.getAll()[0].object3D.scale.x;
    };
    expect([load(99), load(-3), load('abc'), load(undefined), load(1.25)]).toEqual([2, 0.5, 1, 1, 1.25]);
  });
});
