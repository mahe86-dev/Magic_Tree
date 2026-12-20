import type { FoliageStyle, TreeSketchData, TreeSpeciesId } from '../tree/types';
import type { EditTab, SerializedPlacedObject, SkyStateData } from './AppState';

/** So viele Schritte lassen sich zurücknehmen; ältere fallen weg. */
export const HISTORY_LIMIT = 50;

/** Alles, was „Rückgängig“ wiederherstellt. Wind, Ton und Blickwinkel gehören bewusst nicht dazu. */
export interface SceneSnapshot {
  species: TreeSpeciesId;
  foliageStyle: FoliageStyle;
  treeSeed: number;
  /** Skizze des sichtbaren Baums */
  treeSketch: TreeSketchData;
  /** Skizze im Zeichen-Editor; dasselbe Objekt wie `treeSketch`, solange nichts Neues gezeichnet wurde */
  draftSketch: TreeSketchData;
  sky: SkyStateData;
  objects: SerializedPlacedObject[];
  /** Geformter Boden (siehe `TerrainMap.encode`) */
  terrain: string;
  /** Seen und Flüsse (siehe `WaterMap.encode`) */
  water: string;
}

/** Beschreibt einen Schritt so, wie er nach „Wiederholen“ bzw. „Rückgängig“ gemeldet wird. */
export interface HistoryStep {
  /** Bereich, in dem die Änderung zu sehen ist; null = ganze Szene */
  area: EditTab | null;
  /** z. B. „Eule hinzugefügt“ */
  done: string;
  /** z. B. „Eule entfernt“ */
  undone: string;
}

const isSame = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Gemeinsamer Verlauf für Baum, Objekte, Gelände und Himmel auf Basis ganzer Schnappschüsse.
 * Kennt die 3D-Szene nicht: Er liefert nur den Stand, der wiederhergestellt werden soll.
 */
export class SceneHistory {
  private past: Array<{ step: HistoryStep; before: SceneSnapshot }> = [];
  private future: Array<{ step: HistoryStep; after: SceneSnapshot }> = [];

  constructor(
    private present: SceneSnapshot,
    private readonly limit = HISTORY_LIMIT
  ) {}

  public get canUndo(): boolean {
    return this.past.length > 0;
  }

  public get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Beginnt von vorn: Die Schritte eines anderen Baums dürfen diesen nicht verändern. */
  public reset(present: SceneSnapshot): void {
    this.past = [];
    this.future = [];
    this.present = present;
  }

  /** Merkt sich den Stand nach einer Aktion. false = es hat sich nichts geändert, kein neuer Schritt. */
  public record(step: HistoryStep, after: SceneSnapshot): boolean {
    if (isSame(this.present, after)) return false;
    this.past.push({ step, before: this.present });
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    this.present = after;
    return true;
  }

  public undo(): { step: HistoryStep; target: SceneSnapshot } | null {
    const entry = this.past.pop();
    if (!entry) return null;
    this.future.push({ step: entry.step, after: this.present });
    this.present = entry.before;
    return { step: entry.step, target: entry.before };
  }

  public redo(): { step: HistoryStep; target: SceneSnapshot } | null {
    const entry = this.future.pop();
    if (!entry) return null;
    this.past.push({ step: entry.step, before: this.present });
    this.present = entry.after;
    return { step: entry.step, target: entry.after };
  }
}

/** Kopiert die Listen, damit spätere Änderungen am Himmel keinen Schnappschuss verändern. */
export function copySky(sky: SkyStateData): SkyStateData {
  return {
    ...sky,
    clouds: [...sky.clouds],
    stormClouds: [...sky.stormClouds],
    mist: [...sky.mist],
    rainbows: [...sky.rainbows],
    auroras: [...sky.auroras]
  };
}

export interface SceneDiff {
  tree: boolean;
  objects: boolean;
  /** Form des Bodens oder Gewässer */
  terrain: boolean;
  sky: boolean;
  clouds: boolean;
  stormClouds: boolean;
  mist: boolean;
  rainbows: boolean;
  auroras: boolean;
}

/** Ermittelt, was beim Wechsel zwischen zwei Ständen wirklich neu aufgebaut werden muss. */
export function diffScenes(from: SceneSnapshot, to: SceneSnapshot): SceneDiff {
  return {
    tree:
      from.species !== to.species ||
      from.foliageStyle !== to.foliageStyle ||
      from.treeSeed !== to.treeSeed ||
      !isSame(from.treeSketch, to.treeSketch),
    objects: !isSame(from.objects, to.objects),
    terrain: from.terrain !== to.terrain || from.water !== to.water,
    sky: !isSame(from.sky, to.sky),
    clouds: !isSame(from.sky.clouds, to.sky.clouds),
    stormClouds: !isSame(from.sky.stormClouds, to.sky.stormClouds),
    mist: !isSame(from.sky.mist, to.sky.mist),
    rainbows: !isSame(from.sky.rainbows, to.sky.rainbows),
    auroras: !isSame(from.sky.auroras, to.sky.auroras)
  };
}

/** Benennt Entferntes für die Meldung: „Eule“, „3 × Tulpe“ oder „5 Elemente“ */
export function describeRemoved(names: string[]): string {
  if (names.length === 1) return names[0];
  return names.every((name) => name === names[0])
    ? `${names.length} × ${names[0]}`
    : `${names.length} Elemente`;
}

/** Strg+Z, Strg+Y und Strg+Umschalt+Z (am Mac mit Cmd) */
export function getHistoryShortcut(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>
): 'undo' | 'redo' | null {
  // Strg+Alt ist auf deutschen Tastaturen AltGr und damit ein normales Zeichen
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const key = e.key.toLowerCase();
  if (key === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (key === 'y') return 'redo';
  return null;
}
