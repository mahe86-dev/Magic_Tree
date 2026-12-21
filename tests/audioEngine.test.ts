import { afterEach, describe, expect, it, vi } from 'vitest';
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
      'duck',
      'frog',
      'fish',
      'rabbit',
      'granite'
    ]);
    expect(groups.has('owl')).toBe(true);
    expect(groups.has('sparrow')).toBe(true);
    expect(groups.has('squirrel')).toBe(true);
    expect(groups.has('deer')).toBe(true);
    expect(groups.has('mole')).toBe(true);
    expect(groups.has('badger')).toBe(true);
    expect(groups.has('duck')).toBe(true);
    expect(groups.has('frog')).toBe(true);
    expect(groups.size).toBe(8);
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

/** Minimaler AudioContext: merkt sich nur, ob er läuft. */
class FakeAudioContext {
  public state = 'suspended';
  public currentTime = 0;
  public sampleRate = 100;
  public destination = {};

  constructor() {
    // Jeder create…-Aufruf liefert einen Knoten, dessen Eigenschaften beliebig benutzt werden dürfen
    return new Proxy(this, {
      get: (target, key) =>
        key in target
          ? (target as unknown as Record<PropertyKey, unknown>)[key]
          : key === 'createBuffer'
            ? (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) })
            : () => createAudioNode()
    });
  }

  public async resume(): Promise<void> {
    this.state = 'running';
  }

  public async suspend(): Promise<void> {
    this.state = 'suspended';
  }

  public async close(): Promise<void> {
    this.state = 'closed';
  }
}

function createAudioNode(): Record<string, unknown> {
  const param = { value: 0, setValueAtTime() {}, setTargetAtTime() {} };
  return {
    gain: { ...param },
    frequency: { ...param },
    detune: { ...param },
    Q: { ...param },
    connect() {},
    start() {},
    stop() {}
  };
}

function createEngine() {
  const contexts: FakeAudioContext[] = [];
  vi.stubGlobal('window', {
    AudioContext: class extends FakeAudioContext {
      constructor() {
        super();
        contexts.push(this);
      }
    },
    addEventListener() {},
    removeEventListener() {}
  });
  const engine = new AudioEngine(0.5, './');
  engine.setVolume(0.5);
  return { engine, state: () => contexts[0].state };
}

describe('Geräusche am Wasser', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lädt das Plätschern erst mit dem ersten Fluss und lässt es im Winter weg', async () => {
    const loaded: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      loaded.push(url);
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
    });
    const { engine } = createEngine();
    const scene = { activeAnimalIds: [], mood: 'day', weather: 'none', windStrength: 0.3 } as const;
    engine.syncSceneContext({ ...scene, activeAnimalIds: [] });
    engine.syncSceneContext({ ...scene, activeAnimalIds: [], hasRiver: true, isFrozen: true });
    expect(loaded.filter((url) => url.includes('brook'))).toEqual([]);
    for (let i = 0; i < 3; i++) engine.syncSceneContext({ ...scene, activeAnimalIds: [], hasRiver: true });
    await Promise.resolve();
    expect(loaded.filter((url) => url.includes('brook'))).toHaveLength(1);

    // Springen viele Fische kurz nacheinander, platscht es trotzdem nur ab und zu
    for (let i = 0; i < 5; i++) engine.playOnce('splash');
    expect(loaded.filter((url) => url.includes('splash'))).toHaveLength(1);
    // Ein Biber darf währenddessen klatschen: Jedes Geräusch hat seine eigene Pause
    for (let i = 0; i < 5; i++) engine.playOnce('slap');
    expect(loaded.filter((url) => url.includes('beaver_slap'))).toHaveLength(1);
    expect(loaded.filter((url) => url.includes('beaver_gnaw'))).toEqual([]);
    engine.dispose();
  });
});

describe('Ton im Hintergrund', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('pausiert, solange der Tab verdeckt ist, und spielt danach weiter', () => {
    const { engine, state } = createEngine();
    expect(state()).toBe('running');
    engine.setPaused(true);
    expect(state()).toBe('suspended');
    engine.setVolume(0.8);
    expect(state()).toBe('suspended');
    engine.setPaused(false);
    expect(state()).toBe('running');
  });

  it('bleibt nach der Rückkehr still, wenn der Ton stummgeschaltet ist', () => {
    const { engine, state } = createEngine();
    engine.setVolume(0);
    engine.setPaused(true);
    engine.setPaused(false);
    expect(state()).toBe('suspended');
    engine.setVolume(0.5);
    expect(state()).toBe('running');
  });
});
