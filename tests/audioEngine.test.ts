import { describe, expect, it } from 'vitest';
import { AudioEngine, resolveActiveAnimalSoundGroups } from '../src/audio/AudioEngine';

describe('AudioEngine & asset-abhängige Waldgeräusche', () => {
  it('ordnet platzierte Tiere exakt den passenden Sound-Gruppen zu', () => {
    expect(Array.from(resolveActiveAnimalSoundGroups([]))).toEqual([]);

    const groups = resolveActiveAnimalSoundGroups([
      'owl',
      'sparrow',
      'squirrel',
      'stag',
      'doe',
      'fawn',
      'mole',
      'badger',
      'rabbit',
      'granite'
    ]);
    expect(groups.has('owl')).toBe(true);
    expect(groups.has('sparrow')).toBe(true);
    expect(groups.has('squirrel')).toBe(true);
    expect(groups.has('deer')).toBe(true);
    expect(groups.has('mole')).toBe(true);
    expect(groups.has('badger')).toBe(true);
    expect(groups.size).toBe(6);
  });

  it('begrenzt Lautstärke sauber auf 0..1 und läuft im stummen & aktiven Zustand fehlerfrei', () => {
    const engine = new AudioEngine(0.15, './');
    expect(engine.getVolume()).toBeCloseTo(0.15, 3);

    engine.setVolume(2.0);
    expect(engine.getVolume()).toBe(1);

    engine.setVolume(-0.4);
    expect(engine.getVolume()).toBe(0);

    engine.syncSceneContext({
      activeAnimalIds: ['owl', 'sparrow', 'mole'],
      mood: 'day',
      weather: 'rain',
      windStrength: 0.8
    });
    for (let i = 0; i < 20; i++) {
      engine.update(0.1, i * 0.1);
    }

    engine.setVolume(0.7);
    expect(engine.getVolume()).toBeCloseTo(0.7, 3);
    engine.dispose();
  });
});
