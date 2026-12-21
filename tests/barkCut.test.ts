import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BarkCutter, BarkRelief, type BarkOpening } from '../src/tree/barkCut';

const OPENING: BarkOpening = { matrix: new THREE.Matrix4().makeTranslation(0, 0, 1), radius: 0.3, back: -0.4, front: 0.4 };

/** Fläche aller gezeichneten Dreiecke */
function getArea({ index, attributes: { position }, drawRange }: THREE.BufferGeometry): number {
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let area = 0;
  for (let i = 0; i < Math.min(index!.count, drawRange.count); i += 3) {
    a.fromBufferAttribute(position, index!.getX(i));
    b.fromBufferAttribute(position, index!.getX(i + 1)).sub(a);
    c.fromBufferAttribute(position, index!.getX(i + 2)).sub(a);
    area += b.cross(c).length() / 2;
  }
  return area;
}

const createWall = (): THREE.Mesh => new THREE.Mesh(new THREE.PlaneGeometry(2, 2, 3, 3).translate(0, 0, 1));
/** Vieleck mit 24 Seiten, das den Kreis umschließt */
const HOLE = 24 * 0.3 * 0.3 * Math.tan(Math.PI / 24);

describe('Öffnungen in der Rinde', () => {
  it('schneidet genau das Loch heraus und stellt die Rinde danach wieder her', () => {
    const mesh = createWall();
    const whole = mesh.geometry;
    const cutter = new BarkCutter(mesh);
    cutter.update([OPENING]);
    expect(getArea(mesh.geometry)).toBeCloseTo(4 - HOLE, 5);

    // Zwei Löcher, die sich ein Dreieck teilen
    const second = { ...OPENING, matrix: new THREE.Matrix4().makeTranslation(0.62, 0, 1) };
    cutter.update([OPENING, second]);
    expect(getArea(mesh.geometry)).toBeCloseTo(4 - 2 * HOLE, 5);
    // Beim Zurückschieben schließt sich das alte Loch wieder
    cutter.update([second]);
    expect(getArea(mesh.geometry)).toBeCloseTo(4 - HOLE, 5);

    cutter.update([]);
    expect(mesh.geometry).toBe(whole);
    expect(getArea(whole)).toBeCloseTo(4, 5);
  });

  it('lässt Rinde hinter und weit vor der Öffnung stehen', () => {
    for (const z of [-0.5, 0.5]) {
      const mesh = createWall();
      const cutter = new BarkCutter(mesh);
      cutter.update([{ ...OPENING, matrix: new THREE.Matrix4().makeTranslation(0, 0, 1 + z) }]);
      expect(getArea(mesh.geometry)).toBeCloseTo(4, 5);
    }
  });

  it('rechnet nur neu, wenn sich etwas ändert, und behält Farbe und Richtung der Rinde', () => {
    const mesh = createWall();
    const cutter = new BarkCutter(mesh);
    cutter.update([OPENING]);
    const { version } = mesh.geometry.index!;
    cutter.update([{ ...OPENING, matrix: OPENING.matrix.clone() }]);
    expect(mesh.geometry.index!.version).toBe(version);
    const { position, normal, uv } = mesh.geometry.attributes;
    for (let i = 0; i < mesh.geometry.drawRange.count; i++) {
      const v = mesh.geometry.index!.getX(i);
      expect(normal.getZ(v)).toBeCloseTo(1, 5);
      expect(uv.getX(v)).toBeCloseTo((position.getX(v) + 1) / 2, 5);
      expect(uv.getY(v)).toBeCloseTo((position.getY(v) + 1) / 2, 5);
    }
  });

  it('lässt sich weiter antippen, als wäre das Loch nicht da', () => {
    const mesh = createWall();
    new BarkCutter(mesh).update([OPENING]);
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
    expect(ray.intersectObject(mesh)[0].distance).toBeCloseTo(4, 5);
  });

  it('misst, wie weit die Rinde vorsteht', () => {
    const relief = new BarkRelief(createWall().geometry, new THREE.Matrix4().makeTranslation(0, 0, -0.8), 1, -1, 1);
    expect(relief.getHeight(0.21, -0.33)).toBeCloseTo(0.2, 5);
    expect(relief.getHeight(1.4, 0)).toBeNull();
    // Schräger Ast, der bis weit vor die Öffnung reicht: Nur sein nahes Ende zählt
    const branch = new THREE.PlaneGeometry(2, 2).rotateY(-Math.PI / 4);
    const near = new BarkRelief(branch, new THREE.Matrix4(), 1, -1, 0.3);
    expect(near.getHeight(0.2, 0)).toBeCloseTo(0.2, 5);
    expect(near.getHeight(0.5, 0)).toBeNull();
  });
});
