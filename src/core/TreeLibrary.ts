import type { TreeSpeciesId } from '../tree/types';
import type { SerializedScene } from './AppState';
import { parseSerializedScene } from './sceneValidation';
import { tryWrite, type KeyValueStore } from './storage';

export const MAX_TREES = 12;
export const MAX_NAME_LENGTH = 30;

/** Bis Runde 4 gab es nur diese eine Szene */
const LEGACY_SCENE_KEY = 'magic-tree-scene-v1';
const UNREADABLE_BACKUP_KEY = `${LEGACY_SCENE_KEY}-unreadable`;
const TREE_PREFIX = 'magic-tree-saved:';
const IMAGE_PREFIX = 'magic-tree-image:';
const ACTIVE_KEY = 'magic-tree-active';

const DEFAULT_NAMES: Record<TreeSpeciesId, string> = {
  oak: 'Märchen-Eiche',
  willow: 'Trauerweide',
  pine: 'Kiefer',
  birch: 'Birke'
};

/** So liegt ein Baum im Speicher. Das Vorschaubild liegt daneben, damit nicht jede Änderung es neu schreibt. */
interface TreeRecord {
  name: string;
  updatedAt: number;
  scene: unknown;
}

/** Was die Galerie über einen Baum wissen muss */
export interface TreeEntry {
  id: string;
  name: string;
  updatedAt: number;
  image: string | null;
}

interface ActiveTree {
  id: string;
  name: string;
  species: TreeSpeciesId;
}

/** Kürzt einen eingegebenen oder importierten Namen auf ein brauchbares Maß; null = nichts Brauchbares */
export function cleanTreeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const characters = [...raw.replace(/\s+/g, ' ').trim()];
  return characters.slice(0, MAX_NAME_LENGTH).join('').trim() || null;
}

/** „Birke 2“ → „Birke“; Jahreszahlen wie in „Garten 2026“ bleiben stehen */
const withoutNumber = (name: string): string => name.replace(/ \d{1,2}$/, '');

/**
 * Alle gespeicherten Bäume. Jeder Baum hat einen eigenen Eintrag im Browser-Speicher, und die Liste
 * wird immer frisch gelesen: So können sich zwei offene Fenster nicht gegenseitig Bäume wegnehmen.
 */
export class TreeLibrary {
  private active: ActiveTree | null = null;

  constructor(
    private readonly store: KeyValueStore,
    private readonly now: () => number = Date.now
  ) {}

  public get activeId(): string | null {
    return this.active?.id ?? null;
  }

  public get activeName(): string {
    return this.active?.name ?? '';
  }

  public get isFull(): boolean {
    return this.getIds().length >= MAX_TREES;
  }

  /** Beim Start: öffnet den zuletzt benutzten Baum. `unreadable` = es gab einen, er ist aber nicht lesbar. */
  public openLast(): { scene: SerializedScene | null; unreadable: boolean } {
    let unreadable = !this.adoptLegacyScene();
    const lastId = this.store.getItem(ACTIVE_KEY);
    const ids = this.list().map((entry) => entry.id);
    if (lastId && ids.includes(lastId)) ids.unshift(lastId);
    for (const id of ids) {
      const scene = this.open(id);
      if (scene) return { scene, unreadable };
      unreadable = true;
    }
    return { scene: null, unreadable };
  }

  /** Alle Bäume, der zuletzt geänderte zuerst */
  public list(): TreeEntry[] {
    const entries: TreeEntry[] = [];
    for (const id of this.getIds()) {
      const record = this.read(id);
      if (!record) continue;
      const { name, updatedAt } = record;
      entries.push({ id, name, updatedAt, image: this.store.getItem(IMAGE_PREFIX + id) });
    }
    return entries.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** Macht einen Baum zum geöffneten; null = nicht lesbar, dann bleibt der bisherige geöffnet. */
  public open(id: string): SerializedScene | null {
    const record = this.read(id);
    const scene = record && parseSerializedScene(record.scene);
    if (!scene) return null;
    this.activate({ id, name: record.name, species: scene.species });
    return scene;
  }

  /** Legt einen neuen Baum an und öffnet ihn. false = kein Speicherplatz, der bisherige bleibt geöffnet. */
  public create(scene: SerializedScene, name = DEFAULT_NAMES[scene.species]): boolean {
    const id = this.createId();
    const uniqueName = this.makeUnique(name);
    if (!this.write(id, { name: uniqueName, updatedAt: this.now(), scene })) return false;
    this.activate({ id, name: uniqueName, species: scene.species });
    return true;
  }

  /** Speichert den geöffneten Baum. false = kein Speicherplatz, der letzte gespeicherte Stand bleibt. */
  public save(scene: SerializedScene): boolean {
    if (!this.active) return this.create(scene);
    const { id, species } = this.active;
    let { name } = this.active;
    // Ein selbst vergebener Name bleibt; aus einer unbenannten „Birke“ wird beim Artwechsel „Kiefer“
    if (species !== scene.species && withoutNumber(name) === DEFAULT_NAMES[species]) {
      name = this.makeUnique(DEFAULT_NAMES[scene.species]);
    }
    if (!this.write(id, { name, updatedAt: this.now(), scene })) return false;
    this.active = { id, name, species: scene.species };
    return true;
  }

  public setActiveImage(dataUrl: string): void {
    if (this.active) tryWrite(this.store, IMAGE_PREFIX + this.active.id, dataUrl);
  }

  public rename(id: string, rawName: string): boolean {
    const record = this.read(id);
    const name = cleanTreeName(rawName);
    if (!record || !name || !this.write(id, { ...record, name })) return false;
    if (this.active?.id === id) this.active = { ...this.active, name };
    return true;
  }

  /** Legt eine Kopie an; geöffnet bleibt der bisherige Baum. false = kein Speicherplatz */
  public duplicate(id: string): boolean {
    const record = this.read(id);
    if (!record) return false;
    const copyId = this.createId();
    const copy = { ...record, name: this.makeUnique(record.name), updatedAt: this.now() };
    if (!this.write(copyId, copy)) return false;
    const image = this.store.getItem(IMAGE_PREFIX + id);
    if (image) tryWrite(this.store, IMAGE_PREFIX + copyId, image);
    return true;
  }

  /** Löscht einen Baum und liefert eine Funktion, die ihn unverändert zurückholt (false = kein Speicherplatz). */
  public remove(id: string): () => boolean {
    const raw = this.store.getItem(TREE_PREFIX + id);
    const image = this.store.getItem(IMAGE_PREFIX + id);
    this.store.removeItem(TREE_PREFIX + id);
    this.store.removeItem(IMAGE_PREFIX + id);
    if (this.active?.id === id) this.active = null;
    return () => {
      if (raw === null || !tryWrite(this.store, TREE_PREFIX + id, raw)) return false;
      if (image) tryWrite(this.store, IMAGE_PREFIX + id, image);
      return true;
    };
  }

  /**
   * Übernimmt die Szene aus der Zeit mit nur einem Speicherplatz. false = sie ist nicht lesbar;
   * dann wird sie beiseitegelegt, statt sie zu löschen.
   */
  private adoptLegacyScene(): boolean {
    const raw = this.store.getItem(LEGACY_SCENE_KEY);
    if (raw === null) return true;
    let scene: SerializedScene | null = null;
    try {
      scene = parseSerializedScene(JSON.parse(raw));
    } catch {
      // Kein gültiges JSON
    }
    // Den alten Eintrag erst entfernen, wenn der neue sicher geschrieben ist
    const isSafe = scene ? this.create(scene) : tryWrite(this.store, UNREADABLE_BACKUP_KEY, raw);
    if (isSafe) this.store.removeItem(LEGACY_SCENE_KEY);
    return scene !== null;
  }

  private activate(tree: ActiveTree): void {
    this.active = tree;
    tryWrite(this.store, ACTIVE_KEY, tree.id);
  }

  private getIds(): string[] {
    const ids: string[] = [];
    for (let i = 0; i < this.store.length; i++) {
      const key = this.store.key(i);
      if (key?.startsWith(TREE_PREFIX)) ids.push(key.slice(TREE_PREFIX.length));
    }
    return ids;
  }

  private createId(): string {
    const random = Math.floor(Math.random() * 0xffffff).toString(36);
    return `${this.now().toString(36)}-${random}`;
  }

  private read(id: string): TreeRecord | null {
    try {
      const record = JSON.parse(this.store.getItem(TREE_PREFIX + id) ?? 'null');
      if (typeof record?.name !== 'string' || typeof record.updatedAt !== 'number') return null;
      return record;
    } catch {
      return null;
    }
  }

  private write(id: string, record: TreeRecord): boolean {
    return tryWrite(this.store, TREE_PREFIX + id, JSON.stringify(record));
  }

  /** Hängt die erste freie Nummer an, falls es den Namen schon gibt: „Birke“, „Birke 2“, „Birke 3“ … */
  private makeUnique(name: string): string {
    const taken = new Set(this.list().map((entry) => entry.name));
    if (!taken.has(name)) return name;
    const base = withoutNumber(name);
    let number = 2;
    while (taken.has(`${base} ${number}`)) number++;
    return `${base} ${number}`;
  }
}
