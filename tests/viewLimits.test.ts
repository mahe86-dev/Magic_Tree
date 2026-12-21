import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getCenteredPosition, getMinDistance, isViewShifted, limitView, TREE_CENTER } from '../src/core/viewLimits';

const flat = (): number => 0;
const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

describe('Grenzen der Kamera', () => {
  it('lässt den normalen Blick in Ruhe', () => {
    const [position, target] = [v(3.5, 5.4, 16.5), v(4, 1, -3)];
    expect(limitView(position, target, flat)).toBe(false);
    expect(position).toEqual(v(3.5, 5.4, 16.5));
    expect(target).toEqual(v(4, 1, -3));
  });

  it.each([
    ['zur Seite', v(30, 2, 0)],
    ['in den Himmel', v(0, 40, 0)],
    ['unter die Erde', v(3, -8, 2)]
  ])('hält den Blickpunkt über der Wiese: %s', (_, target) => {
    const position = target.clone().add(v(0, 3, 6));
    expect(limitView(position, target, flat)).toBe(true);
    expect(Math.hypot(target.x, target.z)).toBeLessThanOrEqual(20.001);
    expect(target.y).toBeGreaterThan(0);
    expect(target.y).toBeLessThanOrEqual(11);
    // Der Blick kippt am Rand nicht
    const offset = position.clone().sub(target);
    expect(offset.distanceTo(v(0, 3, 6))).toBeLessThan(1e-6);
    // Ein zweiter Durchgang ändert nichts mehr, sonst würde das Bild am Rand zittern
    expect(limitView(position, target, flat)).toBe(false);
  });

  it('holt die Kamera an den Rand der Wiese zurück, ohne die Blickrichtung zu ändern', () => {
    const target = v(18, 2, 0);
    const position = v(50, 12, 9);
    const direction = position.clone().sub(target).normalize();
    limitView(position, target, flat);
    expect(Math.hypot(position.x, position.z)).toBeCloseTo(38, 5);
    expect(position.clone().sub(target).normalize().distanceTo(direction)).toBeLessThan(1e-6);
    expect(position.x).toBeGreaterThan(target.x);
  });

  it('bleibt auch über Hügeln und Mulden über dem Boden', () => {
    const hills = (x: number): number => (x > 5 ? 2.5 : -2);
    const [position, target] = [v(9, -1, 0), v(0, -5, 0)];
    limitView(position, target, hills);
    expect(target.y).toBeGreaterThan(-2);
    expect(target.y).toBeLessThan(-1);
    expect(position.y).toBeCloseTo(3.08, 5);
  });
});

describe('Heranzoomen', () => {
  it('endet an der Baummitte vor dem Laub und geht verschoben ganz nah heran', () => {
    expect(getMinDistance(v(0, 4.2, 17), TREE_CENTER)).toBe(6.5);
    expect(getMinDistance(v(0, 1, 17), v(0, 1, 1))).toBe(2);
  });

  it('springt nicht zurück, wenn man aus der Nähe wieder auf die Mitte schiebt', () => {
    expect(getMinDistance(v(0, 4.2, 3), TREE_CENTER)).toBeCloseTo(3, 5);
  });
});

describe('Zurück zur Baummitte', () => {
  it('erkennt einen verschobenen Blick', () => {
    expect(isViewShifted(TREE_CENTER.clone())).toBe(false);
    expect(isViewShifted(TREE_CENTER.clone().add(v(0.05, 0, 0.05)))).toBe(false);
    expect(isViewShifted(TREE_CENTER.clone().add(v(0, -1, 0)))).toBe(true);
  });

  it('behält die Blickrichtung und zeigt den ganzen Baum', () => {
    const target = v(6, 1, 2);
    for (const distance of [2, 30]) {
      const offset = v(1, 0.4, 2).setLength(distance);
      const centered = getCenteredPosition(target.clone().add(offset), target, 17).sub(TREE_CENTER);
      expect(centered.length()).toBeCloseTo(Math.max(17, distance), 5);
      expect(centered.angleTo(offset)).toBeLessThan(1e-6);
    }
    expect(target).toEqual(v(6, 1, 2));
  });
});
