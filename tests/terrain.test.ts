import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { WindSystem } from '../src/core/WindSystem';
import { projectWorldToScreen } from '../src/editor/ProjectionMapper';
import { TerrainEditor } from '../src/editor/TerrainEditor';
import { GroundClearing } from '../src/environment/GroundClearing';
import {
  castRayOnGround,
  findGroundContacts,
  MAX_TERRAIN_OFFSET,
  TERRAIN_RADIUS,
  TerrainMap,
  type TerrainTool
} from '../src/environment/TerrainMap';
import { getStandHeight, GroundFollower } from '../src/objects/groundFollow';
import { SceneObjectManager } from '../src/objects/ObjectRegistry';
import { createDefaultObjectRegistry } from '../src/objects/plugins';
import type { PlacedObjectInstance, PlacementPayload } from '../src/objects/types';
import { createPresetSketch, SPECIES_LIST } from '../src/tree/species';
import { generateTreeFromSketch } from '../src/tree/TreeGenerator';

const registry = createDefaultObjectRegistry();
const tree = generateTreeFromSketch('oak', createPresetSketch('oak'), 1337);
const contacts = findGroundContacts(tree.skeleton.nodes);

const hold = (map: TerrainMap, tool: TerrainTool, x: number, z: number, radius: number, seconds: number, fps = 60) => {
  for (let i = 0; i < seconds * fps; i++) map.brush(tool, x, z, radius, 1.5 / fps);
};

describe('Höhenraster', () => {
  it('hebt und senkt mit weichem Rand, gleich schnell bei jeder Bildrate', () => {
    for (const tool of ['raise', 'lower'] as const) {
      const sign = tool === 'raise' ? 1 : -1;
      const map = new TerrainMap();
      hold(map, tool, 8, 3, 2.6, 0.6);
      const at = (dx: number) => map.getOffsetAt(8 + dx, 3) * sign;
      expect(at(0)).toBeGreaterThan(0.5);
      expect(at(1)).toBeLessThan(at(0));
      expect(at(2)).toBeLessThan(at(1));
      expect(at(3.2)).toBeCloseTo(0, 6);
      const slow = new TerrainMap();
      hold(slow, tool, 8, 3, 2.6, 0.6, 20);
      expect(slow.getOffsetAt(8, 3) * sign).toBeCloseTo(at(0), 1);
    }
  });

  it('bleibt innerhalb der Grenzen und wird nie zur Steilwand', () => {
    for (const radius of [1.4, 2.6, 4.4]) {
      const map = new TerrainMap();
      hold(map, 'raise', 9, 4, radius, 8);
      hold(map, 'lower', 12, 4, radius, 8);
      for (let x = 3; x < 18; x += 0.5) {
        for (let z = -2; z < 10; z += 0.5) {
          const h = map.getOffsetAt(x, z);
          expect(Math.abs(h)).toBeLessThanOrEqual(MAX_TERRAIN_OFFSET);
          expect(Math.abs(map.getOffsetAt(x + 0.5, z) - h)).toBeLessThan(1.25);
        }
      }
    }
  });

  it('glättet Kanten und meldet, wenn nichts mehr zu tun ist', () => {
    const map = new TerrainMap();
    expect(map.brush('smooth', 8, 3, 2.6, 1)).toBeNull();
    hold(map, 'raise', 8, 3, 1.4, 1);
    const peak = map.getOffsetAt(8, 3);
    for (let i = 0; i < 40; i++) map.brush('smooth', 8, 3, 2.6, 1);
    expect(map.getOffsetAt(8, 3)).toBeLessThan(peak * 0.5);
    expect(map.getOffsetAt(8, 3)).toBeGreaterThan(0);
  });

  it('zeichnet Höhenlinien genau auf ihrer Höhe, für Hügel und Mulden getrennt', () => {
    const map = new TerrainMap();
    expect(map.getContours()).toEqual([]);
    hold(map, 'raise', 8, 3, 2.6, 1);
    hold(map, 'lower', -8, 3, 2.6, 1);
    const contours = map.getContours();
    expect(contours.length).toBeGreaterThan(40);
    for (const { from, to, level } of contours) {
      expect(Math.sign(from.x)).toBe(Math.sign(level));
      for (const p of [from, to]) expect(Math.abs(map.getOffsetAt(p.x, p.z) - level)).toBeLessThan(0.1);
    }
    // Die unterste Linie ist geschlossen: Jeder Punkt kommt am Ende eines anderen Stücks wieder vor
    const ends = contours
      .filter((c) => c.level === 0.25)
      .flatMap(({ from, to }) => [from, to])
      .map((p) => `${p.x.toFixed(4)},${p.z.toFixed(4)}`);
    for (const end of new Set(ends)) expect(ends.filter((e) => e === end).length % 2).toBe(0);
    map.reset();
    expect(map.getContours()).toEqual([]);
  });

  it('lässt den Platz um jeden Beispielbaum und den äußeren Rand unverändert', () => {
    for (const { id } of SPECIES_LIST) {
      const { nodes } = generateTreeFromSketch(id, createPresetSketch(id), 7).skeleton;
      const map = new TerrainMap();
      map.setContacts(findGroundContacts(nodes));
      for (let x = -24; x <= 24; x += 2) {
        for (let z = -24; z <= 24; z += 2) map.brush('raise', x, z, 4, 2);
      }
      for (const { position } of nodes.filter((n) => n.position.y < 0.5)) {
        expect(map.getOffsetAt(position.x, position.z), id).toBe(0);
        expect(map.getLock(position.x, position.z), id).toBe('tree');
      }
      for (const { x, z } of map.getProtectedOutline(24)) expect(map.getOffsetAt(x, z), id).toBeLessThan(0.02);
      expect(map.getOffsetAt(TERRAIN_RADIUS, 0)).toBe(0);
      expect(map.getLock(TERRAIN_RADIUS + 1, 0)).toBe('rim');
      expect(map.getLock(10, 2)).toBeNull();
      expect(map.getOffsetAt(10, 2)).toBeGreaterThan(1);
    }
  });

  it('blendet das Gelände unter einem neuen Baum nur aus, statt es zu löschen', () => {
    const map = new TerrainMap();
    hold(map, 'raise', 8, 3, 2.6, 1);
    const height = map.getOffsetAt(8, 3);
    expect(map.setContacts([{ x: 8, z: 3, radius: 1 }])).toBe(true);
    expect(map.getOffsetAt(8, 3)).toBe(0);
    expect(map.setContacts([{ x: 8, z: 3, radius: 1 }])).toBe(false);
    map.setContacts([]);
    expect(map.getOffsetAt(8, 3)).toBe(height);
  });

  it('übersteht Speichern und Laden, unlesbare Texte ergeben den natürlichen Boden', () => {
    const map = new TerrainMap();
    expect(map.encode()).toBe('');
    hold(map, 'raise', 8, 3, 2.6, 1);
    hold(map, 'lower', -6, 7, 1.4, 1);
    const text = map.encode();
    const loaded = new TerrainMap();
    loaded.load(text);
    expect(loaded.encode()).toBe(text);
    expect(loaded.getOffsetAt(8.2, 3.1)).toBeCloseTo(map.getOffsetAt(8.2, 3.1), 2);
    for (const broken of ['', 'abc', '%%%', text.slice(4)]) {
      loaded.load(broken);
      expect(loaded.isFlat).toBe(true);
    }
  });
});

describe('Strahl auf den Boden', () => {
  it('trifft dieselbe Stelle wie der genaue Test gegen alle Dreiecke', () => {
    const map = new TerrainMap();
    hold(map, 'raise', 6, 5, 2.6, 2);
    hold(map, 'lower', -5, 4, 4.4, 2);
    const heightAt = (x: number, z: number) => map.getOffsetAt(x, z);
    const geometry = new THREE.PlaneGeometry(40, 40, 160, 160).rotateX(-Math.PI / 2);
    const { position } = geometry.attributes;
    for (let i = 0; i < position.count; i++) position.setY(i, heightAt(position.getX(i), position.getZ(i)));
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());

    // Krumme Werte, damit kein Strahl genau auf einer Kante zwischen zwei Dreiecken läuft
    for (const origin of [new THREE.Vector3(0.07, 18, 20), new THREE.Vector3(3.07, 1.2, 14)]) {
      for (let x = -8; x <= 8; x += 1.1) {
        for (let z = -6; z <= 8; z += 1.3) {
          // Knapp unter die Oberfläche zielen, sonst streift der Strahl eine Kuppe nur
          const direction = new THREE.Vector3(x, heightAt(x, z) - 0.1, z).sub(origin).normalize();
          const expected = new THREE.Raycaster(origin, direction).intersectObject(mesh)[0];
          const hit = castRayOnGround(new THREE.Ray(origin, direction), heightAt, 20, 3)!;
          expect(hit.distanceTo(expected.point)).toBeLessThan(0.15);
        }
      }
    }
  });

  it('trifft über dem Horizont und neben der Lichtung nichts', () => {
    const cast = (y: number, dx: number, dy: number) =>
      castRayOnGround(
        new THREE.Ray(new THREE.Vector3(0, y, 0), new THREE.Vector3(dx, dy, 0).normalize()),
        () => 0,
        20,
        3
      );
    expect(cast(5, 1, 0.2)).toBeNull();
    expect(cast(5, 1, 0)).toBeNull();
    expect(cast(5, 1, -0.1)).toBeNull();
    expect(cast(5, 0, 1)).toBeNull();
    expect(cast(5, 1, -1)!.x).toBeCloseTo(5, 1);
  });
});

describe('Boden der Lichtung', () => {
  const createGround = () => {
    const ground = new GroundClearing(new THREE.Scene(), new WindSystem());
    ground.setTreeContacts(contacts);
    return ground;
  };
  const buffers = (ground: GroundClearing) => {
    const grass = ground.group.getObjectByName('GrassField') as THREE.InstancedMesh;
    const { position, normal, color } = ground.groundMesh.geometry.attributes;
    return [position, normal, color, grass.instanceMatrix, grass.geometry.getAttribute('aGround')].map((a) =>
      Array.from(a.array)
    );
  };

  it('hat ohne Änderungen genau die bisherige Form, damit gespeicherte Bäume richtig stehen', () => {
    const ground = createGround();
    // Gemessen an der Version vor dem Geländeformen
    const old = [
      [0, 0, 0.1],
      [5, 3, -0.3534],
      [-8, 6, -0.5725],
      [12, -9, -0.5476],
      [-20, 14, -0.7833]
    ];
    for (const [x, z, y] of old) expect(ground.getHeightAt(x, z)).toBeCloseTo(y, 3);
  });

  it('nimmt Netz und Gras mit, dünnt Gras am Steilhang aus und lässt sich ganz zurücksetzen', () => {
    const ground = createGround();
    const before = buffers(ground);
    for (let i = 0; i < 90; i++) ground.sculpt('raise', [{ x: 7, z: 5 }], 1.4, 0.05);
    for (let i = 0; i < 90; i++) ground.sculpt('lower', [{ x: -7, z: 5 }], 2.6, 0.05);

    const { position } = ground.groundMesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      expect(position.getY(i)).toBeCloseTo(ground.getHeightAt(position.getX(i), position.getZ(i)), 5);
    }
    const grass = ground.group.getObjectByName('GrassField') as THREE.InstancedMesh;
    const m = grass.instanceMatrix.array;
    let thinned = 0;
    for (let o = 0; o < m.length; o += 16) {
      expect(m[o + 13]).toBeCloseTo(ground.getHeightAt(m[o + 12], m[o + 14]) - 0.03, 4);
      if (Math.hypot(m[o + 4], m[o + 5], m[o + 6]) < Math.hypot(...before[3].slice(o + 4, o + 7)) - 1e-4) thinned++;
    }
    expect(thinned).toBeGreaterThan(0);
    expect(thinned).toBeLessThan(120);

    const shaped = ground.terrain.encode();
    ground.loadTerrain('');
    buffers(ground).forEach((list, k) => {
      expect(list.every((v, i) => Math.abs(v - before[k][i]) < 1e-5), `Puffer ${k}`).toBe(true);
    });
    ground.loadTerrain(shaped);
    expect(ground.terrain.encode()).toBe(shaped);
    expect(ground.getHeightAt(7, 5)).toBeGreaterThan(0.3);
  });
});

function createScene() {
  const ground = new GroundClearing(new THREE.Scene(), new WindSystem());
  ground.setTreeContacts(contacts);
  for (const p of tree.skeleton.perchPoints) p.occupiedBy = null;
  const objects = new SceneObjectManager(new THREE.Scene(), registry, {
    getSkeleton: () => tree.skeleton,
    wind: new WindSystem(),
    isNight: () => false,
    getGroundHeight: (x, z) => ground.getHeightAt(x, z)
  });
  const hit = (x: number, z: number) => ({
    position: new THREE.Vector3(x, ground.getHeightAt(x, z), z),
    normal: ground.getNormalAt(x, z)
  });
  const place = (id: string, x: number, z: number): PlacedObjectInstance => {
    const payload: PlacementPayload = {
      surfaceHits: [hit(x, z), hit(x + 0.8, z)],
      perchPoint: tree.skeleton.perchPoints.find((p) => p.occupiedBy === null),
      stoneShape: {
        position: new THREE.Vector3(x, ground.getHeightAt(x, z) - 0.04, z),
        radiusX: 0.6,
        radiusY: 0.5,
        radiusZ: 0.5,
        rotY: 0.3
      },
      volumeZone: { center: new THREE.Vector3(x, 2, z), radiusX: 1, radiusY: 1, radiusZ: 1 }
    };
    return objects.spawnFromPlacement(id, payload, 42)!;
  };
  const sculpt = (tool: TerrainTool, x: number, z: number, radius: number, seconds: number) => {
    const follower = new GroundFollower(objects, ground, ground.snapshotHeights());
    for (let i = 0; i < seconds * 60; i++) ground.sculpt(tool, [{ x, z }], radius, 1.5 / 60);
    return follower;
  };
  return { ground, objects, place, sculpt };
}

const bottomOf = (object: THREE.Object3D): number => {
  object.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(object).min.y;
};

describe('Objekte auf dem geformten Boden', () => {
  const onGround = registry.getAll().filter((p) => p.movement === 'ground');

  it.each(onGround.map((p) => p.id))('%s geht mit hinauf und wieder hinunter', (id) => {
    const { ground, objects, place, sculpt } = createScene();
    const inst = place(id, 8, 4);
    const start = objects.serialize();
    const bottom = bottomOf(inst.object3D);
    const oldHeight = ground.getHeightAt(8, 4);

    const follower = sculpt('raise', 8, 4, 4.4, 1);
    const rise = ground.getHeightAt(8, 4) - oldHeight;
    expect(rise).toBeGreaterThan(1);
    follower.preview();
    expect(bottomOf(inst.object3D) - bottom).toBeGreaterThan(rise * 0.7);
    follower.apply();
    const moved = objects.getById(inst.id)!;
    expect(Math.abs(bottomOf(moved.object3D) - bottom - rise)).toBeLessThan(0.3);

    const points = (moved.data.spots ?? [moved.data]) as Array<{ x: number; y: number; z: number }>;
    for (const p of points) expect(Math.abs(p.y - ground.getHeightAt(p.x, p.z)), id).toBeLessThan(0.2);

    const reset = new GroundFollower(objects, ground, ground.snapshotHeights());
    ground.loadTerrain('');
    reset.apply();
    objects.serialize().forEach((item, i) => {
      const list = (data: Record<string, unknown>) => (data.spots ?? [data]) as Array<{ y: number }>;
      list(item.data).forEach((p, k) => expect(p.y).toBeCloseTo(list(start[i].data)[k].y, 4));
    });
  });

  it('Moos auf einem Stein begleitet ihn, Moos daneben folgt dem Boden, Tiere auf Ästen bleiben sitzen', () => {
    const { ground, objects, place, sculpt } = createScene();
    const stone = place('granite', 8, 4);
    stone.object3D.updateWorldMatrix(true, true);
    const ray = new THREE.Raycaster(new THREE.Vector3(8, 9, 4), new THREE.Vector3(0, -1, 0));
    const top = ray.intersectObject(stone.object3D, true)[0];
    const moss = objects.spawnFromPlacement('moss', {
      surfaceHits: [
        { position: top.point.clone(), normal: top.face!.normal.clone().transformDirection(top.object.matrixWorld) },
        { position: new THREE.Vector3(10, ground.getHeightAt(10, 5), 5), normal: ground.getNormalAt(10, 5) }
      ]
    })!;
    const owl = place('owl', 8, 4);
    const owlY = owl.object3D.position.y;
    const spots = (id: string) => objects.getById(id)!.data.spots as Array<{ x: number; y: number; z: number; ny: number }>;
    const onStone = spots(moss.id)[0].y - Number(stone.data.y);

    sculpt('raise', 9, 3, 2.6, 1.5).apply();
    const [a, b] = spots(moss.id);
    expect(a.y - Number(objects.getById(stone.id)!.data.y)).toBeCloseTo(onStone, 5);
    expect(b.y).toBeCloseTo(ground.getHeightAt(10, 5), 3);
    expect(b.ny).toBeCloseTo(ground.getNormalAt(10, 5).y, 5);
    expect(objects.getById(owl.id)!.object3D.position.y).toBe(owlY);
  });

  it('baut nur neu auf, was auf dem geänderten Boden steht', () => {
    const { objects, place, sculpt } = createScene();
    const near = [place('tulip', 8, 4), place('granite', 8, 5), place('firefly', 8, 4)];
    const far = [place('tulip', -9, -6), place('granite', -8, -7), place('rabbit', -7, -8), place('firefly', -9, -7)];
    sculpt('lower', 8, 4, 2.6, 1).apply();
    for (const inst of near) expect(objects.getById(inst.id)).not.toBe(inst);
    for (const inst of far) expect(objects.getById(inst.id)).toBe(inst);
  });

  it.each(['rabbit', 'badger', 'fawn', 'doe', 'stag', 'mole'])(
    '%s steht auf dem Hügel, auch wenn die gezogene Linie davor beginnt und dahinter endet',
    (id) => {
      const { ground, objects, sculpt } = createScene();
      sculpt('raise', 8, 4, 2.6, 1.5);
      const hit = (x: number) => ({
        position: new THREE.Vector3(x, ground.getHeightAt(x, 4), 4),
        normal: ground.getNormalAt(x, 4)
      });
      const { data } = objects.spawnFromPlacement(id, { surfaceHits: [hit(5), hit(11)] }, 3)!;
      const height = Number(data.y) - ground.getHeightAt(Number(data.x), Number(data.z));
      expect(ground.terrain.getOffsetAt(Number(data.x), Number(data.z))).toBeGreaterThan(1);
      expect(height).toBeLessThan(0.01);
      // Der breite Maulwurfshügel darf am Steilhang am tiefsten einsinken
      expect(height).toBeGreaterThan(-0.45);
    }
  );

  it('rückt breite Objekte am Hang tiefer, damit ihre Talseite nicht schwebt', () => {
    const slope = (x: number) => x * 0.8;
    expect(getStandHeight(slope, 2, 0, 0)).toBeCloseTo(1.6);
    expect(getStandHeight(slope, 2, 0, 1)).toBeCloseTo(1.6 - 0.8 + 0.12);
    const gentle = (x: number) => x * 0.1;
    expect(getStandHeight(gentle, 2, 0, 1)).toBeCloseTo(0.2);
  });
});

describe('Gelände formen mit Finger und Maus', () => {
  const size = { width: 800, height: 800 };
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
  camera.position.set(0, 19, 20);
  camera.lookAt(0, 0, 1.6);
  camera.updateMatrixWorld(true);

  const createEditor = (tool: TerrainTool = 'raise') => {
    const { ground, objects, place } = createScene();
    const commits: TerrainTool[] = [];
    const messages: string[] = [];
    const editor = new TerrainEditor({
      ground,
      objects,
      getCamera: () => camera,
      getSize: () => size,
      getBrush: () => ({ tool, radius: 2 }),
      onSculpt: () => {},
      onCommit: (t) => commits.push(t),
      onMessage: (text) => messages.push(text)
    });
    const onScreen = (x: number, z: number) =>
      projectWorldToScreen(new THREE.Vector3(x, ground.getHeightAt(x, z), z), camera, size.width, size.height);
    return { ground, objects, place, editor, commits, messages, onScreen };
  };

  it('hebt den Boden genau dort, wo der Finger liegt, auch wenn der Hügel ihm entgegenwächst', () => {
    const { ground, editor, commits, onScreen } = createEditor();
    editor.handlePointer('down', onScreen(6, 8));
    for (let i = 0; i < 60; i++) editor.update(1 / 60);
    editor.handlePointer('up', onScreen(6, 8));
    const { terrain } = ground;
    const peak = terrain.getOffsetAt(6, 8);
    expect(peak).toBeGreaterThan(0.8);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      expect(terrain.getOffsetAt(6 + dx, 8 + dz)).toBeLessThan(peak);
    }
    expect(commits).toEqual(['raise']);
    // Auch ohne Zeigerbewegung, etwa nach Rückgängig, werden die Höhenlinien neu gezeichnet
    const key = editor.getGuideKey();
    expect(editor.getGuide().contours.length).toBeGreaterThan(0);
    ground.loadTerrain('');
    expect(editor.getGuideKey()).not.toBe(key);
    expect(editor.getGuide().contours).toEqual([]);
    editor.finish();
    expect(commits).toHaveLength(1);
  });

  it('hinterlässt auch bei einem schnellen Wisch eine durchgehende Spur', () => {
    const { ground, editor, onScreen } = createEditor('lower');
    const end = onScreen(7, 8);
    editor.handlePointer('down', onScreen(-7, 8));
    editor.handlePointer('move', end);
    editor.update(1 / 10);
    editor.handlePointer('up', end);
    for (let x = -7; x <= 7; x += 0.5) expect(ground.terrain.getOffsetAt(x, 8)).toBeLessThan(-0.005);
  });

  it('erklärt, warum sich am Baum nichts tut, und zeigt den Platz an', () => {
    const { ground, editor, commits, messages, onScreen } = createEditor();
    editor.handlePointer('move', onScreen(1, 2));
    const key = editor.getGuideKey();
    ground.loadTerrain(ground.terrain.encode());
    expect(editor.getGuideKey()).toBe(key);
    expect(editor.getGuide().brush!.isLocked).toBe(true);
    editor.handlePointer('down', onScreen(1, 2));
    editor.update(0.5);
    editor.handlePointer('up', onScreen(1, 2));
    expect(messages).toEqual([expect.stringContaining('Baum')]);
    expect(commits).toEqual([]);
    expect(ground.terrain.isFlat).toBe(true);
    for (const p of editor.getGuide().protectedArea) {
      expect(Math.hypot(p.x, p.z)).toBeGreaterThan(2);
      expect(Math.hypot(p.x, p.z)).toBeLessThan(4.5);
    }
    editor.handlePointer('leave', onScreen(1, 2));
    expect(editor.getGuide().brush).toBeNull();
  });

  it('meldet, wenn der Boden nicht höher oder schon glatt ist', () => {
    const raise = createEditor();
    const plant = raise.place('tulip', 6, 7.5);
    const states: string[] = [];
    for (let i = 0; i < 2; i++) {
      raise.editor.handlePointer('down', raise.onScreen(6, 8));
      for (let k = 0; k < 3000; k++) raise.editor.update(1 / 60);
      raise.editor.finish();
      states.push(raise.ground.terrain.encode() + JSON.stringify(raise.objects.serialize()));
    }
    expect(raise.messages).toEqual([expect.stringContaining('Höher')]);
    // Der wirkungslose zweite Strich hinterlässt auch keine unsichtbaren Reste
    expect(states[1]).toBe(states[0]);
    expect(raise.objects.getById(plant.id)!.object3D.position.y).toBe(0);
    expect(raise.commits).toEqual(['raise']);
    const smooth = createEditor('smooth');
    smooth.editor.handlePointer('down', smooth.onScreen(6, 8));
    smooth.editor.handlePointer('up', smooth.onScreen(6, 8));
    expect(smooth.messages).toEqual([expect.stringContaining('glatt')]);
    expect(smooth.commits).toEqual([]);
  });
});
