import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { WindSystem } from '../src/core/WindSystem';
import { getNaturalHeight, GroundClearing } from '../src/environment/GroundClearing';
import { findGroundContacts, TERRAIN_RADIUS } from '../src/environment/TerrainMap';
import { decodeWater, getFlowMark, STILL_WATER, WATER_LEVEL, WaterMap } from '../src/environment/WaterMap';
import type { WaterTool } from '../src/environment/WaterStroke';
import { WaterSurface } from '../src/environment/WaterSurface';
import { GroundFollower, settleAshore } from '../src/objects/groundFollow';
import { createPresetSketch, SPECIES_LIST } from '../src/tree/species';
import { generateTreeFromSketch } from '../src/tree/TreeGenerator';
import { createEditor, createScene, registry } from './groundScene';

type Point = [x: number, z: number];

/** Malt wie ein Finger: in kleinen Schritten von Ecke zu Ecke */
const paint = (ground: GroundClearing, tool: WaterTool, radius: number, corners: Point[]) => {
  const stroke = ground.startWaterStroke(tool, radius);
  ground.extendWater(stroke, [{ x: corners[0][0], z: corners[0][1] }]);
  for (let k = 1; k < corners.length; k++) {
    const [[ax, az], [bx, bz]] = [corners[k - 1], corners[k]];
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.3);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      ground.extendWater(stroke, [{ x: ax + (bx - ax) * t, z: az + (bz - az) * t }]);
    }
  }
  ground.finishWater(stroke);
};

const state = (ground: GroundClearing) => [ground.terrain.encode(), ground.water.encode()];

const eachSpot = (visit: (x: number, z: number) => void, step = 0.5) => {
  for (let x = -24; x <= 24; x += step) for (let z = -24; z <= 24; z += step) visit(x, z);
};

/** Breite des Wassers quer zu einem Fluss, der entlang der x-Achse fließt */
const getWidthAt = (ground: GroundClearing, x: number, z: number): number => {
  let wet = 0;
  for (let dz = -5; dz <= 5; dz += 0.05) if (ground.isWater(x, z + dz)) wet += 0.05;
  return wet;
};

describe('Seen und Flüsse', () => {
  it('lassen die natürliche Lichtung trocken und unverändert', () => {
    const { ground } = createScene();
    expect(ground.water.hasWater).toBe(false);
    expect(state(ground)).toEqual(['', '']);
    eachSpot((x, z) => {
      if (Math.hypot(x, z) < TERRAIN_RADIUS) expect(getNaturalHeight(x, z)).toBeGreaterThan(WATER_LEVEL);
    });
  });

  it('gräbt einen See mit flachem Ufer, in dem das Wasser überall gleich hoch steht', () => {
    const { ground } = createScene();
    paint(ground, 'lake', 3, [[9, 6]]);
    expect(ground.isWater(9, 6)).toBe(true);
    expect(ground.getHeightAt(9, 6)).toBeLessThan(WATER_LEVEL - 0.4);
    expect(ground.getSurfaceHeightAt(9, 6)).toBe(WATER_LEVEL);
    expect(ground.isWater(9, 11)).toBe(false);
    expect(ground.getSurfaceHeightAt(9, 11)).toBe(ground.getHeightAt(9, 11));
    let wet = 0;
    eachSpot((x, z) => {
      if (!ground.isWater(x, z)) return;
      wet += 0.25;
      expect(Math.hypot(x - 9, z - 6)).toBeLessThan(4.2);
    });
    expect(wet).toBeGreaterThan(18);
    expect(wet).toBeLessThan(45);
  });

  it('füllt einen umrandeten See, einen offenen Bogen dagegen nicht', () => {
    const ring: Point[] = [[-13, 5], [-6, 5], [-6, 13], [-13, 13], [-13, 5]];
    const closed = createScene().ground;
    paint(closed, 'lake', 0.9, ring);
    expect(closed.isWater(-9.5, 9)).toBe(true);
    const open = createScene().ground;
    paint(open, 'lake', 0.9, ring.slice(0, 3));
    expect(open.isWater(-6, 9)).toBe(true);
    expect(open.isWater(-9.5, 9)).toBe(false);
  });

  it('lässt Flüsse in Malrichtung strömen und Seen stillstehen', () => {
    const { ground } = createScene();
    paint(ground, 'river', 1.2, [[-12, 8], [12, 8]]);
    paint(ground, 'river', 1.2, [[8, -8], [-8, -8]]);
    paint(ground, 'lake', 2.5, [[14, 0]]);
    const flowAt = (x: number, z: number) => {
      const i = Math.round((z + 24) / 0.5) * 97 + Math.round((x + 24) / 0.5);
      return [ground.water.flows[i * 2], ground.water.flows[i * 2 + 1]];
    };
    expect(flowAt(0, 8)[0]).toBeGreaterThan(0.95);
    expect(Math.abs(flowAt(0, 8)[1])).toBeLessThan(0.2);
    expect(flowAt(0, -8)[0]).toBeLessThan(-0.95);
    expect(ground.water.getFlowAt(14, 0)).toBe(0);
  });

  it('lässt Flüsse an Quelle und Ende schmal auslaufen, nicht aber an einer Mündung', () => {
    const { ground } = createScene();
    paint(ground, 'river', 1.2, [[-12, 9], [10, 9]]);
    const middle = getWidthAt(ground, -1, 9);
    expect(middle).toBeGreaterThan(1.6);
    expect(getWidthAt(ground, -11.8, 9)).toBeLessThan(middle * 0.75);
    expect(getWidthAt(ground, 9.8, 9)).toBeLessThan(middle * 0.75);

    const mouth = createScene().ground;
    paint(mouth, 'lake', 3, [[12, 9]]);
    paint(mouth, 'river', 1.2, [[-12, 9], [10.5, 9]]);
    for (let x = -11; x < 12; x += 0.5) expect(mouth.isWater(x, 9), `x = ${x}`).toBe(true);
    expect(getWidthAt(mouth, 8.6, 9)).toBeGreaterThan(middle * 0.85);
  });

  it('bleibt bei jeder Baumart vom Stamm und vom Rand der Lichtung weg, egal wo man malt', () => {
    for (const { id } of SPECIES_LIST) {
      const { skeleton } = generateTreeFromSketch(id, createPresetSketch(id), 1337);
      const ground = new GroundClearing(new THREE.Scene(), new WindSystem());
      ground.setTreeContacts(findGroundContacts(skeleton.nodes));
      paint(ground, 'lake', 3.8, [[-23, -23], [23, 23]]);
      paint(ground, 'river', 1.9, [[-23, 0], [23, 0]]);
      paint(ground, 'lake', 3.8, [[0, 0]]);
      expect(ground.water.hasWater).toBe(true);
      eachSpot((x, z) => {
        if (!ground.isWater(x, z)) return;
        expect(ground.terrain.getDistanceToTree(x, z), id).toBeGreaterThan(1);
        expect(Math.hypot(x, z), id).toBeLessThan(TERRAIN_RADIUS);
      });
      for (const { position: p } of skeleton.nodes) {
        if (p.y < 0.5) expect(ground.getHeightAt(p.x, p.z), id).toBeCloseTo(getNaturalHeight(p.x, p.z), 5);
      }
    }
  });

  it('weicht zurück, wenn ein breiterer Baum nachwächst', () => {
    const { ground } = createScene();
    paint(ground, 'lake', 3, [[5, 5]]);
    const spot = { x: 5, z: 5 };
    expect(ground.isWater(spot.x, spot.z)).toBe(true);
    ground.setTreeContacts([{ x: 5, z: 5, radius: 1 }]);
    expect(ground.isWater(spot.x, spot.z)).toBe(false);
    expect(ground.getHeightAt(5, 5)).toBeCloseTo(getNaturalHeight(5, 5), 5);
  });

  it('flutet Mulden nur, wenn sie mit einem Gewässer verbunden sind', () => {
    const { ground, sculpt } = createScene();
    sculpt('lower', -10, 8, 2.6, 3);
    expect(ground.getHeightAt(-10, 8)).toBeLessThan(WATER_LEVEL - 0.3);
    expect(ground.isWater(-10, 8)).toBe(false);
    paint(ground, 'lake', 1.5, [[10, 8]]);
    expect(ground.isWater(-10, 8)).toBe(false);
    paint(ground, 'river', 0.75, [[-10, 8], [-10, 14]]);
    expect(ground.isWater(-10, 8)).toBe(true);
    expect(ground.isWater(-8.6, 8)).toBe(true);
  });

  it('lässt eine Insel entstehen, wenn man den Grund anhebt, und holt das Wasser beim Absenken zurück', () => {
    const { ground, sculpt } = createScene();
    paint(ground, 'lake', 3.8, [[11, 6]]);
    sculpt('raise', 11, 6, 1.4, 2);
    expect(ground.isWater(11, 6)).toBe(false);
    expect(ground.isWater(13.5, 6)).toBe(true);
    sculpt('lower', 11, 6, 1.4, 2.5);
    expect(ground.isWater(11, 6)).toBe(true);
  });

  it('schüttet Wasser wieder zu, ohne Hügel daneben anzutasten', () => {
    const { ground, sculpt } = createScene();
    sculpt('raise', -10, 8, 2.6, 1);
    const hill = ground.getHeightAt(-10, 8);
    paint(ground, 'river', 1.2, [[4, 10], [14, 4]]);
    paint(ground, 'drain', 3.8, [[-10, 8], [4, 10], [14, 4]]);
    expect(ground.water.hasWater).toBe(false);
    expect(ground.water.encode()).toBe('');
    expect(ground.getHeightAt(-10, 8)).toBe(hill);
    expect(ground.getHeightAt(9, 7)).toBeCloseTo(getNaturalHeight(9, 7), 1);
  });

  it('kommt aus dem Speicher genauso zurück', () => {
    const { ground } = createScene();
    paint(ground, 'lake', 3, [[9, 6], [12, 2]]);
    paint(ground, 'river', 1.2, [[-14, -6], [-9, 8], [8, 9]]);
    const copy = createScene().ground;
    const saved = state(ground) as [string, string];
    copy.loadGround(...saved);
    expect(state(copy)).toEqual(saved);
    expect(saved[1].length).toBeLessThan(3000);
    eachSpot((x, z) => expect(copy.isWater(x, z)).toBe(ground.isWater(x, z)), 0.7);
    copy.loadGround('', '');
    expect(copy.water.hasWater).toBe(false);
    expect(copy.getHeightAt(9, 6)).toBe(getNaturalHeight(9, 6));
  });
});

describe('Fließrichtung', () => {
  const create = (strokes: Array<[WaterTool, number, Point[]]>) => {
    const { ground } = createScene();
    for (const [tool, radius, corners] of strokes) paint(ground, tool, radius, corners);
    /** Strömung an einer Stelle in Richtung (dx, dz): 1 = genau dorthin, -1 = genau dagegen */
    const along = ([x, z]: Point, [dx, dz]: Point): number => {
      const i = Math.round((z + 24) / 0.5) * 97 + Math.round((x + 24) / 0.5);
      const { flows } = ground.water;
      return (flows[i * 2] * dx + flows[i * 2 + 1] * dz) / Math.hypot(dx, dz);
    };
    /** Schwächste Strömung auf einem Weg in dessen Richtung */
    const follow = (path: Point[], margin = 1): number => {
      let weakest = Infinity;
      path.slice(1).forEach((b, k) => {
        const a = path[k];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let d = margin; d <= length - margin; d += 0.5) {
          const at: Point = [a[0] + ((b[0] - a[0]) * d) / length, a[1] + ((b[1] - a[1]) * d) / length];
          weakest = Math.min(weakest, along(at, [b[0] - a[0], b[1] - a[1]]));
        }
      });
      return weakest;
    };
    return { ground, along, follow };
  };
  const ring = (radius: number, steps = 24, turns = 1): Point[] =>
    Array.from({ length: steps * turns + 1 }, (_, i) => {
      const angle = (i / steps) * Math.PI * 2;
      return [Math.cos(angle) * radius, Math.sin(angle) * radius];
    });

  it('bleibt bei einem einzelnen Strich, wie er gemalt wurde, auch in Kurven', () => {
    const path: Point[] = [[-14, -6], [-10, 4], [0, 9], [10, 8], [14, -2]];
    for (const corners of [path, [...path].reverse()]) {
      expect(create([['river', 1.2, corners]]).follow(corners)).toBeGreaterThan(0.6);
    }
  });

  it('macht aus gegeneinander gemalten Strichen einen Fluss in eine Richtung', () => {
    // Der längere Strich entscheidet
    const apart = create([['river', 1.2, [[-3, 9], [-14, 9]]], ['river', 1.2, [[-3, 9], [3, 9]]]]);
    expect(apart.follow([[2, 9], [-13, 9]])).toBeGreaterThan(0.7);
    const together = create([['river', 1.2, [[-14, 9], [-3, 9]]], ['river', 1.2, [[4, 9], [-3, 9]]]]);
    expect(together.follow([[-13, 9], [3, 9]])).toBeGreaterThan(0.7);
  });

  it('führt immer zum See, egal wie herum gemalt wurde und von wie vielen Seiten', () => {
    const lake: [WaterTool, number, Point[]] = ['lake', 3, [[0, 11]]];
    const left: Point[] = [[-15, 4], [-9, 8], [-3, 11]];
    const right: Point[] = [[15, 4], [9, 8], [3, 11]];
    for (const isReversed of [false, true]) {
      const turn = (p: Point[]): Point[] => (isReversed ? [...p].reverse() : p);
      for (const strokes of [[lake, ['river', 1.2, turn(left)], ['river', 1.2, turn(right)]],
        [['river', 1.2, turn(left)], ['river', 1.2, turn(right)], lake]] as Array<Parameters<typeof create>[0]>) {
        const { follow, ground } = create(strokes);
        expect(follow([[-15, 4], [-9, 8], [-4, 10.5]])).toBeGreaterThan(0.6);
        expect(follow([[15, 4], [9, 8], [4, 10.5]])).toBeGreaterThan(0.6);
        expect(ground.water.getFlowAt(0, 11)).toBe(0);
      }
    }
  });

  it('fließt durch mehrere Seen hindurch in eine Richtung', () => {
    const lakes: Array<[WaterTool, number, Point[]]> = [
      ['lake', 2.4, [[-14, 9]]],
      ['lake', 2.4, [[0, 11]]],
      ['lake', 2.4, [[14, 9]]]
    ];
    const west: Point[] = [[-12, 9], [-2, 11]];
    const east: Point[] = [[2, 11], [12, 9]];
    const check = (a: Point[], b: Point[], radius = 1.2) =>
      create([...lakes, ['river', radius, a], ['river', radius, b]]);
    const back = (p: Point[]): Point[] => [...p].reverse();
    expect(check(west, east).follow([[-11, 9.2], [-3, 10.8]])).toBeGreaterThan(0.7);
    expect(check(west, east).follow([[3, 10.8], [11, 9.2]])).toBeGreaterThan(0.7);
    expect(check(back(west), back(east)).follow([[-3, 10.8], [-11, 9.2]])).toBeGreaterThan(0.7);
    expect(check(back(west), back(east)).follow([[11, 9.2], [3, 10.8]])).toBeGreaterThan(0.7);
    // Beide zur Mitte oder beide von ihr weg: Auch dann gibt es nur eine Richtung
    for (const mixed of [check(west, back(east)), check(back(west), east)]) {
      const first = mixed.along([-7, 10], [10, 2]);
      const second = mixed.along([7, 10], [10, -2]);
      expect(Math.abs(first)).toBeGreaterThan(0.7);
      expect(Math.sign(first)).toBe(Math.sign(second));
    }
  });

  it('fließt in zwei Armen zwischen denselben Seen gleich herum', () => {
    const { along } = create([
      ['lake', 2.4, [[-11, 9]]],
      ['lake', 2.4, [[11, 9]]],
      ['river', 1.2, [[-10, 8], [-4, 5.8], [4, 5.8], [10, 8]]],
      ['river', 1.2, [[10, 10], [4, 14], [-4, 14], [-10, 10]]]
    ]);
    expect(Math.abs(along([0, 5.8], [1, 0]))).toBeGreaterThan(0.7);
    expect(Math.sign(along([0, 5.8], [1, 0]))).toBe(Math.sign(along([0, 14], [1, 0])));
  });

  it('umspült Inseln auf beiden Seiten flussabwärts', () => {
    const { ground, follow, along } = create([
      ['river', 1.9, [[-15, 9], [-5, 9]]],
      ['river', 1, [[-6, 9], [-3, 6.5], [3, 6.5], [6, 9]]],
      ['river', 1, [[6, 9], [3, 12.5], [-3, 12.5], [-6, 9]]],
      ['river', 1.9, [[5, 9], [15, 9]]]
    ]);
    expect(ground.isWater(0, 9.5)).toBe(false);
    expect(follow([[-14, 9], [-6, 9]])).toBeGreaterThan(0.5);
    expect(along([0, 6.5], [1, 0])).toBeGreaterThan(0.7);
    expect(along([0, 12.5], [1, 0])).toBeGreaterThan(0.7);
    expect(follow([[6, 9], [14, 9]])).toBeGreaterThan(0.5);
  });

  it('nimmt Nebenflüsse auf, auch wenn sie vom Hauptfluss weg gemalt wurden und ein See wartet', () => {
    const { follow } = create([
      ['lake', 3, [[13, 8]]],
      ['river', 1.2, [[-15, 8], [11, 8]]],
      ['river', 1.2, [[-4, 8], [-9, 15]]]
    ]);
    expect(follow([[-14, 8], [10, 8]])).toBeGreaterThan(0.4);
    expect(follow([[-9, 15], [-5, 9.4]])).toBeGreaterThan(0.6);
  });

  it('fließt in einem Ring um den Baum überall gleich herum, mit und ohne See', () => {
    for (const isReversed of [false, true]) {
      const path = isReversed ? ring(9).reverse() : ring(9);
      const strokes: Parameters<typeof create>[0] = [['river', 1.2, path]];
      for (const { along } of [create(strokes), create([...strokes, ['lake', 2.6, [[0, 10]]]])]) {
        for (let angle = 0; angle < Math.PI * 2; angle += 0.2) {
          if (Math.abs(angle - Math.PI / 2) < 0.55) continue;
          const tangent: Point = [-Math.sin(angle), Math.cos(angle)];
          const flow = along([Math.cos(angle) * 9, Math.sin(angle) * 9], tangent);
          expect(isReversed ? -flow : flow, `Winkel ${angle.toFixed(1)}`).toBeGreaterThan(0.5);
        }
      }
    }
  });
});

describe('Gespeicherte Gewässer', () => {
  it('speichert Markierungen kurz und verlustfrei', () => {
    const map = new WaterMap();
    expect(map.encode()).toBe('');
    const marks: Array<[number, number]> = [];
    for (let i = 3000; i < 3400; i++) marks.push([i, STILL_WATER]);
    for (let i = 0; i < 40; i++) marks.push([5000 + i, getFlowMark(Math.cos(i), Math.sin(i))]);
    map.writeMarks(marks);
    expect([...decodeWater(map.encode())!]).toEqual([...map.copyMarks()]);
    expect(map.encode().length).toBeLessThan(400);
  });

  it('lehnt unlesbare Texte ab', () => {
    for (const broken of ['', 'abc', '%%%', btoa('\x05\x01'), btoa('\xff\x01'.repeat(60))]) {
      expect(decodeWater(broken)).toBeNull();
      const map = new WaterMap();
      map.writeMarks([[500, STILL_WATER]]);
      map.load(broken);
      expect(map.encode()).toBe('');
    }
  });

  it('kennt jede Fließrichtung', () => {
    for (let angle = -3.1; angle < 3.1; angle += 0.1) {
      const mark = getFlowMark(Math.cos(angle), Math.sin(angle));
      expect(mark).toBeGreaterThan(STILL_WATER);
      expect(mark).toBeLessThanOrEqual(255);
    }
    expect(getFlowMark(1, 0)).toBe(getFlowMark(1, -1e-9));
  });
});

describe('Objekte am Wasser', () => {
  const spotsOf = (data: Record<string, unknown>) =>
    (data.spots ?? [data]) as Array<{ x: number; y: number; z: number }>;
  const onGround = registry.getAll().filter((p) => p.movement === 'ground');
  const stones = onGround.filter((p) => p.category === 'stones').map((p) => p.id);
  const others = onGround.filter((p) => p.category !== 'stones').map((p) => p.id);

  it.each(others)('%s rückt ans Ufer, wenn dort ein See entsteht', (id) => {
    const { ground, objects, place } = createScene();
    const { id: instId } = place(id, 9, 6);
    const follower = new GroundFollower(objects, ground, ground.snapshotShape());
    paint(ground, 'lake', 3, [[9, 6]]);
    follower.preview();
    expect(objects.getById(instId)!.object3D.position.y).toBeGreaterThan(-1.5);
    follower.apply();
    for (const p of spotsOf(objects.getById(instId)!.data)) {
      expect(ground.isWater(p.x, p.z)).toBe(false);
      expect(Math.hypot(p.x - 9, p.z - 6)).toBeLessThan(6);
      expect(Math.abs(p.y - ground.getHeightAt(p.x, p.z))).toBeLessThan(0.35);
    }
  });

  it.each(stones)('%s bleibt als Trittstein liegen und schaut aus dem Wasser', (id) => {
    const { ground, objects, place } = createScene();
    const inst = place(id, 9, 6);
    const follower = new GroundFollower(objects, ground, ground.snapshotShape());
    paint(ground, 'lake', 3, [[9, 6]]);
    follower.apply();
    const { data, object3D } = objects.getById(inst.id)!;
    expect([data.x, data.z]).toEqual([inst.data.x, inst.data.z]);
    object3D.updateWorldMatrix(true, true);
    const top = new THREE.Box3().setFromObject(object3D).max.y;
    expect(top).toBeGreaterThan(WATER_LEVEL + 0.12);
    expect(top).toBeLessThan(WATER_LEVEL + 0.6);
  });

  it('weicht am Ufer Steinen und anderen Tieren aus', () => {
    const { ground, objects, place } = createScene();
    const animals = ['rabbit', 'rabbit', 'badger', 'doe'].map((id, i) => place(id, 9 + i * 0.1, 8));
    for (let x = 6; x <= 12; x += 1.5) place('granite', x, 11);
    const follower = new GroundFollower(objects, ground, ground.snapshotShape());
    paint(ground, 'lake', 3, [[9, 7]]);
    follower.apply();
    const spots = animals.map(({ id }) => objects.getById(id)!.data as { x: number; z: number });
    const rocks = objects.getInstancesByCategory('stones').map((s) => s.data as { x: number; z: number });
    spots.forEach((a, i) => {
      for (const b of [...spots.slice(i + 1), ...rocks]) {
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.45);
      }
    });
  });

  it('setzt neue Tiere und Blumen nicht ins Wasser, Steine schon', () => {
    const { ground, objects, place } = createScene();
    paint(ground, 'lake', 3, [[9, 6]]);
    for (const id of ['rabbit', 'tulip', 'granite']) {
      const inst = place(id, 9, 6);
      settleAshore(objects, ground, inst);
      const spots = spotsOf(objects.getById(inst.id)!.data);
      expect(spots.some((p) => ground.isWater(p.x, p.z)), id).toBe(id === 'granite');
    }
    // Reicht ein gemalter Streifen Blumen nur teilweise ins Wasser, bleibt der Rest, wo er ist
    const dry = { x: 9, z: 12 };
    const hit = (z: number) => ({
      position: new THREE.Vector3(9, ground.getHeightAt(9, z), z),
      normal: new THREE.Vector3(0, 1, 0)
    });
    const row = objects.spawnFromPlacement('tulip', { surfaceHits: [hit(6), hit(7), hit(dry.z)] }, 5)!;
    const before = spotsOf(row.data);
    settleAshore(objects, ground, row);
    const after = spotsOf(objects.getById(row.id)!.data);
    expect(after.length).toBeLessThan(before.length);
    expect(after.every((p) => before.some((q) => q.x === p.x && q.z === p.z))).toBe(true);
  });
});

describe('Wasser malen mit Finger und Maus', () => {
  const draw = ({ editor, onScreen }: ReturnType<typeof createEditor>, corners: Point[]) => {
    // Alle Punkte liegen auf dem Schirm fest, bevor sich der Boden unter dem Finger bewegt
    const path = corners.map(([x, z]) => onScreen(x, z));
    editor.handlePointer('down', path[0]);
    for (const pt of path) {
      editor.handlePointer('move', pt);
      editor.update(1 / 60);
    }
    editor.handlePointer('up', path[path.length - 1]);
  };

  it('legt See und Fluss an, als je einen Schritt', () => {
    const tools = createEditor('lake', 2.4);
    const { ground, brush, commits, messages } = tools;
    draw(tools, [[8, 7]]);
    expect(ground.isWater(8, 7)).toBe(true);
    Object.assign(brush, { tool: 'river', radius: 1.2 });
    draw(tools, [[-8, 8], [-4, 9], [0, 9], [4, 8.5], [8, 8]]);
    for (let x = -7; x <= 8; x++) expect(ground.water.getDistanceAt(x, 8.6)).toBeLessThan(0.6);
    Object.assign(brush, { tool: 'drain', radius: 4 });
    draw(tools, [[8, 7]]);
    expect(ground.isWater(8, 7)).toBe(false);
    expect(commits).toEqual(['lake', 'river', 'drain']);
    expect(messages).toEqual([]);
  });

  it('sagt, warum kein Wasser kommt, und lässt dann alles, wie es war', () => {
    const tools = createEditor('lake', 1.5);
    const { ground, brush, commits, messages } = tools;
    draw(tools, [[0.5, 1]]);
    expect(messages.pop()).toContain('am Baum bleibt es trocken');
    Object.assign(brush, { tool: 'drain' });
    draw(tools, [[8, 7]]);
    expect(messages.pop()).toContain('kein Wasser');
    expect(state(ground)).toEqual(['', '']);
    expect(commits).toEqual([]);

    Object.assign(brush, { tool: 'lake', radius: 3.8 });
    draw(tools, [[8, 7]]);
    const saved = state(ground);
    brush.radius = 1;
    draw(tools, [[8, 7]]);
    expect(messages.pop()).toContain('schon Wasser');
    expect(state(ground)).toEqual(saved);
    expect(commits).toEqual(['lake']);
  });
});

describe('Wasseroberfläche', () => {
  it('kostet ohne Wasser nichts und deckt sonst genau die nassen Stellen ab', () => {
    const { ground } = createScene();
    const surface = new WaterSurface(new THREE.Scene(), ground.water, {
      wind: new WindSystem(),
      snow: { value: 0 },
      sky: {}
    });
    surface.update(0.016);
    expect(surface.mesh.visible).toBe(false);

    paint(ground, 'lake', 3, [[9, 6]]);
    surface.update(0.016);
    expect(surface.mesh.visible).toBe(true);
    const { index, attributes, boundingSphere } = surface.mesh.geometry;
    const count = surface.mesh.geometry.drawRange.count;
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(6 * 400);
    const p = new THREE.Vector3();
    for (let k = 0; k < count; k++) {
      p.fromBufferAttribute(attributes.position as THREE.BufferAttribute, index!.getX(k));
      p.applyMatrix4(surface.mesh.matrixWorld);
      expect(ground.water.getDistanceAt(p.x, p.z)).toBeLessThan(0.8);
      expect(boundingSphere!.containsPoint(p)).toBe(true);
    }
    ground.loadGround('', '');
    surface.update(0.016);
    expect(surface.mesh.visible).toBe(false);
  });
});
