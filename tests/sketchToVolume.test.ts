import { describe, expect, it } from 'vitest';
import { buildVolumeFromSketch } from '../src/tree/SketchToVolume';
import { createPresetSketch } from '../src/tree/species';

describe('SketchToVolume', () => {
  it('erzeugt aus einer 2D-Silhouette eine konsistente 3D-Hülle innerhalb der Frontprojektion', () => {
    const sketch = createPresetSketch('oak');
    const env = buildVolumeFromSketch(sketch, 0.85);

    expect(env.width).toBeGreaterThan(3);
    expect(env.height).toBeGreaterThan(2);
    expect(env.trunkPath.length).toBeGreaterThanOrEqual(3);
    expect(env.trunkPath[0].y).toBe(0);

    const samples = env.sampleInterior3D(120, 42);
    expect(samples.length).toBe(120);

    // Alle 3D-Stichproben müssen innerhalb der 2D-Frontprojektion und der Z-Hülle liegen
    for (const pt of samples) {
      expect(env.contains2D(pt.x, pt.y)).toBe(true);
      expect(env.contains3D(pt)).toBe(true);
    }
  });

  it('ergänzt automatisch einen Stamm, wenn nur ein Kronen-Umriss gezeichnet wurde', () => {
    const env = buildVolumeFromSketch(
      {
        canopyStrokes: [
          [
            { x: -2, y: 4 },
            { x: 0, y: 7 },
            { x: 2, y: 4 },
            { x: 0, y: 3 },
            { x: -2, y: 4 }
          ]
        ],
        trunkStrokes: []
      },
      0.8
    );

    expect(env.trunkPath.length).toBeGreaterThanOrEqual(4);
    expect(env.trunkPath[0].y).toBe(0);
    expect(env.trunkPath[env.trunkPath.length - 1].y).toBeGreaterThan(2.5);
  });

  it('unterstützt mehrere gezeichnete Stamm- und Hauptast-Linien', () => {
    const env = buildVolumeFromSketch(
      {
        trunkStrokes: [
          [
            { x: 0, y: 0 },
            { x: 0, y: 3.5 }
          ],
          [
            { x: 0, y: 2.6 },
            { x: -2.2, y: 3.4 }
          ],
          [
            { x: 0, y: 2.9 },
            { x: 2.4, y: 3.8 }
          ]
        ],
        canopyStrokes: [
          [
            { x: -3, y: 5 },
            { x: 0, y: 7.5 },
            { x: 3, y: 5 },
            { x: 0, y: 3.2 },
            { x: -3, y: 5 }
          ]
        ]
      },
      0.85
    );

    expect(env.trunkPath.length).toBeGreaterThanOrEqual(4);
    expect(env.guideBranches.length).toBe(2);
    expect(env.guideBranches[0].points.length).toBeGreaterThanOrEqual(3);
    expect(env.guideBranches[1].points.length).toBeGreaterThanOrEqual(3);
  });

  describe('Krone in mehreren Strichen', () => {
    const arc = (fromDeg: number, toDeg: number) =>
      Array.from({ length: 24 }, (_, i) => {
        const a = ((fromDeg + ((toDeg - fromDeg) * i) / 23) * Math.PI) / 180;
        return { x: 3.4 * Math.cos(a), y: 5.7 + 2.5 * Math.sin(a) };
      });
    const build = (...canopyStrokes: ReturnType<typeof arc>[]) =>
      buildVolumeFromSketch({ canopyStrokes, trunkStrokes: [] });
    const filled = (env: ReturnType<typeof build>) => env.halfDepthGrid.filter((d) => d > 0).length;
    const whole = filled(build(arc(0, 360)));

    it.each([
      ['zwei Hälften', [arc(90, 270), arc(-90, 90)]],
      ['drei Bögen in beliebiger Richtung', [arc(0, 120), arc(240, 120), arc(240, 360)]],
      ['sechs kurze Bögen', [0, 60, 120, 180, 240, 300].map((a) => arc(a, a + 60))],
      ['Bögen mit deutlichen Lücken', [arc(110, 250), arc(-70, 70)]]
    ])('füllt %s wie einen geschlossenen Umriss', (_name, strokes) => {
      const env = build(...strokes);
      expect(env.contains2D(0, 5.7)).toBe(true);
      expect(filled(env)).toBeGreaterThan(whole * 0.93);
    });

    it('füllt einen offenen Bogen bis zur Verbindungslinie seiner Enden', () => {
      const env = build(arc(0, 180));
      expect(env.contains2D(0, 6.8)).toBe(true);
      expect(env.contains2D(0, 4.2)).toBe(false);
    });

    it('verbindet weit auseinanderliegende Kronenteile nicht', () => {
      const puff = (cx: number) => arc(0, 360).map((p) => ({ x: cx + p.x * 0.3, y: p.y }));
      const env = build(puff(-4), puff(4));
      expect(env.contains2D(-4, 5.7)).toBe(true);
      expect(env.contains2D(0, 5.7)).toBe(false);
    });
  });
});
