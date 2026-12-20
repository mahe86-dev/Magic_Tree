import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ObjectEditor } from '../src/editor/ObjectEditor';
import { projectWorldToScreen } from '../src/editor/ProjectionMapper';
import { WATER_LEVEL } from '../src/environment/WaterMap';
import { GroundFollower, settleInPlace } from '../src/objects/groundFollow';
import { readPose } from '../src/objects/objectPose';
import { getFloatingObstacles } from '../src/objects/swimming';
import type { PlacedObjectInstance } from '../src/objects/types';
import { createEditor, createScene, paint, registry, tree } from './groundScene';

const LAKE = { x: 9, z: 8 };
const inWater = registry.getAll().filter((p) => p.waterHabit === 'lives');

const spotsOf = (inst: PlacedObjectInstance) =>
  (inst.data.spots ?? [inst.data]) as Array<{ x: number; y: number; z: number }>;

/** Lichtung mit einem großen See */
function createLake() {
  const scene = createScene();
  paint(scene.ground, 'lake', 3.8, [[LAKE.x - 1, LAKE.z], [LAKE.x + 1, LAKE.z]]);
  const { ground, objects } = scene;
  const hit = (x: number, z: number) => ({
    position: new THREE.Vector3(x, ground.getSurfaceHeightAt(x, z), z),
    normal: new THREE.Vector3(0, 1, 0)
  });
  /** Malt einen Strich auf den See oder die Wiese */
  const draw = (id: string, points: Array<[x: number, z: number]>, seed = 7) =>
    objects.spawnFromPlacement(id, { surfaceHits: points.map(([x, z]) => hit(x, z)) }, seed)!;
  const updateObstacles = () => {
    ground.updateStoneFootprints(
      objects
        .getInstancesByCategory('stones')
        .map(({ data }) => ({ ...(data as { x: number; z: number; radiusX: number; radiusZ: number }), rotY: 0 }))
    );
    ground.setFloatingObstacles(getFloatingObstacles(objects.getAll()));
  };
  const run = (seconds: number, check?: () => void) => {
    const dt = 1 / 20;
    for (let i = 0; i < seconds / dt; i++) {
      objects.update(dt, i * dt);
      if (check && i % 5 === 0) check();
    }
  };
  return { ...scene, draw, run, updateObstacles };
}

const worldOf = (object: THREE.Object3D) => object.getWorldPosition(new THREE.Vector3());

describe('Platz im Wasser', () => {
  it('findet die nächste Stelle mit genug Abstand zum Ufer, ohne Wasser keine', () => {
    const dry = createScene().ground;
    expect(dry.findWater(9, 8)).toBeNull();
    expect(dry.getShoreDistance(9, 8)).toBe(0);

    const { ground } = createLake();
    expect(ground.findWater(LAKE.x, LAKE.z, 0.5)).toEqual(LAKE);
    const spot = ground.findWater(LAKE.x, LAKE.z + 9, 0.6)!;
    expect(ground.getShoreDistance(spot.x, spot.z)).toBeGreaterThan(0.5);
    // Nicht irgendwo im See, sondern gleich hinter dem Ufer
    expect(ground.getShoreDistance(spot.x, spot.z)).toBeLessThan(1.1);
  });

  it('zählt Steine zum Ufer, Seerosen aber nur für die, die oben schwimmen', () => {
    const { ground, place, draw, updateObstacles } = createLake();
    const free = ground.getSwimRoom(LAKE.x, LAKE.z, false);
    expect(free).toBeGreaterThan(2);
    place('granite', LAKE.x + 1.5, LAKE.z);
    draw('water-lily', [[LAKE.x - 1.2, LAKE.z]]);
    updateObstacles();
    const diving = ground.getSwimRoom(LAKE.x, LAKE.z, true);
    expect(diving).toBeCloseTo(0.9, 1);
    expect(ground.getSwimRoom(LAKE.x, LAKE.z, false)).toBeCloseTo(0.7, 1);
    expect(ground.getSwimRoom(LAKE.x + 1.5, LAKE.z, true)).toBeLessThan(0);
    expect(ground.getShoreDistance(LAKE.x, LAKE.z)).toBe(free);
  });
});

describe('Wassertiere und Wasserpflanzen', () => {
  it.each(inWater.map((p) => p.id))('%s: an Land gemalt, landet im nächsten Wasser', (id) => {
    const { ground, objects, draw } = createLake();
    const { id: instId } = draw(id, [[LAKE.x, LAKE.z + 8], [LAKE.x + 1, LAKE.z + 8]]);
    settleInPlace(objects, ground, objects.getById(instId)!);
    for (const p of spotsOf(objects.getById(instId)!)) {
      expect(ground.isWater(p.x, p.z)).toBe(true);
      expect(p.y).toBe(WATER_LEVEL);
      expect(Math.hypot(p.x - LAKE.x, p.z - LAKE.z - 8)).toBeLessThan(6);
    }
  });

  it.each(inWater.map((p) => p.id))('%s: zieht ins verbliebene Wasser um und geht mit dem letzten verloren', (id) => {
    const { ground, objects, draw } = createLake();
    paint(ground, 'lake', 2.4, [[-8, 9]]);
    const { id: instId } = draw(id, [[LAKE.x, LAKE.z], [LAKE.x + 0.8, LAKE.z]]);
    const drain = (x: number, z: number) => {
      const follower = new GroundFollower(objects, ground, ground.snapshotShape());
      paint(ground, 'drain', 4.4, [[x - 1.5, z], [x + 1.5, z]]);
      follower.preview();
      return follower.apply();
    };
    expect(drain(LAKE.x, LAKE.z)).toEqual([]);
    for (const p of spotsOf(objects.getById(instId)!)) {
      expect(ground.isWater(p.x, p.z)).toBe(true);
      expect(p.x).toBeLessThan(0);
    }
    expect(drain(-8, 9)).toEqual([registry.get(id)!.label]);
    expect(ground.water.hasWater).toBe(false);
    expect(objects.getCount()).toBe(0);
  });

  it('meldet beim Trockenlegen mit dem Finger, wer verschwindet', () => {
    const tools = createEditor('lake', 2.4);
    const { editor, brush, objects, place, onScreen, lost } = tools;
    const tap = () => {
      const pt = onScreen(8, 7);
      editor.handlePointer('down', pt);
      editor.update(1 / 60);
      editor.handlePointer('up', pt);
    };
    tap();
    place('duck', 8, 7);
    place('frog', 8, 6.4);
    Object.assign(brush, { tool: 'drain', radius: 4 });
    tap();
    expect(lost).toEqual(['Ente']);
    expect(objects.getAll().map((i) => i.pluginId)).toEqual(['frog']);
  });

  it('Enten und Fische bleiben auf Dauer im Wasser, weichen Steinen aus und kommen sich nicht zu nah', () => {
    const { ground, objects, place, draw, run, updateObstacles } = createLake();
    place('granite', LAKE.x + 1, LAKE.z + 0.6);
    draw('water-lily', [[LAKE.x - 2, LAKE.z - 1]]);
    draw('frog', [[LAKE.x - 1, LAKE.z + 2]]);
    updateObstacles();
    const ducks = [
      draw('duck', [[LAKE.x - 2, LAKE.z + 1]], 1),
      draw('duck', [[LAKE.x + 2.6, LAKE.z - 1]], 2),
      draw('duck', [[LAKE.x - 1, LAKE.z - 2.2], [LAKE.x + 1, LAKE.z - 2.2]], 3)
    ];
    const fish = draw('fish', [[LAKE.x - 1, LAKE.z], [LAKE.x, LAKE.z - 1]], 4);
    const saved = JSON.stringify(objects.serialize());
    const travelled = ducks.map((d) => ({ last: worldOf(d.object3D), way: 0 }));
    let closest = Infinity;
    run(600, () => {
      ducks.forEach(({ object3D }, i) => {
        const here = worldOf(object3D);
        expect(ground.getSwimRoom(here.x, here.z, false)).toBeGreaterThan(0.15);
        travelled[i].way += here.distanceTo(travelled[i].last);
        travelled[i].last = here;
        for (const other of ducks.slice(i + 1)) closest = Math.min(closest, here.distanceTo(worldOf(other.object3D)));
      });
      for (const p of fish.getTouchPoints!()) expect(ground.getSwimRoom(p.x, p.z, true)).toBeGreaterThan(0.1);
    });
    for (const { way } of travelled) expect(way).toBeGreaterThan(15);
    expect(closest).toBeGreaterThan(0.3);
    // Gespeichert wird ihr Zuhause, nicht, wo sie gerade schwimmen
    expect(JSON.stringify(objects.serialize())).toBe(saved);
  });

  it('Küken schwimmen ihrer Mutter hinterher und haben dabei immer Wasser unter sich', () => {
    const { ground, draw, run } = createLake();
    expect(draw('duck', [[LAKE.x, LAKE.z]]).data.ducklings).toBe(0);
    const family = draw('duck', [[LAKE.x - 2, LAKE.z], [LAKE.x + 1, LAKE.z]]);
    expect(family.data.ducklings).toBe(5);
    const ducklings = family.object3D.children.filter(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.castShadow
    );
    expect(ducklings).toHaveLength(5);
    run(300, () => {
      family.object3D.updateWorldMatrix(true, true);
      const chain = [family.object3D, ...ducklings].map(worldOf);
      for (let i = 1; i < chain.length; i++) {
        expect(chain[i].distanceTo(chain[i - 1])).toBeLessThan(0.75);
        expect(ground.isWater(chain[i].x, chain[i].z)).toBe(true);
      }
    });
  });

  it('eine Ente, die gerade dort schwimmt, wo jetzt Land ist, fängt an ihrem Platz neu an', () => {
    const { ground, objects, draw, run } = createLake();
    const { id } = draw('duck', [[LAKE.x, LAKE.z]], 11);
    const duck = () => objects.getById(id)!;
    const getDistance = () =>
      Math.hypot(duck().object3D.position.x - LAKE.x, duck().object3D.position.z - LAKE.z);
    for (let i = 0; i < 300 && getDistance() < 2; i++) run(1);
    expect(getDistance()).toBeGreaterThan(1.9);
    const { x, z } = duck().object3D.position;
    const follower = new GroundFollower(objects, ground, ground.snapshotShape());
    paint(ground, 'drain', 1, [[x, z]]);
    expect(ground.isWater(x, z)).toBe(false);
    expect(follower.apply()).toEqual([]);
    const now = duck().object3D.position;
    expect(ground.isWater(now.x, now.z)).toBe(true);
    run(5);
  });

  it('auf dem Eis sitzen Enten still, und Frösche schlafen', () => {
    const { draw, run, snow } = createLake();
    const animals = [draw('duck', [[LAKE.x, LAKE.z]]), draw('frog', [[LAKE.x, LAKE.z + 9]])];
    run(20);
    snow.value = 1;
    run(2);
    const before = animals.map((a) => worldOf(a.object3D));
    run(60);
    animals.forEach((a, i) => expect(worldOf(a.object3D).distanceTo(before[i])).toBeLessThan(1e-6));
  });

  it('der Frosch sitzt im Wasser auf einem Blatt und hüpft an Land nur über trockenen Boden', () => {
    const { ground, objects, draw, run } = createLake();
    const floating = draw('frog', [[LAKE.x, LAKE.z]]);
    // Direkt am Ufer: Ein Teil der Umgebung ist Wasser
    const shore = ground.findShore(LAKE.x, LAKE.z + 3, 0.3);
    const ashore = draw('frog', [[shore.x, shore.z]]);
    expect(floating.data.y).toBe(WATER_LEVEL);
    expect(floating.object3D.children.length).toBe(ashore.object3D.children.length + 1);
    let farthest = 0;
    run(300, () => {
      expect(Math.hypot(floating.object3D.position.x - LAKE.x, floating.object3D.position.z - LAKE.z)).toBeLessThan(1e-6);
      const { x, y, z } = ashore.object3D.position;
      farthest = Math.max(farthest, Math.hypot(x - shore.x, z - shore.z));
      expect(Math.abs(y - ground.getHeightAt(x, z))).toBeLessThan(0.25);
    });
    expect(farthest).toBeGreaterThan(0.2);
    expect(farthest).toBeLessThan(0.85);

    // Wird aus seiner Wiese ein See, treibt er auf einem Blatt, statt ans Ufer zu fliehen
    const follower = new GroundFollower(objects, ground, ground.snapshotShape());
    paint(ground, 'lake', 2.4, [[shore.x, shore.z]]);
    follower.apply();
    const { data, object3D } = objects.getById(ashore.id)!;
    expect([data.x, data.y, data.z]).toEqual([ashore.data.x, WATER_LEVEL, ashore.data.z]);
    expect(object3D.children.length).toBe(floating.object3D.children.length);
  });

  it('Schilf wurzelt auch im Wasser am Grund und schaut weit genug heraus', () => {
    const { ground, objects, draw } = createLake();
    const reed = draw('reed', [[LAKE.x, LAKE.z], [LAKE.x, LAKE.z + 9]]);
    settleInPlace(objects, ground, reed);
    expect(objects.getById(reed.id)).toBe(reed);
    for (const p of spotsOf(reed)) expect(p.y).toBeCloseTo(ground.getHeightAt(p.x, p.z) + 0.02, 5);
    const box = new THREE.Box3().setFromObject(draw('reed', [[LAKE.x, LAKE.z]]).object3D);
    expect(box.max.y).toBeGreaterThan(WATER_LEVEL + 0.8);
    expect(box.min.y).toBeLessThan(WATER_LEVEL - 0.3);
  });

  it('Seerosenblätter liegen auf dem Wasser und sehen nach dem Laden genauso aus', () => {
    const { ground, objects, draw, place, updateObstacles } = createLake();
    const shore = ground.findWater(LAKE.x, LAKE.z + 9, 0.3)!;
    const lily = draw('water-lily', [[shore.x, shore.z], [LAKE.x, LAKE.z]]);
    /** Alle Blätter und Blüten, wie sie auf dem Wasser liegen */
    const layout = (inst: PlacedObjectInstance) =>
      (inst.object3D.children as THREE.Mesh[]).flatMap((mesh) => {
        const matrices = [new THREE.Matrix4()];
        if (mesh instanceof THREE.InstancedMesh) {
          matrices.length = mesh.count;
          for (let i = 0; i < mesh.count; i++) mesh.getMatrixAt(i, (matrices[i] = new THREE.Matrix4()));
        }
        return matrices.map((matrix) => {
          const box = new THREE.Box3().setFromBufferAttribute(
            mesh.geometry.attributes.position as THREE.BufferAttribute
          );
          return box.applyMatrix4(matrix);
        });
      });
    const before = layout(lily);
    expect(before.length).toBeGreaterThan(4);
    for (const { min, max } of before) {
      expect(min.y).toBeGreaterThan(WATER_LEVEL);
      expect(max.y).toBeLessThan(WATER_LEVEL + 0.2);
      expect(ground.isWater((min.x + max.x) / 2, (min.z + max.z) / 2)).toBe(true);
    }
    // Auch ein Stein, der beim Laden schon oder noch nicht daliegt, ändert nichts
    place('granite', LAKE.x + 0.5, LAKE.z);
    updateObstacles();
    objects.loadSerialized(JSON.parse(JSON.stringify(objects.serialize())));
    expect(layout(objects.getInstancesByCategory('water')[0])).toEqual(before);
  });

  it('gesprungene Fische landen wieder im Wasser, mit einem Platscher', () => {
    const { ground, objects, draw, run } = createLake();
    let splashes = 0;
    (objects as unknown as { ctx: { playSound: () => void } }).ctx.playSound = () => splashes++;
    const school = draw('fish', [[LAKE.x, LAKE.z], [LAKE.x + 2, LAKE.z]]);
    run(120, () => {
      for (const p of school.getTouchPoints!()) expect(ground.isWater(p.x, p.z)).toBe(true);
    });
    expect(splashes).toBeGreaterThan(3);
    expect(splashes).toBeLessThan(16);
  });
});

describe('Wassertiere bearbeiten', () => {
  const size = { width: 800, height: 800 };
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
  camera.position.set(0, 19, 20);
  camera.lookAt(0, 0, 1.6);
  camera.updateMatrixWorld(true);

  function createObjectEditor() {
    const lake = createLake();
    const commits: string[] = [];
    const editor = new ObjectEditor({
      objects: lake.objects,
      getCamera: () => camera,
      getSize: () => size,
      getTree: () => tree,
      groundMesh: lake.ground.groundMesh,
      ground: lake.ground,
      onCommit: (done) => commits.push(done),
      onSelectionChange: () => {},
      onMessage: () => {}
    });
    const toScreen = (x: number, z: number) =>
      projectWorldToScreen(new THREE.Vector3(x, WATER_LEVEL, z), camera, size.width, size.height);
    const drag = (dx: number, dz: number) => {
      const [a, b] = [toScreen(LAKE.x, LAKE.z), toScreen(LAKE.x + dx, LAKE.z + dz)];
      const { x, y } = editor.getMark()!;
      editor.pointerDown(1, { x, y });
      for (let i = 1; i <= 6; i++) {
        editor.pointerMove(1, { x: x + ((b.x - a.x) * i) / 6, y: y + ((b.y - a.y) * i) / 6 });
      }
      editor.pointerUp(1);
    };
    return { ...lake, editor, commits, drag };
  }

  it.each(inWater.map((p) => p.id))('%s: lässt sich auf dem See verschieben und nicht an Land ziehen', (id) => {
    const { ground, objects, editor, commits, drag, draw } = createObjectEditor();
    const inst = draw(id, [[LAKE.x - 1.2, LAKE.z]]);
    const now = () => objects.getById(inst.id)!;
    editor.select(inst.id);
    const before = readPose(now().data).center.clone();
    drag(1.6, 0.5);
    const moved = readPose(now().data).center.clone().sub(before);
    expect(Math.hypot(moved.x - 1.6, moved.z - 0.5)).toBeLessThan(0.5);
    drag(1, 12);
    for (const p of spotsOf(now())) {
      expect(ground.isWater(p.x, p.z)).toBe(true);
      expect(p.y).toBeCloseTo(WATER_LEVEL, 5);
    }
    expect(commits).toHaveLength(2);
  });

  it.each(inWater.map((p) => p.id))('%s: Verdoppeln stellt die Kopie daneben aufs Wasser', (id) => {
    const { ground, objects, editor, commits, draw } = createObjectEditor();
    const inst = draw(id, [[LAKE.x, LAKE.z]]);
    editor.select(inst.id);
    editor.duplicate();
    expect(commits).toEqual([expect.stringContaining('verdoppelt')]);
    const copy = objects.getAll()[1];
    for (const p of spotsOf(copy)) expect(ground.isWater(p.x, p.z)).toBe(true);
    const gap = readPose(copy.data).center.distanceTo(readPose(inst.data).center);
    expect(gap).toBeGreaterThan(0.2);
    expect(gap).toBeLessThan(5);
  });

  it('hält eine ausgewählte Ente an und arbeitet dort weiter, wo sie gerade schwimmt', () => {
    const { objects, editor, draw, run, commits } = createObjectEditor();
    const inst = draw('duck', [[LAKE.x, LAKE.z]], 3);
    run(25);
    const here = worldOf(inst.object3D);
    expect(Math.hypot(here.x - LAKE.x, here.z - LAKE.z)).toBeGreaterThan(0.3);
    editor.select(inst.id);
    const facing = inst.object3D.rotation.y;
    run(5);
    expect(worldOf(inst.object3D).distanceTo(here)).toBeLessThan(0.05);
    editor.nudge(0.4, 1.2);
    editor.finishEdit();
    const { data } = objects.getById(inst.id)!;
    expect(Math.hypot(Number(data.x) - here.x, Number(data.z) - here.z)).toBeLessThan(0.05);
    const turn = Number(data.facingY) - facing - 0.4;
    expect(Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)))).toBeLessThan(0.02);
    expect(commits).toHaveLength(1);
  });
});
