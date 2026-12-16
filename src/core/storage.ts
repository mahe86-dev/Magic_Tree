/** Der Teil von `localStorage`, den die App braucht */
export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

const SOUND_VOLUME_KEY = 'magic-tree-sound-volume';

/** Hält alles nur im Arbeitsspeicher, also bis zum Schließen der Seite */
export class MemoryStore implements KeyValueStore {
  private readonly values = new Map<string, string>();

  public get length(): number {
    return this.values.size;
  }

  public key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  public getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  public setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  public removeItem(key: string): void {
    this.values.delete(key);
  }
}

/**
 * Liefert den Browser-Speicher; `lasting` = er übersteht das Schließen der Seite. Ist er gesperrt
 * (z. B. durch Datenschutz-Einstellungen), springt der Arbeitsspeicher ein.
 */
export function openStorage(): { store: KeyValueStore; lasting: boolean } {
  try {
    // Nur lesen: Ein voller Speicher ließe einen Schreibtest scheitern, obwohl alle Bäume da sind
    localStorage.getItem(SOUND_VOLUME_KEY);
    return { store: localStorage, lasting: true };
  } catch {
    return { store: new MemoryStore(), lasting: false };
  }
}

/** Schreibt einen Wert; false = der Speicher ist voll. Der bisherige Wert bleibt dann erhalten. */
export function tryWrite(store: KeyValueStore, key: string, value: string): boolean {
  try {
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** Die Lautstärke gehört zum Gerät, nicht zum Baum: Beim Baumwechsel soll sie nicht springen. */
export function loadSoundVolume(store: KeyValueStore): number | null {
  const raw = store.getItem(SOUND_VOLUME_KEY);
  const value = Number(raw);
  return raw !== null && value >= 0 && value <= 1 ? value : null;
}

export function saveSoundVolume(store: KeyValueStore, volume: number): void {
  tryWrite(store, SOUND_VOLUME_KEY, String(volume));
}
