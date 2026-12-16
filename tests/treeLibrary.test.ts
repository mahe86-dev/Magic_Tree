import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSky, type SerializedScene } from '../src/core/AppState';
import { loadSoundVolume, MemoryStore, openStorage, saveSoundVolume } from '../src/core/storage';
import { cleanTreeName, MAX_NAME_LENGTH, MAX_TREES, TreeLibrary } from '../src/core/TreeLibrary';
import type { TreeSpeciesId } from '../src/tree/types';
import { formatChangedAt } from '../src/ui/TreeGallery';

const LEGACY_KEY = 'magic-tree-scene-v1';

/** Speicher, der wie der Browser ab einer bestimmten Füllung das Schreiben verweigert */
class LimitedStore extends MemoryStore {
  public maxChars = Infinity;

  public override setItem(key: string, value: string): void {
    let used = key.length + value.length;
    for (let i = 0; i < this.length; i++) {
      const other = this.key(i)!;
      if (other !== key) used += other.length + this.getItem(other)!.length;
    }
    if (used > this.maxChars) throw new Error('QuotaExceededError');
    super.setItem(key, value);
  }

  public get usedChars(): number {
    let used = 0;
    for (let i = 0; i < this.length; i++) {
      used += this.key(i)!.length + this.getItem(this.key(i)!)!.length;
    }
    return used;
  }
}

const makeScene = (species: TreeSpeciesId = 'oak', treeSeed = 1): SerializedScene => ({
  version: 1,
  species,
  treeSeed,
  sky: createDefaultSky(),
  windStrength: 0.7,
  objects: [],
  stonesManaged: true
});

describe('Meine Bäume: Speicherplätze', () => {
  let store: LimitedStore;
  let time: number;
  let library: TreeLibrary;
  const openWindow = () => new TreeLibrary(store, () => ++time);
  const names = () => library.list().map((entry) => entry.name);
  const idOf = (name: string) => library.list().find((entry) => entry.name === name)!.id;

  beforeEach(() => {
    store = new LimitedStore();
    time = 1_000_000;
    library = openWindow();
  });

  it('startet ohne gespeicherte Bäume leer', () => {
    expect(library.openLast()).toEqual({ scene: null, unreadable: false });
    expect(library.activeId).toBeNull();
    expect(library.list()).toEqual([]);
  });

  it('legt den ersten Baum beim Speichern an und öffnet ihn nach einem Neustart wieder', () => {
    expect(library.save(makeScene('birch', 7))).toBe(true);
    expect(names()).toEqual(['Birke']);

    library = openWindow();
    expect(library.openLast().scene).toMatchObject({ species: 'birch', treeSeed: 7 });
    expect(library.activeName).toBe('Birke');
  });

  it('speichert Änderungen nur in den geöffneten Baum', () => {
    library.create(makeScene('oak', 1));
    const oakId = library.activeId!;
    library.create(makeScene('pine', 2));
    library.save(makeScene('pine', 99));

    expect(library.open(oakId)!.treeSeed).toBe(1);
    expect(library.open(idOf('Kiefer'))!.treeSeed).toBe(99);
  });

  it('öffnet beim Neustart den zuletzt geöffneten Baum, nicht den zuletzt geänderten', () => {
    library.create(makeScene('oak'));
    const oakId = library.activeId!;
    library.create(makeScene('pine'));
    library.open(oakId);

    library = openWindow();
    expect(library.openLast().scene!.species).toBe('oak');
    expect(library.activeId).toBe(oakId);
  });

  it('zeigt den zuletzt geänderten Baum zuerst; bloßes Öffnen ändert nichts daran', () => {
    library.create(makeScene('oak'));
    const oakId = library.activeId!;
    library.create(makeScene('pine'));
    library.open(oakId);
    expect(names()).toEqual(['Kiefer', 'Märchen-Eiche']);
    library.save(makeScene('oak'));
    expect(names()).toEqual(['Märchen-Eiche', 'Kiefer']);
  });

  describe('Übernahme der bisherigen Szene', () => {
    it('macht aus ihr den ersten Baum und räumt den alten Eintrag weg', () => {
      store.setItem(LEGACY_KEY, JSON.stringify({ ...makeScene('willow', 42), soundVolume: 0.6 }));
      const { scene, unreadable } = library.openLast();
      expect(scene).toMatchObject({ species: 'willow', treeSeed: 42, soundVolume: 0.6 });
      expect(unreadable).toBe(false);
      expect(names()).toEqual(['Trauerweide']);
      expect(store.getItem(LEGACY_KEY)).toBeNull();

      library = openWindow();
      expect(library.openLast().scene!.treeSeed).toBe(42);
      expect(library.list()).toHaveLength(1);
    });

    it('lässt sie unangetastet, wenn der Platz für den neuen Eintrag fehlt', () => {
      const raw = JSON.stringify(makeScene());
      store.setItem(LEGACY_KEY, raw);
      store.maxChars = store.usedChars + 20;
      library.openLast();
      expect(store.getItem(LEGACY_KEY)).toBe(raw);
    });

    it.each(['{kaputt', '{"version":99}', 'null'])('legt Unlesbares beiseite: %s', (raw) => {
      store.setItem(LEGACY_KEY, raw);
      expect(library.openLast()).toEqual({ scene: null, unreadable: true });
      expect(store.getItem(`${LEGACY_KEY}-unreadable`)).toBe(raw);
      expect(store.getItem(LEGACY_KEY)).toBeNull();
    });
  });

  describe('Namen', () => {
    it('nummeriert gleiche Baumarten durch und füllt Lücken', () => {
      for (let i = 0; i < 3; i++) library.create(makeScene('birch'));
      expect(names().sort()).toEqual(['Birke', 'Birke 2', 'Birke 3']);
      library.remove(idOf('Birke 2'));
      library.create(makeScene('birch'));
      expect(names().sort()).toEqual(['Birke', 'Birke 2', 'Birke 3']);
    });

    it('passt den vorgegebenen Namen an eine neue Baumart an', () => {
      library.create(makeScene('pine'));
      library.create(makeScene('birch'));
      library.create(makeScene('birch'));
      expect(library.activeName).toBe('Birke 2');
      library.save(makeScene('pine'));
      expect(library.activeName).toBe('Kiefer 2');
      library.save(makeScene('birch'));
      expect(library.activeName).toBe('Birke 2');
    });

    it('behält einen selbst vergebenen Namen bei jeder Änderung', () => {
      library.create(makeScene('birch'));
      expect(library.rename(library.activeId!, '  Omas   Garten ')).toBe(true);
      expect(library.activeName).toBe('Omas Garten');
      library.save(makeScene('pine'));
      expect(names()).toEqual(['Omas Garten']);
      library = openWindow();
      library.openLast();
      expect(library.activeName).toBe('Omas Garten');
    });

    it('lässt leere Namen nicht zu und verschiebt den Baum beim Umbenennen nicht', () => {
      library.create(makeScene('oak'));
      const oakId = library.activeId!;
      library.create(makeScene('pine'));
      expect(library.rename(oakId, '   ')).toBe(false);
      expect(library.rename(oakId, 'Alte Eiche')).toBe(true);
      expect(names()).toEqual(['Kiefer', 'Alte Eiche']);
      expect(library.activeName).toBe('Kiefer');
    });

    it('kürzt Eingaben, ohne Emojis zu zerteilen', () => {
      expect(cleanTreeName('🌸'.repeat(50))).toBe('🌸'.repeat(MAX_NAME_LENGTH));
      expect(cleanTreeName('\n Lichtung\tam See ')).toBe('Lichtung am See');
      expect(cleanTreeName(42)).toBeNull();
      expect(cleanTreeName(undefined)).toBeNull();
    });
  });

  describe('Verdoppeln und Löschen', () => {
    beforeEach(() => {
      library.create(makeScene('oak', 5), 'Garten 2026');
      library.setActiveImage('data:bild');
    });

    it('verdoppelt Szene und Bild, geöffnet bleibt das Original', () => {
      const originalId = library.activeId!;
      expect(library.duplicate(originalId)).toBe(true);
      expect(names()).toEqual(['Garten 2026 2', 'Garten 2026']);
      expect(library.activeId).toBe(originalId);
      expect(library.list().map((entry) => entry.image)).toEqual(['data:bild', 'data:bild']);

      library.save(makeScene('oak', 6));
      expect(library.open(idOf('Garten 2026 2'))!.treeSeed).toBe(5);
    });

    it('löscht restlos und holt den Baum unverändert zurück', () => {
      const before = library.list();
      const undo = library.remove(library.activeId!);
      expect(library.list()).toEqual([]);
      expect(library.activeId).toBeNull();
      expect([...Array(store.length).keys()].map((i) => store.key(i))).toEqual(['magic-tree-active']);

      expect(undo()).toBe(true);
      expect(library.list()).toEqual(before);
      expect(library.open(before[0].id)!.treeSeed).toBe(5);
    });

    it('meldet, wenn für das Zurückholen kein Platz mehr ist', () => {
      const undo = library.remove(library.activeId!);
      store.maxChars = store.usedChars + 10;
      expect(undo()).toBe(false);
      expect(library.list()).toEqual([]);
    });
  });

  describe('voller Speicher', () => {
    it('meldet belegte Plätze', () => {
      for (let i = 0; i < MAX_TREES - 1; i++) library.create(makeScene());
      expect(library.isFull).toBe(false);
      library.create(makeScene());
      expect(library.isFull).toBe(true);
    });

    it('lässt bei Platzmangel alles Gespeicherte und den geöffneten Baum, wie sie sind', () => {
      library.create(makeScene('oak', 1));
      const oakId = library.activeId!;
      store.maxChars = store.usedChars + 5;

      expect(library.create(makeScene('pine'))).toBe(false);
      expect(library.duplicate(oakId)).toBe(false);
      expect(library.save({ ...makeScene('oak', 2), sketch: bigSketch })).toBe(false);
      expect(library.activeId).toBe(oakId);
      expect(names()).toEqual(['Märchen-Eiche']);
      expect(library.open(oakId)!.treeSeed).toBe(1);

      store.maxChars = Infinity;
      expect(library.save(makeScene('oak', 2))).toBe(true);
      expect(library.open(oakId)!.treeSeed).toBe(2);
    });
  });

  describe('beschädigte Einträge', () => {
    const breakScene = (id: string) =>
      store.setItem(
        `magic-tree-saved:${id}`,
        JSON.stringify({ name: 'Kaputt', updatedAt: 9_999_999, scene: { version: 99 } })
      );

    it('öffnet stattdessen einen lesbaren Baum und lässt den kaputten stehen', () => {
      library.create(makeScene('pine', 3));
      library.create(makeScene('oak'));
      breakScene(library.activeId!);
      library = openWindow();
      const { scene, unreadable } = library.openLast();
      expect(scene!.treeSeed).toBe(3);
      expect(unreadable).toBe(true);
      expect(names()).toContain('Kaputt');
    });

    it('bleibt beim geöffneten Baum, wenn sich ein anderer nicht öffnen lässt', () => {
      library.create(makeScene('oak'));
      const oakId = library.activeId!;
      library.create(makeScene('pine'));
      breakScene(oakId);
      expect(library.open(oakId)).toBeNull();
      expect(library.open('gibt-es-nicht')).toBeNull();
      expect(library.activeName).toBe('Kiefer');
    });
  });

  it('verträgt zwei offene Fenster, ohne Bäume zu verlieren', () => {
    library.create(makeScene('oak', 1));
    const other = openWindow();
    other.openLast();
    other.create(makeScene('birch', 2));
    library.create(makeScene('pine', 3));
    other.save(makeScene('birch', 20));
    library.save(makeScene('pine', 30));

    expect(names().sort()).toEqual(['Birke', 'Kiefer', 'Märchen-Eiche']);
    expect(library.open(idOf('Birke'))!.treeSeed).toBe(20);
  });
});

const bigSketch = {
  canopyStrokes: [Array.from({ length: 50 }, (_, i) => ({ x: i, y: i }))],
  trunkStrokes: []
};

describe('Browser-Speicher', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('nutzt ihn auch, wenn er voll ist: Die Bäume darin sind ja noch da', () => {
    const full = new LimitedStore();
    full.maxChars = 0;
    vi.stubGlobal('localStorage', full);
    expect(openStorage()).toEqual({ store: full, lasting: true });
  });

  it('läuft bei gesperrtem Speicher bis zum Schließen der Seite weiter', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      }
    });
    const { store, lasting } = openStorage();
    expect(lasting).toBe(false);
    const library = new TreeLibrary(store);
    expect(library.save(makeScene('pine'))).toBe(true);
    expect(library.list()).toHaveLength(1);
  });
});

describe('Lautstärke', () => {
  it('merkt sich auch „stumm“ und übergeht Unsinn', () => {
    const store = new MemoryStore();
    expect(loadSoundVolume(store)).toBeNull();
    saveSoundVolume(store, 0);
    expect(loadSoundVolume(store)).toBe(0);
    store.setItem('magic-tree-sound-volume', 'laut');
    expect(loadSoundVolume(store)).toBeNull();
  });
});

describe('Datum in der Galerie', () => {
  const now = new Date(2026, 0, 1, 8, 0).getTime();
  it.each([
    [new Date(2026, 0, 1, 0, 5), 'Heute, 00:05'],
    [new Date(2025, 11, 31, 23, 59), 'Gestern, 23:59'],
    [new Date(2025, 11, 30, 12, 0), '30. Dezember 2025']
  ])('%s → %s', (date, text) => {
    expect(formatChangedAt(date.getTime(), now)).toBe(text);
  });
});
