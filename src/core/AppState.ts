import type { GroundTool } from '../environment/GroundClearing';
import type { FoliageStyle, Season, TreeSpeciesId, TreeSketchData } from '../tree/types';

export type AppMode = 'view' | 'edit';
export type EditTab = 'tree' | 'objects' | 'terrain' | 'sky';
export type TreeBrushMode = 'canopy' | 'trunk';
export type TerrainBrushSize = 'small' | 'medium' | 'large';
export type SkyBodyType = 'moon' | 'sun';
export type SkyMood = 'moonlit' | 'twilight' | 'dawn' | 'day';
export type SkyTool = 'celestial' | 'clouds' | 'storm' | 'mist' | 'rainbow' | 'aurora' | 'erase';
export type SkyCategory = 'celestial' | 'season' | 'mood' | 'weather' | 'clouds' | 'effects';
export type AuroraPaletteId = 'emerald' | 'violet' | 'ice' | 'rose';
export type WeatherType = 'none' | 'rain' | 'snow';
export type BaukastenFilterCategory =
  | 'all'
  | 'animals'
  | 'water'
  | 'mushrooms'
  | 'plants'
  | 'stones'
  | 'magic';
/** Kameraausschnitt im Baukasten: ganzer Baum, nah am Stamm oder schräg von oben */
export type ObjectView = 'tree' | 'trunk' | 'terrain';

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
  /** Nur noch in älteren Szenen; inzwischen gilt die Lautstärke für das ganze Gerät */
  soundVolume?: number;
  objects: SerializedPlacedObject[];
  /** Geformter Boden (siehe `TerrainMap.encode`); fehlt er, ist die Lichtung noch unverändert */
  terrain?: string;
  /** Gemalte Seen und Flüsse (siehe `WaterMap.encode`); ihr Bett gehört zu `terrain` */
  water?: string;
  /** Markiert, dass Default-Steine bereits als Baukasten-Objekte verwaltet werden */
  stonesManaged?: boolean;
}

export interface AppStateSnapshot {
  treeName: string;
  mode: AppMode;
  editTab: EditTab;
  species: TreeSpeciesId;
  foliageStyle: FoliageStyle;
  treeBrush: TreeBrushMode;
  treeSeed: number;
  objectCategory: BaukastenFilterCategory;
  activeObjectTool: string; // pluginId, 'move' oder 'erase'
  objectView: ObjectView;
  editAngleDeg: number; // 0..360
  terrainTool: GroundTool;
  terrainBrushSize: TerrainBrushSize;
  /** Wurde der Boden geformt oder ein Gewässer gemalt? */
  hasTerrain: boolean;
  /** Gibt es einen See oder Fluss, in den Enten & Co. einziehen können? */
  hasWater: boolean;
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

/** Klarer Sommertag ohne Wolken und Effekte */
export function createDefaultSky(): SkyStateData {
  return {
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
}

export class AppState {
  private listeners = new Set<StateListener>();

  public treeName = '';
  public mode: AppMode = 'view';
  public editTab: EditTab = 'tree';
  public species: TreeSpeciesId = 'oak';
  public foliageStyle: FoliageStyle = 'realistic';
  public treeBrush: TreeBrushMode = 'canopy';
  public treeSeed = 1337;
  public objectCategory: BaukastenFilterCategory = 'all';
  public activeObjectTool = 'liana';
  public objectView: ObjectView = 'tree';
  public editAngleDeg = 0;
  public terrainTool: GroundTool = 'raise';
  public terrainBrushSize: TerrainBrushSize = 'medium';
  public hasTerrain = false;
  public hasWater = false;
  public skyCategory: SkyCategory = 'celestial';
  public skyTool: SkyTool = 'celestial';
  public auroraPalette: AuroraPaletteId = 'emerald';
  public windStrength = 0.7;
  public soundVolume = 0.15;
  public objectCount = 0;
  public activeCategoryCount = 0;
  public canUndo = false;
  public canRedo = false;

  public sky: SkyStateData = createDefaultSky();

  public getSnapshot(): AppStateSnapshot {
    return {
      treeName: this.treeName,
      mode: this.mode,
      editTab: this.editTab,
      species: this.species,
      foliageStyle: this.foliageStyle,
      treeBrush: this.treeBrush,
      treeSeed: this.treeSeed,
      objectCategory: this.objectCategory,
      activeObjectTool: this.activeObjectTool,
      objectView: this.objectView,
      editAngleDeg: this.editAngleDeg,
      terrainTool: this.terrainTool,
      terrainBrushSize: this.terrainBrushSize,
      hasTerrain: this.hasTerrain,
      hasWater: this.hasWater,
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

  public setEditAngleDeg(angle: number): void {
    this.editAngleDeg = ((angle % 360) + 360) % 360;
    this.emit();
  }

  public setTerrainTool(tool: GroundTool): void {
    this.terrainTool = tool;
    this.emit();
  }

  public setTerrainBrushSize(size: TerrainBrushSize): void {
    this.terrainBrushSize = size;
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
}
