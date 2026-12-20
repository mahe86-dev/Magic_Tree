import { decodeTerrain } from '../environment/TerrainMap';
import { decodeWater } from '../environment/WaterMap';
import { SEASONS } from '../tree/seasons';
import { SPECIES_CONFIGS } from '../tree/species';
import type { Point2D, TreeSketchData, TreeSpeciesId } from '../tree/types';
import type {
  AuroraPaletteId,
  AuroraStrokeData,
  CloudStrokeData,
  RainbowData,
  SerializedPlacedObject,
  SerializedScene,
  SkyMood,
  SkyStateData,
  WeatherType
} from './AppState';

type Dict = Record<string, unknown>;

const MOODS: readonly SkyMood[] = ['moonlit', 'twilight', 'dawn', 'day'];
const WEATHERS: readonly WeatherType[] = ['none', 'rain', 'snow'];
const PALETTES: readonly AuroraPaletteId[] = ['emerald', 'violet', 'ice', 'rose'];

/** Großzügiger Rahmen um die Zeichenfläche; schützt vor Endlos-Rastern durch absurde Koordinaten. */
const SKETCH_LIMIT_X = 20;
const SKETCH_LIMIT_Y = 30;

const isDict = (v: unknown): v is Dict => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const num = (v: unknown, fallback: number): number => (isNum(v) ? v : fallback);
const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;

function readSketch(raw: unknown): TreeSketchData | null {
  if (!isDict(raw)) return null;
  const readStrokes = (v: unknown): Point2D[][] =>
    list(v)
      .map((stroke) =>
        list(stroke)
          .filter((p): p is { x: number; y: number } => isDict(p) && isNum(p.x) && isNum(p.y))
          .map((p) => ({
            x: clamp(p.x, -SKETCH_LIMIT_X, SKETCH_LIMIT_X),
            y: clamp(p.y, 0, SKETCH_LIMIT_Y)
          }))
      )
      .filter((stroke) => stroke.length > 0);
  return {
    canopyStrokes: readStrokes(raw.canopyStrokes),
    trunkStrokes: readStrokes(raw.trunkStrokes)
  };
}

function readSkyStrokes(raw: unknown, prefix: string): CloudStrokeData[] {
  const out: CloudStrokeData[] = [];
  list(raw).forEach((item, i) => {
    if (!isDict(item)) return;
    const points = list(item.points)
      .filter(
        (p): p is { azimuth: number; elevation: number } =>
          isDict(p) && isNum(p.azimuth) && isNum(p.elevation)
      )
      .map((p) => ({ azimuth: p.azimuth, elevation: p.elevation }));
    if (points.length < 2) return;
    out.push({
      id: typeof item.id === 'string' ? item.id : `${prefix}-${i}`,
      points,
      seed: num(item.seed, i + 1)
    });
  });
  return out;
}

function readSky(raw: unknown): SkyStateData {
  const sky = isDict(raw) ? raw : {};
  const rainbows: RainbowData[] = [];
  list(sky.rainbows).forEach((item, i) => {
    if (!isDict(item)) return;
    const { startAzimuth, endAzimuth, baseElevation, peakElevation } = item;
    if (!isNum(startAzimuth) || !isNum(endAzimuth) || !isNum(baseElevation) || !isNum(peakElevation)) {
      return;
    }
    rainbows.push({
      id: typeof item.id === 'string' ? item.id : `rainbow-${i}`,
      startAzimuth,
      endAzimuth,
      baseElevation,
      peakElevation
    });
  });

  const rawAuroras = list(sky.auroras).filter(isDict);
  const auroras: AuroraStrokeData[] = [];
  for (const item of rawAuroras) {
    const [stroke] = readSkyStrokes([item], 'aurora');
    if (stroke) auroras.push({ ...stroke, palette: oneOf(item.palette, PALETTES, 'emerald') });
  }

  return {
    body: oneOf(sky.body, ['moon', 'sun'] as const, 'sun'),
    mood: oneOf(sky.mood, MOODS, 'day'),
    // Ältere Szenen kennen noch keine Jahreszeit: Sie sahen immer nach Sommer aus
    season: oneOf(sky.season, SEASONS, 'summer'),
    azimuth: num(sky.azimuth, -0.45),
    elevation: clamp(num(sky.elevation, 0.56), 0.08, 1.5),
    clouds: readSkyStrokes(sky.clouds, 'cloud'),
    stormClouds: readSkyStrokes(sky.stormClouds, 'storm'),
    mist: readSkyStrokes(sky.mist, 'mist'),
    rainbows,
    auroras,
    weather: oneOf(sky.weather, WEATHERS, 'none')
  };
}

function readObjects(raw: unknown): SerializedPlacedObject[] {
  const out: SerializedPlacedObject[] = [];
  for (const item of list(raw)) {
    if (!isDict(item) || typeof item.pluginId !== 'string' || !isDict(item.data)) continue;
    out.push({
      id: typeof item.id === 'string' ? item.id : '',
      pluginId: item.pluginId,
      seed: num(item.seed, 1),
      data: item.data
    });
  }
  return out;
}

/**
 * Prüft eine gespeicherte oder importierte Szene, BEVOR irgendetwas in der App verändert wird.
 * Fehlende oder kaputte Einzelteile werden durch Standardwerte ersetzt bzw. weggelassen.
 * Liefert null, wenn es sich gar nicht um eine lesbare Magic-Tree-Szene handelt.
 */
export function parseSerializedScene(raw: unknown): SerializedScene | null {
  if (!isDict(raw) || raw.version !== 1) return null;

  const species = raw.species ?? 'oak';
  if (typeof species !== 'string' || !Object.hasOwn(SPECIES_CONFIGS, species)) return null;

  const sketch = readSketch(raw.sketch);
  const draftSketch = readSketch(raw.draftSketch);
  const terrain = typeof raw.terrain === 'string' && decodeTerrain(raw.terrain) ? raw.terrain : null;
  const water = typeof raw.water === 'string' && decodeWater(raw.water) ? raw.water : null;

  return {
    version: 1,
    species: species as TreeSpeciesId,
    foliageStyle: raw.foliageStyle === 'abstract' ? 'abstract' : 'realistic',
    treeSeed: num(raw.treeSeed, 1337),
    ...(sketch ? { sketch } : {}),
    ...(draftSketch ? { draftSketch } : {}),
    sky: readSky(raw.sky),
    windStrength: clamp(num(raw.windStrength, 0.7), 0, 1.5),
    soundVolume: clamp(num(raw.soundVolume, 0.15), 0, 1),
    objects: readObjects(raw.objects),
    ...(terrain ? { terrain } : {}),
    ...(water ? { water } : {}),
    stonesManaged: raw.stonesManaged === true
  };
}
