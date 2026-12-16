import type { FoliageStyle, Season, TreeSpeciesId, TreeSketchData } from '../tree/types';
import { parseSerializedScene } from './sceneValidation';

export type AppMode = 'view' | 'edit';
export type EditTab = 'tree' | 'objects' | 'sky';
export type TreeBrushMode = 'canopy' | 'trunk';
export type SkyBodyType = 'moon' | 'sun';
export type SkyMood = 'moonlit' | 'twilight' | 'dawn' | 'day';
export type SkyTool = 'celestial' | 'clouds' | 'storm' | 'mist' | 'rainbow' | 'aurora' | 'erase';
export type SkyCategory = 'celestial' | 'season' | 'mood' | 'weather' | 'clouds' | 'effects';
export type AuroraPaletteId = 'emerald' | 'violet' | 'ice' | 'rose';
export type WeatherType = 'none' | 'rain' | 'snow';
export type BaukastenFilterCategory = 'all' | 'animals' | 'mushrooms' | 'plants' | 'stones' | 'magic';

export interface CloudStrokeData {
  id: string;
  points: Array<{ azimuth: number; elevation: number }>;
  seed: number;
}

export interface MistStrokeData {
  id: string;
  points: Array<{ azimuth: number; elevation: number }>;
  seed: number;
}

export interface RainbowData {
  id: string;
  startAzimuth: number;
  endAzimuth: number;
  baseElevation: number;
  peakElevation: number;
}

export interface AuroraStrokeData {
  id: string;
  points: Array<{ azimuth: number; elevation: number }>;
  palette: AuroraPaletteId;
  seed: number;
}

export interface SkyStateData {
  body: SkyBodyType;
  mood: SkyMood;
  season: Season;
  azimuth: number; // Radians around Y axis
  elevation: number; // Radians above horizon (0.08..1.5)
  clouds: CloudStrokeData[];
  stormClouds: CloudStrokeData[];
  mist: MistStrokeData[];
  rainbows: RainbowData[];
  auroras: AuroraStrokeData[];
  weather: WeatherType;
}

export interface SerializedPlacedObject {
  id: string;
  pluginId: string;
  seed: number;
  data: Record<string, unknown>;
}

export interface SerializedScene {
  version: number;
  species: TreeSpeciesId;
  foliageStyle?: FoliageStyle;
  treeSeed: number;
  /** Skizze, aus der der angezeigte Baum gewachsen ist (fehlt sie, gilt die Beispielskizze der Art) */
  sketch?: TreeSketchData;
  /** Begonnene, noch nicht zu einem Baum erzeugte Skizze */
  draftSketch?: TreeSketchData;
  sky: SkyStateData;
  windStrength: number;
  soundVolume?: number;
  objects: SerializedPlacedObject[];
  /** Markiert, dass Default-Steine bereits als Baukasten-Objekte verwaltet werden */
  stonesManaged?: boolean;
}

export interface AppStateSnapshot {
  mode: AppMode;
  editTab: EditTab;
  species: TreeSpeciesId;
  foliageStyle: FoliageStyle;
  treeBrush: TreeBrushMode;
  treeSeed: number;
  objectCategory: BaukastenFilterCategory;
  activeObjectTool: string; // pluginId, 'move' oder 'erase'
  editAngleDeg: number; // 0..360
  skyCategory: SkyCategory;
  skyTool: SkyTool;
  auroraPalette: AuroraPaletteId;
  sky: SkyStateData;
  windStrength: number;
  soundVolume: number;
  objectCount: number;
  activeCategoryCount: number;
  canUndo: boolean;
  canRedo: boolean;
}

type StateListener = (state: AppStateSnapshot) => void;

const STORAGE_KEY = 'magic-tree-scene-v1';
const UNREADABLE_BACKUP_KEY = `${STORAGE_KEY}-unreadable`;

export class AppState {
  private listeners = new Set<StateListener>();

  public mode: AppMode = 'view';
  public editTab: EditTab = 'tree';
  public species: TreeSpeciesId = 'oak';
  public foliageStyle: FoliageStyle = 'realistic';
  public treeBrush: TreeBrushMode = 'canopy';
  public treeSeed = 1337;
  public objectCategory: BaukastenFilterCategory = 'all';
  public activeObjectTool = 'liana';
  public editAngleDeg = 0;
  public skyCategory: SkyCategory = 'celestial';
  public skyTool: SkyTool = 'celestial';
  public auroraPalette: AuroraPaletteId = 'emerald';
  public windStrength = 0.7;
  public soundVolume = 0.15;
  public objectCount = 0;
  public activeCategoryCount = 0;
  public canUndo = false;
  public canRedo = false;

  public sky: SkyStateData = {
    body: 'sun',
    mood: 'day',
    season: 'summer',
    azimuth: -0.45,
    elevation: 0.56,
    clouds: [],
    stormClouds: [],
    mist: [],
    rainbows: [],
    auroras: [],
    weather: 'none'
  };

  public getSnapshot(): AppStateSnapshot {
    return {
      mode: this.mode,
      editTab: this.editTab,
      species: this.species,
      foliageStyle: this.foliageStyle,
      treeBrush: this.treeBrush,
      treeSeed: this.treeSeed,
      objectCategory: this.objectCategory,
      activeObjectTool: this.activeObjectTool,
      editAngleDeg: this.editAngleDeg,
      skyCategory: this.skyCategory,
      skyTool: this.skyTool,
      auroraPalette: this.auroraPalette,
      sky: {
        ...this.sky,
        clouds: this.sky.clouds.map((c) => ({ ...c, points: [...c.points] })),
        stormClouds: this.sky.stormClouds.map((c) => ({ ...c, points: [...c.points] })),
        mist: this.sky.mist.map((m) => ({ ...m, points: [...m.points] })),
        rainbows: this.sky.rainbows.map((r) => ({ ...r })),
        auroras: this.sky.auroras.map((a) => ({ ...a, points: [...a.points] }))
      },
      windStrength: this.windStrength,
      soundVolume: this.soundVolume,
      objectCount: this.objectCount,
      activeCategoryCount: this.activeCategoryCount,
      canUndo: this.canUndo,
      canRedo: this.canRedo
    };
  }

  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => this.listeners.delete(listener);
  }

  public emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  public setMode(mode: AppMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.emit();
  }

  public setEditTab(tab: EditTab): void {
    this.editTab = tab;
    this.emit();
  }

  public setSpecies(species: TreeSpeciesId): void {
    this.species = species;
    this.emit();
  }

  public setFoliageStyle(style: FoliageStyle): void {
    if (this.foliageStyle === style) return;
    this.foliageStyle = style;
    this.emit();
  }

  public setTreeBrush(brush: TreeBrushMode): void {
    this.treeBrush = brush;
    this.emit();
  }

  public setObjectCategory(cat: BaukastenFilterCategory): void {
    this.objectCategory = cat;
    this.emit();
  }

  public setActiveObjectTool(tool: string): void {
    this.activeObjectTool = tool;
    this.emit();
  }

  public setEditAngleDeg(angle: number): void {
    this.editAngleDeg = ((angle % 360) + 360) % 360;
    this.emit();
  }

  public setSkyCategory(cat: SkyCategory): void {
    this.skyCategory = cat;
    this.emit();
  }

  public setSkyTool(tool: SkyTool): void {
    this.skyTool = tool;
    this.emit();
  }

  public setAuroraPalette(palette: AuroraPaletteId): void {
    this.auroraPalette = palette;
    this.emit();
  }

  public setWindStrength(strength: number): void {
    this.windStrength = Math.max(0, Math.min(1.5, strength));
    this.emit();
  }

  public setSoundVolume(volume: number): void {
    this.soundVolume = Math.max(0, Math.min(1, volume));
    this.emit();
  }

  public saveToStorage(scene: SerializedScene): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(scene));
    } catch {
      // Ignorieren, falls Storage voll oder im Private-Mode blockiert
    }
  }

  /** Liefert die gespeicherte Szene; `unreadable` = es gab eine, sie ist aber nicht lesbar. */
  public loadFromStorage(): { scene: SerializedScene | null; unreadable: boolean } {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
    } catch {
      // Storage im Private-Mode blockiert -> wie ein Erststart behandeln
    }
    if (!raw) return { scene: null, unreadable: false };
    try {
      const scene = parseSerializedScene(JSON.parse(raw));
      return { scene, unreadable: scene === null };
    } catch {
      return { scene: null, unreadable: true };
    }
  }

  /** Legt einen nicht ladbaren Speicherstand beiseite, bevor ihn die Startszene überschreibt. */
  public backupUnreadableScene(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) localStorage.setItem(UNREADABLE_BACKUP_KEY, raw);
    } catch {
      // Ohne verfügbaren Storage gibt es nichts zu sichern
    }
  }
}
