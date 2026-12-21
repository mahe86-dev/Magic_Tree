import { describe, expect, it } from 'vitest';
import { PanGate } from '../src/core/PanGate';

/** Zwei Finger bewegen sich in kleinen Schritten; liefert, nach wie vielen Schritten das Schieben beginnt */
function drag(gate: PanGate, moves: [number, number][], steps = 30): number | null {
  for (let i = 1; i <= steps; i++) {
    moves.forEach(([dx, dy], id) => gate.move(id, id * 100 + (dx * i) / steps, 200 + (dy * i) / steps));
    if (gate.isPanning) return i;
  }
  return null;
}

function createGate(): PanGate {
  const gate = new PanGate();
  gate.down(0, 0, 200);
  gate.down(1, 100, 200);
  return gate;
}

describe('Schieben und Zoomen mit zwei Fingern', () => {
  it('schiebt, sobald beide Finger gemeinsam wandern', () => {
    expect(drag(createGate(), [[90, 0], [90, 0]])).toBeLessThan(8);
    expect(drag(createGate(), [[0, -90], [0, -90]])).toBeLessThan(8);
  });

  it('verrutscht beim Zoomen nicht, auch wenn nur ein Finger zieht', () => {
    expect(drag(createGate(), [[-120, 0], [120, 0]])).toBeNull();
    expect(drag(createGate(), [[0, 0], [250, 0]])).toBeNull();
    expect(drag(createGate(), [[40, 0], [-40, 0]])).toBeNull();
    // Zitternde Finger
    expect(drag(createGate(), [[6, -5], [8, 7]])).toBeNull();
  });

  it('geht ohne Absetzen vom Zoomen ins Schieben über', () => {
    const gate = createGate();
    expect(drag(gate, [[0, 0], [200, 0]])).toBeNull();
    for (let i = 1; i <= 60 && !gate.isPanning; i++) {
      gate.move(0, 0, 200 + i);
      gate.move(1, 300, 200 + i);
    }
    expect(gate.isPanning).toBe(true);
  });

  it('fängt nach dem Absetzen neu an und reagiert nie auf einen einzelnen Finger', () => {
    const gate = createGate();
    drag(gate, [[90, 0], [90, 0]]);
    gate.up(1);
    expect(gate.isPanning).toBe(false);
    for (let i = 0; i < 40; i++) gate.move(0, i * 5, 200);
    expect(gate.isPanning).toBe(false);
  });
});
