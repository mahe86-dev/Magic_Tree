import { describe, expect, it } from 'vitest';
import { FrameGovernor, RESOLUTION_STEPS } from '../src/core/FrameGovernor';

/** Spielt `seconds` lang Bilder ab, deren Dauer vom aktuellen Auflösungsanteil abhängt. */
function play(
  governor: FrameGovernor,
  seconds: number,
  frameMs: (scale: number) => number
): void {
  for (let t = 0; t < seconds * 1000; ) {
    const ms = frameMs(governor.resolutionScale);
    governor.frame(ms);
    t += ms;
  }
}

describe('Automatische Auflösung', () => {
  const create = () => {
    const changes: number[] = [];
    return { changes, governor: new FrameGovernor((scale) => changes.push(scale)) };
  };

  it('lässt flüssige Geräte in voller Schärfe', () => {
    const { governor, changes } = create();
    play(governor, 60, () => 16.7);
    expect(changes).toEqual([]);
  });

  it('senkt die Auflösung, bis es flüssig läuft, und nicht weiter', () => {
    const { governor, changes } = create();
    // Grafikgrenze: Die Zeit je Bild wächst mit der Zahl der Bildpunkte
    play(governor, 60, (scale) => 30 * scale * scale);
    expect(changes).toEqual([0.8]);

    const weak = create();
    play(weak.governor, 60, (scale) => 60 * scale * scale);
    expect(weak.changes).toEqual(RESOLUTION_STEPS.slice(1));
  });

  it('stellt die volle Schärfe wieder her, wenn weniger Auflösung nichts bringt', () => {
    const { governor, changes } = create();
    // z. B. Energiesparmodus mit festen 30 Bildern pro Sekunde
    play(governor, 120, () => 33.3);
    expect(changes).toEqual([0.8, 1]);
  });

  it('reagiert weder auf den Start noch auf einzelne Ruckler oder Pausen', () => {
    const { governor, changes } = create();
    play(governor, 2.9, () => 60);
    play(governor, 10, () => 16.7);
    for (let i = 0; i < 10; i++) {
      play(governor, 0.5, () => 45);
      play(governor, 3, () => 16.7);
      governor.frame(4000);
    }
    expect(changes).toEqual([]);
  });
});
