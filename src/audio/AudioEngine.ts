import type { SkyMood, WeatherType } from '../core/AppState';
import type { MovementSound } from '../objects/types';

export type AnimalSoundGroup =
  | 'owl'
  | 'sparrow'
  | 'squirrel'
  | 'deer'
  | 'mole'
  | 'badger'
  | 'duck'
  | 'frog';

export interface AudioSceneContext {
  /** Alle aktuell in der Szene vorhandenen Tier-Plugin-IDs (z. B. ['owl', 'sparrow', 'stag']) */
  activeAnimalIds: string[];
  mood: SkyMood;
  weather: WeatherType;
  windStrength: number;
  hasStormClouds?: boolean;
  /** Fließt irgendwo ein Bach oder Fluss? */
  hasRiver?: boolean;
  /** Zugefroren: kein Plätschern, und die Frösche schlafen */
  isFrozen?: boolean;
}

interface AnimalSoundSpec {
  files: string[];
  /** Grund-Abstand in Sekunden (min, max) zwischen vereinzelten Rufen */
  interval: [number, number];
  /** Relative Lautstärke (0..1) */
  gain: number;
  /** Anteil an Wald-Hall (0..1) */
  reverbSend: number;
  /** Tageszeit-Faktor (nachts/tagsüber) */
  nightBoost?: number;
  dayBoost?: number;
}

interface MovementSoundSpec {
  files: string[];
  gain: number;
  reverbSend: number;
  /** Ein Aufschlag kommt ohne Einblenden */
  fadeIn: number;
  /** So lange bleibt es danach mindestens still, auch wenn sich viele Tiere bewegen (Sekunden) */
  pause: number;
}

const MOVEMENT_SOUND_SPECS: Record<MovementSound, MovementSoundSpec> = {
  splash: {
    files: ['audio/fish_splash_1.mp3', 'audio/fish_splash_2.mp3'],
    gain: 0.2,
    reverbSend: 0.14,
    fadeIn: 0.004,
    pause: 5
  },
  slap: {
    files: ['audio/beaver_slap_1.mp3', 'audio/beaver_slap_2.mp3'],
    gain: 0.3,
    reverbSend: 0.24,
    fadeIn: 0.004,
    pause: 6
  },
  gnaw: {
    files: ['audio/beaver_gnaw_1.mp3', 'audio/beaver_gnaw_2.mp3'],
    gain: 0.2,
    reverbSend: 0.12,
    fadeIn: 0.05,
    pause: 20
  }
};
const BROOK_FILE = 'audio/brook_loop.mp3';
/**
 * Das Plätschern wiederholt sich nach dieser Zeit. Die Datei läuft etwas länger weiter, damit die
 * Schleife nicht genau an ihrem Anfang beginnen muss: Dort fügt MP3 eine kurze Stille ein.
 */
const BROOK_LOOP_SECONDS = 14;
const BROOK_LOOP_START = 0.25;
const BROOK_GAIN = 0.09;

const THUNDER_SOUND_FILES = ['audio/thunder_distant_1.mp3', 'audio/thunder_distant_2.mp3'];

const ANIMAL_SOUND_SPECS: Record<AnimalSoundGroup, AnimalSoundSpec> = {
  owl: {
    files: ['audio/owl_hoot_1.mp3', 'audio/owl_hoot_2.mp3'],
    interval: [14, 27],
    gain: 0.42,
    reverbSend: 0.48,
    nightBoost: 0.8,
    dayBoost: 1.35
  },
  sparrow: {
    files: ['audio/sparrow_chirp_1.mp3', 'audio/sparrow_chirp_2.mp3'],
    interval: [9, 19],
    gain: 0.36,
    reverbSend: 0.34,
    dayBoost: 0.85,
    nightBoost: 1.9
  },
  squirrel: {
    files: ['audio/squirrel_chatter_1.mp3'],
    interval: [18, 34],
    gain: 0.3,
    reverbSend: 0.25
  },
  deer: {
    files: ['audio/deer_call_1.mp3'],
    interval: [24, 42],
    gain: 0.3,
    reverbSend: 0.42
  },
  mole: {
    files: ['audio/mole_dig_1.mp3'],
    interval: [22, 38],
    gain: 0.28,
    reverbSend: 0.16
  },
  badger: {
    files: ['audio/badger_sniff_1.mp3'],
    interval: [22, 38],
    gain: 0.28,
    reverbSend: 0.16
  },
  duck: {
    files: ['audio/duck_quack_1.mp3', 'audio/duck_quack_2.mp3'],
    interval: [16, 32],
    gain: 0.26,
    reverbSend: 0.3,
    nightBoost: 2.2
  },
  frog: {
    files: ['audio/frog_croak_1.mp3', 'audio/frog_croak_2.mp3'],
    interval: [13, 26],
    gain: 0.26,
    reverbSend: 0.32,
    nightBoost: 0.6,
    dayBoost: 1.3
  }
};

// Harmonische Frequenzen (Hz) für die mystische, beruhigende Märchen-Melodie
const DAY_SCALE_HZ = [
  293.66, // D4
  329.63, // E4
  369.99, // F#4
  440.0,  // A4
  493.88, // B4
  587.33, // D5
  659.25, // E5
  739.99, // F#5
  880.0   // A5
];

const NIGHT_SCALE_HZ = [
  293.66, // D4
  349.23, // F4
  392.0,  // G4
  440.0,  // A4
  523.25, // C5
  587.33, // D5
  659.25, // E5
  698.46, // F5
  880.0   // A5
];

const DAY_CHORDS_HZ: number[][] = [
  [146.83, 220.0, 293.66, 369.99], // Dmaj
  [196.0, 246.94, 293.66, 369.99], // Gmaj7
  [123.47, 220.0, 293.66, 369.99], // Bm9
  [164.81, 220.0, 293.66, 329.63]  // Asus/Em7
];

const NIGHT_CHORDS_HZ: number[][] = [
  [146.83, 220.0, 261.63, 349.23], // Dm7
  [116.54, 174.61, 220.0, 293.66], // Bbmaj7
  [130.81, 196.0, 261.63, 329.63], // Cmaj
  [110.0, 164.81, 220.0, 261.63]   // Am7
];

/**
 * Wandelt platzierte Tier-Plugin-IDs in aktive Sound-Gruppen um.
 */
export function resolveActiveAnimalSoundGroups(pluginIds: string[]): Set<AnimalSoundGroup> {
  const groups = new Set<AnimalSoundGroup>();
  for (const id of pluginIds) {
    if (id === 'owl') groups.add('owl');
    else if (id === 'sparrow') groups.add('sparrow');
    else if (id === 'squirrel') groups.add('squirrel');
    else if (id === 'stag' || id === 'doe' || id === 'fawn') groups.add('deer');
    else if (id === 'mole') groups.add('mole');
    else if (id === 'badger') groups.add('badger');
    else if (id === 'duck') groups.add('duck');
    else if (id === 'frog') groups.add('frog');
  }
  return groups;
}

/**
 * Erzeugt die komplette Märchenbaum-Klangwelt:
 * - Mystische, beruhigende prozedurale Harfen-/Celesta- & Pad-Melodie (Web Audio API)
 * - Dezenter dynamischer Wind & Regen passend zu Wetter & Windstärke
 * - Vereinzelte, asset-abhängige Tiergeräusche (lokal per Stable Audio erzeugt)
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbGain: GainNode | null = null;

  // Kontinuierliche Natur-Schichten (Wind & Regen)
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private brookGain: GainNode | null = null;

  // Mystischer Pad-Akkord
  private padOscs: OscillatorNode[] = [];
  private padFilter: BiquadFilterNode | null = null;
  private padGain: GainNode | null = null;

  private volume = 0.15;
  private unlocked = false;
  private paused = false;
  private disposed = false;
  private baseUrl: string;

  private sceneState: AudioSceneContext = {
    activeAnimalIds: [],
    mood: 'day',
    weather: 'none',
    windStrength: 0.55
  };
  private activeGroups = new Set<AnimalSoundGroup>();

  // Scheduler-Status
  private melodyTimer = 1.2;
  private melodyNoteIndex = 3;
  private phraseNotesLeft = 4;
  private chordTimer = 9.0;
  private chordIndex = 0;

  private animalTimers = new Map<AnimalSoundGroup, number>();
  private globalSfxCooldown = 3.5;
  private readonly movementCooldowns = new Map<MovementSound, number>();

  // Geladene SFX-AudioBuffer (lazy-loaded & gecacht)
  private readonly bufferCache = new Map<string, AudioBuffer | null>();
  private readonly loadingPromises = new Map<string, Promise<AudioBuffer | null>>();

  constructor(initialVolume = 0.15, baseUrl = './') {
    this.volume = Math.max(0, Math.min(1, initialVolume));
    this.baseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    this.attachAutoUnlock();
  }

  public getVolume(): number {
    return this.volume;
  }

  public setVolume(nextVolume: number): void {
    const clamped = Math.max(0, Math.min(1, nextVolume));
    this.volume = clamped;

    if (clamped > 0.005) {
      this.ensureAudioContext();
      this.resumeContext();
    }

    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      // Sanfte Lautstärkekurve (quadratisch für feine Regelbarkeit im leisen Bereich)
      const shaped = clamped <= 0.005 ? 0 : Math.pow(clamped, 1.35) * 0.78;
      this.masterGain.gain.setTargetAtTime(shaped, now, 0.08);
    }
  }

  /** Hält alle Klänge an, z. B. solange der Tab im Hintergrund oder die App minimiert ist. */
  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) {
      this.resumeContext();
    } else if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {});
    }
  }

  private resumeContext(): void {
    if (!this.ctx || this.paused || this.volume <= 0.005) return;
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
  }

  public syncSceneContext(next: AudioSceneContext): void {
    this.sceneState = {
      activeAnimalIds: [...next.activeAnimalIds],
      mood: next.mood,
      weather: next.weather,
      windStrength: next.windStrength,
      hasStormClouds: next.hasStormClouds ?? false,
      hasRiver: next.hasRiver ?? false,
      isFrozen: next.isFrozen ?? false
    };

    if (this.sceneState.hasStormClouds && this.ctx) {
      for (const file of THUNDER_SOUND_FILES) {
        void this.loadAudioBuffer(file);
      }
    }

    const nextGroups = resolveActiveAnimalSoundGroups(next.activeAnimalIds);
    // Im Winter schlafen die Frösche
    if (next.isFrozen) nextGroups.delete('frog');

    // Neue Tiergruppen erhalten einen sanften ersten Timer + Buffer-Vorladen
    for (const group of nextGroups) {
      if (!this.activeGroups.has(group)) {
        const spec = ANIMAL_SOUND_SPECS[group];
        this.animalTimers.set(group, this.randBetween(3.5, Math.min(11, spec.interval[0])));
        if (this.ctx) {
          this.preloadGroupBuffers(group);
        }
      }
    }
    // Entfernte Tiergruppen abmelden
    for (const oldGroup of this.activeGroups) {
      if (!nextGroups.has(oldGroup)) {
        this.animalTimers.delete(oldGroup);
      }
    }
    this.activeGroups = nextGroups;
    this.updateAmbientBeds();
  }

  public update(dt: number, elapsed: number): void {
    if (this.disposed || this.volume <= 0.005) return;
    if (!this.ctx || this.ctx.state !== 'running') return;

    const safeDt = Math.min(dt, 0.1);

    // 1. Sanfte Filter-Atmung für Wind & Pad
    if (this.padFilter) {
      const isNight = this.isNightMood();
      const baseCut = isNight ? 360 : 520;
      const cut = baseCut + Math.sin(elapsed * 0.22) * 120;
      this.padFilter.frequency.setTargetAtTime(cut, this.ctx.currentTime, 0.25);
    }
    if (this.windFilter) {
      const windCut = 260 + this.sceneState.windStrength * 240 + Math.sin(elapsed * 0.45) * 90;
      this.windFilter.frequency.setTargetAtTime(windCut, this.ctx.currentTime, 0.25);
    }

    // 2. Harmoniewechsel der mystischen Pad-Akkorde
    this.chordTimer -= safeDt;
    if (this.chordTimer <= 0) {
      this.chordTimer = this.randBetween(9.5, 14.5);
      this.chordIndex = (this.chordIndex + 1) % 4;
      this.applyCurrentPadChord();
    }

    // 3. Mystische, beruhigende Harfen-/Celesta-Melodie
    this.melodyTimer -= safeDt;
    if (this.melodyTimer <= 0) {
      this.triggerMelodyNote();
      this.phraseNotesLeft--;
      if (this.phraseNotesLeft <= 0) {
        // Beruhigende Atempause zwischen den Melodie-Phrasen
        this.phraseNotesLeft = 3 + Math.floor(Math.random() * 4);
        this.melodyTimer = this.randBetween(3.8, 6.2);
      } else {
        this.melodyTimer = this.randBetween(1.45, 2.75);
      }
    }

    // 4. Vereinzelte, asset-abhängige Tiergeräusche
    this.globalSfxCooldown = Math.max(0, this.globalSfxCooldown - safeDt);
    for (const [id, left] of this.movementCooldowns) this.movementCooldowns.set(id, left - safeDt);
    for (const group of this.activeGroups) {
      const prev = this.animalTimers.get(group) ?? 10;
      const next = prev - safeDt;
      if (next <= 0) {
        if (this.globalSfxCooldown <= 0) {
          this.triggerAnimalSound(group);
          this.globalSfxCooldown = this.randBetween(4.5, 7.5);
          this.animalTimers.set(group, this.nextAnimalInterval(group));
        } else {
          // Kurz warten, damit nie zwei Tierlaute gleichzeitig übereinanderliegen
          this.animalTimers.set(group, this.randBetween(2.0, 4.5));
        }
      } else {
        this.animalTimers.set(group, next);
      }
    }
  }

  /** Spielt ein kurzes Geräusch, das zu einer Bewegung in der Szene gehört */
  public playOnce(id: MovementSound): void {
    if ((this.movementCooldowns.get(id) ?? 0) > 0 || this.volume <= 0.005) return;
    if (!this.ctx || this.ctx.state !== 'running') return;
    const spec = MOVEMENT_SOUND_SPECS[id];
    this.movementCooldowns.set(id, spec.pause);
    const file = spec.files[Math.floor(Math.random() * spec.files.length)];
    const cached = this.bufferCache.get(file);
    if (cached) this.playBuffer(cached, spec);
    // Zu spät nachgeladen passt es nicht mehr zur Bewegung: Dann erst beim nächsten Mal
    else void this.loadAudioBuffer(file);
  }

  public dispose(): void {
    this.disposed = true;
    for (const osc of this.padOscs) {
      try {
        osc.stop();
      } catch {
        // Ignorieren
      }
    }
    this.padOscs = [];
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }

  private attachAutoUnlock(): void {
    if (typeof window === 'undefined') return;
    const onFirstGesture = () => {
      if (this.disposed) return;
      this.unlocked = true;
      if (this.volume > 0.005) {
        this.ensureAudioContext();
        this.resumeContext();
      }
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
      window.removeEventListener('touchstart', onFirstGesture);
    };
    window.addEventListener('pointerdown', onFirstGesture, { passive: true });
    window.addEventListener('keydown', onFirstGesture, { passive: true });
    window.addEventListener('touchstart', onFirstGesture, { passive: true });
  }

  private ensureAudioContext(): void {
    if (this.ctx || typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Master-Gain
    const master = ctx.createGain();
    const shaped = this.volume <= 0.005 ? 0 : Math.pow(this.volume, 1.35) * 0.78;
    master.gain.setValueAtTime(shaped, ctx.currentTime);
    master.connect(ctx.destination);
    this.masterGain = master;

    // Sanfter Märchenwald-Hall (prozedurales Stereo-Impulsantwort-Reverb)
    const reverb = ctx.createConvolver();
    reverb.buffer = this.createWoodlandImpulse(ctx, 3.1, 2.7);
    const reverbGain = ctx.createGain();
    reverbGain.gain.value = 0.42;
    reverb.connect(reverbGain);
    reverbGain.connect(master);
    this.reverbNode = reverb;
    this.reverbGain = reverbGain;

    // Musik-Bus & SFX-Bus
    const musicBus = ctx.createGain();
    musicBus.gain.value = 0.82;
    musicBus.connect(master);
    musicBus.connect(reverb);
    this.musicBus = musicBus;

    const sfxBus = ctx.createGain();
    sfxBus.gain.value = 0.92;
    sfxBus.connect(master);
    this.sfxBus = sfxBus;

    // Mystisches Pad & Natur-Grundrauschen aufbauen
    this.initMysticalPad(ctx, musicBus);
    this.initAmbientNoiseBeds(ctx, master);
    this.updateAmbientBeds();

    // Aktive Tier-Sounds & ggf. Gewitter-Donner vorladen
    for (const group of this.activeGroups) {
      this.preloadGroupBuffers(group);
    }
    if (this.sceneState.hasStormClouds) {
      for (const file of THUNDER_SOUND_FILES) {
        void this.loadAudioBuffer(file);
      }
    }
  }

  private createWoodlandImpulse(ctx: AudioContext, durationSec: number, decay: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(2, length, sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, decay);
        const white = Math.random() * 2 - 1;
        // Sanfter Tiefpass für warmen, nicht zischenden Wald-Hall
        lp = lp * 0.78 + white * 0.22;
        data[i] = lp * env;
      }
    }
    return buffer;
  }

  private initMysticalPad(ctx: AudioContext, destination: AudioNode): void {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 460;
    filter.Q.value = 0.7;

    const padGain = ctx.createGain();
    // Dauerhafter Flächen-Klang deutlich leiser als die gezupften Klavier-/Harfentöne
    padGain.gain.value = 0.028;

    filter.connect(padGain);
    padGain.connect(destination);

    this.padFilter = filter;
    this.padGain = padGain;

    const chord = this.getCurrentPadChord();
    this.padOscs = chord.map((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.value = freq;
      osc.detune.value = (idx - 1.5) * 4.5;
      osc.connect(filter);
      osc.start();
      return osc;
    });
  }

  private initAmbientNoiseBeds(ctx: AudioContext, destination: AudioNode): void {
    // 4-Sekunden-Loop aus weichem rosa Rauschen für Wind & Regen
    const len = ctx.sampleRate * 4;
    const noiseBuf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const out = noiseBuf.getChannelData(ch);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.95 * b2 + w * 0.048;
        out[i] = (b0 + b1 + b2 + w * 0.015) * 0.6;
      }
    }

    // 1. Dezentes Baumwipfel-Windrauschen
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 340;
    windFilter.Q.value = 0.9;

    const windGain = ctx.createGain();
    windGain.gain.value = 0.012;

    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(destination);
    windSrc.start();

    this.windFilter = windFilter;
    this.windGain = windGain;

    // 2. Sanfter Sommerregen auf Blättern (nur bei weather === 'rain')
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = noiseBuf;
    rainSrc.loop = true;

    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'bandpass';
    rainFilter.frequency.value = 1350;
    rainFilter.Q.value = 0.55;

    const rainGain = ctx.createGain();
    rainGain.gain.value = 0;

    rainSrc.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(destination);
    rainSrc.start();

    this.rainGain = rainGain;
  }

  /** Leises Bachplätschern als Dauerschleife; geladen wird es erst, wenn es einen Fluss gibt */
  private startBrook(ctx: AudioContext, destination: AudioNode): void {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(destination);
    this.brookGain = gain;
    void this.loadAudioBuffer(BROOK_FILE).then((buffer) => {
      if (!buffer || this.disposed) return;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.loopStart = BROOK_LOOP_START;
      source.loopEnd = BROOK_LOOP_START + BROOK_LOOP_SECONDS;
      source.connect(gain);
      source.start(0, BROOK_LOOP_START);
    });
  }

  private updateAmbientBeds(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    if (this.windGain) {
      const w = Math.max(0, Math.min(1.4, this.sceneState.windStrength));
      // Sehr dezentes Blätterrauschen, damit Melodie & Tierlaute klar im Vordergrund bleiben
      const targetWind = w * w * 0.032;
      this.windGain.gain.setTargetAtTime(targetWind, now, 0.35);
    }

    if (this.rainGain) {
      const targetRain = this.sceneState.weather === 'rain' ? 0.1 : 0;
      this.rainGain.gain.setTargetAtTime(targetRain, now, 0.6);
    }

    const isFlowing = (this.sceneState.hasRiver && !this.sceneState.isFrozen) ?? false;
    if (isFlowing && !this.brookGain && this.sfxBus) this.startBrook(this.ctx, this.sfxBus);
    this.brookGain?.gain.setTargetAtTime(isFlowing ? BROOK_GAIN : 0, now, 0.9);

    if (this.padOscs.length > 0) {
      this.applyCurrentPadChord();
    }
  }

  private isNightMood(): boolean {
    return this.sceneState.mood === 'moonlit' || this.sceneState.mood === 'twilight';
  }

  private getCurrentPadChord(): number[] {
    const chords = this.isNightMood() ? NIGHT_CHORDS_HZ : DAY_CHORDS_HZ;
    return chords[this.chordIndex % chords.length];
  }

  private applyCurrentPadChord(): void {
    if (!this.ctx || this.padOscs.length === 0) return;
    const chord = this.getCurrentPadChord();
    const now = this.ctx.currentTime;
    for (let i = 0; i < this.padOscs.length; i++) {
      const freq = chord[i % chord.length];
      this.padOscs[i].frequency.setTargetAtTime(freq, now, 1.4);
    }
  }

  /**
   * Spielt eine einzelne sanfte, glockenartig-mystische Harfen-/Celesta-Note
   * entlang der zur Tageszeit passenden Märchen-Tonleiter.
   */
  private triggerMelodyNote(): void {
    if (!this.ctx || !this.musicBus) return;
    const scale = this.isNightMood() ? NIGHT_SCALE_HZ : DAY_SCALE_HZ;

    // Organischer, melodischer Schritt statt zufälliger Sprünge
    const steps = [-2, -1, -1, 0, 1, 1, 2];
    const delta = steps[Math.floor(Math.random() * steps.length)];
    this.melodyNoteIndex = Math.max(0, Math.min(scale.length - 1, this.melodyNoteIndex + delta));
    const freq = scale[this.melodyNoteIndex];

    const now = this.ctx.currentTime;
    const duration = this.randBetween(2.4, 3.6);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.145, now + 0.03);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    // Sanftes Stereo-Panorama für luftige Märchen-Tiefe
    const pan = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
    if (pan) {
      pan.pan.value = this.randBetween(-0.45, 0.45);
      env.connect(pan);
      pan.connect(this.musicBus);
    } else {
      env.connect(this.musicBus);
    }

    // Grundton (warm) + glitzernder Oberton (Celesta-/Harfen-Schimmer)
    const osc1 = this.ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, now);
    osc1.connect(env);
    osc1.start(now);
    osc1.stop(now + duration + 0.05);

    const osc2 = this.ctx.createOscillator();
    const overtoneGain = this.ctx.createGain();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * 2, now);
    overtoneGain.gain.setValueAtTime(0.16, now);
    overtoneGain.gain.exponentialRampToValueAtTime(0.001, now + duration * 0.55);
    osc2.connect(overtoneGain);
    overtoneGain.connect(env);
    osc2.start(now);
    osc2.stop(now + duration * 0.6);
  }

  private nextAnimalInterval(group: AnimalSoundGroup): number {
    const spec = ANIMAL_SOUND_SPECS[group];
    const isNight = this.isNightMood();
    const factor = isNight ? (spec.nightBoost ?? 1) : (spec.dayBoost ?? 1);
    return this.randBetween(spec.interval[0], spec.interval[1]) * factor;
  }

  private preloadGroupBuffers(group: AnimalSoundGroup): void {
    const spec = ANIMAL_SOUND_SPECS[group];
    for (const file of spec.files) {
      void this.loadAudioBuffer(file);
    }
  }

  private async loadAudioBuffer(relPath: string): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    if (this.bufferCache.has(relPath)) {
      return this.bufferCache.get(relPath) ?? null;
    }
    const existing = this.loadingPromises.get(relPath);
    if (existing) return existing;

    const url = `${this.baseUrl}${relPath}`;
    const promise = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) {
          this.bufferCache.set(relPath, null);
          return null;
        }
        const arr = await res.arrayBuffer();
        if (!this.ctx || this.disposed) return null;
        const decoded = await this.ctx.decodeAudioData(arr);
        this.bufferCache.set(relPath, decoded);
        return decoded;
      } catch {
        this.bufferCache.set(relPath, null);
        return null;
      } finally {
        this.loadingPromises.delete(relPath);
      }
    })();

    this.loadingPromises.set(relPath, promise);
    return promise;
  }

  private triggerAnimalSound(group: AnimalSoundGroup): void {
    if (!this.ctx || !this.sfxBus) return;
    const spec = ANIMAL_SOUND_SPECS[group];
    const relPath = spec.files[Math.floor(Math.random() * spec.files.length)];

    const cached = this.bufferCache.get(relPath);
    if (cached) {
      this.playBuffer(cached, spec);
      return;
    }

    // Noch nicht geladen -> nachladen und beim nächsten Zyklus abspielen (oder falls fehlgeschlagen dezenter Synth-Fallback)
    if (this.bufferCache.has(relPath) && cached === null) {
      this.playSynthFallback(group, spec.gain * 0.55);
      return;
    }

    void this.loadAudioBuffer(relPath).then((buf) => {
      if (buf && !this.disposed && this.volume > 0.005 && this.activeGroups.has(group)) {
        this.playBuffer(buf, spec);
      }
    });
  }

  private playBuffer(
    buffer: AudioBuffer,
    spec: Pick<AnimalSoundSpec, 'gain' | 'reverbSend'> & { fadeIn?: number }
  ): void {
    if (!this.ctx || !this.sfxBus) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    // Leichte organische Tonhöhen-Variation, damit kein Ruf identisch klingt
    src.playbackRate.value = this.randBetween(0.95, 1.06);

    // Sanftes Ein- und Ausblenden verhindert jegliche Klicks an Clip-Rändern
    const env = this.ctx.createGain();
    const dur = buffer.duration / src.playbackRate.value;
    const peak = spec.gain * this.randBetween(0.75, 1.05);
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peak, now + Math.min(spec.fadeIn ?? 0.12, dur * 0.15));
    env.gain.setValueAtTime(peak, now + Math.max(0.15, dur - 0.25));
    env.gain.linearRampToValueAtTime(0.0001, now + dur);

    const pan = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
    const outputNode: AudioNode = pan ?? env;
    src.connect(env);
    if (pan) {
      pan.pan.value = this.randBetween(-0.55, 0.55);
      env.connect(pan);
    }

    outputNode.connect(this.sfxBus);
    if (this.reverbNode && spec.reverbSend > 0) {
      const revSend = this.ctx.createGain();
      revSend.gain.value = spec.reverbSend;
      outputNode.connect(revSend);
      revSend.connect(this.reverbNode);
    }

    src.start(now);
    src.stop(now + dur + 0.04);
  }

  /** Sanfter Web-Audio-Fallback, falls eine Audio-Datei offline/im Test nicht geladen werden kann. */
  private playSynthFallback(group: AnimalSoundGroup, gainLevel: number): void {
    if (!this.ctx || !this.sfxBus) return;
    const now = this.ctx.currentTime;

    if (group === 'owl') {
      // Sanftes zweisilbiges Uhu ("huu - huuu")
      for (let i = 0; i < 2; i++) {
        const t0 = now + i * 0.45;
        const osc = this.ctx.createOscillator();
        const env = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(i === 0 ? 410 : 370, t0);
        osc.frequency.exponentialRampToValueAtTime(i === 0 ? 355 : 310, t0 + 0.35);
        env.gain.setValueAtTime(0.0001, t0);
        env.gain.linearRampToValueAtTime(gainLevel * 0.45, t0 + 0.06);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.38);
        osc.connect(env);
        env.connect(this.sfxBus);
        if (this.reverbNode) env.connect(this.reverbNode);
        osc.start(t0);
        osc.stop(t0 + 0.42);
      }
    } else if (group === 'sparrow') {
      // Zwei helle, zarte Spatzen-Zwitscherer
      for (let i = 0; i < 2; i++) {
        const t0 = now + i * 0.18;
        const osc = this.ctx.createOscillator();
        const env = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(3100 + i * 320, t0);
        osc.frequency.exponentialRampToValueAtTime(4200, t0 + 0.055);
        osc.frequency.exponentialRampToValueAtTime(2800, t0 + 0.11);
        env.gain.setValueAtTime(0.0001, t0);
        env.gain.linearRampToValueAtTime(gainLevel * 0.25, t0 + 0.02);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
        osc.connect(env);
        env.connect(this.sfxBus);
        osc.start(t0);
        osc.stop(t0 + 0.14);
      }
    }
  }

  public isUnlocked(): boolean {
    return this.unlocked;
  }

  /**
   * Spielt nach einem fernen Gewitterblitz einen authentischen, per Stable Audio erzeugten
   * Donnerschlag mit realistisch kurzer Schall-Verzögerung (respektiert Lautstärke & Stumm-Regler).
   */
  public triggerDistantThunder(stereoPan = 0): void {
    if (this.disposed || this.volume <= 0.005) return;
    if (!this.ctx || this.ctx.state !== 'running' || !this.sfxBus) return;

    // Kurze natürliche Verzögerung (~0.35–0.85 s) nach dem Blitz
    const delaySec = this.randBetween(0.35, 0.85);
    const relPath = THUNDER_SOUND_FILES[Math.floor(Math.random() * THUNDER_SOUND_FILES.length)];

    const playThunderBuffer = (buffer: AudioBuffer) => {
      if (!this.ctx || !this.sfxBus || this.disposed || this.volume <= 0.005) return;
      const startTime = this.ctx.currentTime + delaySec;

      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = this.randBetween(0.92, 1.05);

      const dur = buffer.duration / src.playbackRate.value;
      const peak = this.randBetween(0.76, 0.96);
      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(peak, startTime + 0.06);
      env.gain.setValueAtTime(peak, startTime + Math.max(0.2, dur - 0.35));
      env.gain.linearRampToValueAtTime(0.0001, startTime + dur);

      const pan = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null;
      const outNode: AudioNode = pan ?? env;
      src.connect(env);
      if (pan) {
        pan.pan.value = Math.max(-0.75, Math.min(0.75, stereoPan));
        env.connect(pan);
      }

      outNode.connect(this.sfxBus);
      if (this.reverbNode) {
        const revSend = this.ctx.createGain();
        revSend.gain.value = 0.45;
        outNode.connect(revSend);
        revSend.connect(this.reverbNode);
      }

      src.start(startTime);
      src.stop(startTime + dur + 0.05);
    };

    const cached = this.bufferCache.get(relPath);
    if (cached) {
      playThunderBuffer(cached);
      return;
    }

    if (this.bufferCache.has(relPath) && cached === null) {
      this.playSynthThunderFallback(stereoPan, delaySec);
      return;
    }

    void this.loadAudioBuffer(relPath).then((buf) => {
      if (buf) {
        playThunderBuffer(buf);
      } else {
        this.playSynthThunderFallback(stereoPan, delaySec);
      }
    });
  }

  private playSynthThunderFallback(stereoPan: number, delaySec: number): void {
    if (!this.ctx || !this.sfxBus || this.disposed || this.volume <= 0.005) return;
    const ctx = this.ctx;
    const startTime = ctx.currentTime + delaySec;
    const duration = this.randBetween(3.2, 4.4);

    const sampleCount = Math.floor(ctx.sampleRate * duration);
    const buf = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < sampleCount; i++) {
      const t = i / sampleCount;
      const white = Math.random() * 2 - 1;
      brown = (brown + 0.045 * white) / 1.045;
      const crack = t < 0.09 ? white * (1 - t / 0.09) * 0.45 : 0;
      const env1 = Math.sin(Math.min(1, t / 0.12) * Math.PI * 0.5) * Math.pow(1 - t, 1.5);
      const rumbleWave = 0.65 + 0.35 * Math.sin(t * Math.PI * 3.8 + 0.5);
      data[i] = (brown * 4.2 + crack) * env1 * rumbleWave;
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, startTime);
    filter.frequency.exponentialRampToValueAtTime(75, startTime + duration);
    filter.Q.value = 0.8;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.82, startTime + 0.1);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    src.connect(filter);
    filter.connect(gain);
    if (pan) {
      pan.pan.value = Math.max(-0.75, Math.min(0.75, stereoPan));
      gain.connect(pan);
      pan.connect(this.sfxBus);
      if (this.reverbNode) pan.connect(this.reverbNode);
    } else {
      gain.connect(this.sfxBus);
      if (this.reverbNode) gain.connect(this.reverbNode);
    }

    src.start(startTime);
    src.stop(startTime + duration + 0.05);
  }

  private randBetween(min: number, max: number): number {
    return min + Math.random() * (max - min);
  }
}
