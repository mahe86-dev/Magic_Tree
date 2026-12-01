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
});
