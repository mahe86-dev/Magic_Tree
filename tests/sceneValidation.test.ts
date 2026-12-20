import { describe, expect, it } from 'vitest';
import { parseSerializedScene } from '../src/core/sceneValidation';
import { createDefaultClouds } from '../src/environment/CloudSystem';
import { TerrainMap } from '../src/environment/TerrainMap';
import { STILL_WATER, WaterMap } from '../src/environment/WaterMap';
import { createPresetSketch } from '../src/tree/species';
import { generateTreeFromSketch } from '../src/tree/TreeGenerator';

const validScene = () => ({
  version: 1,
  species: 'willow',
  foliageStyle: 'abstract',
  treeSeed: 99,
  sketch: createPresetSketch('willow'),
  sky: {
    body: 'moon',
    mood: 'moonlit',
    season: 'autumn',
    azimuth: 0.4,
    elevation: 0.8,
    clouds: createDefaultClouds(),
    stormClouds: [],
    mist: [],
    rainbows: [
      { id: 'r1', startAzimuth: -0.5, endAzimuth: 0.5, baseElevation: 0.1, peakElevation: 0.6 }
    ],
    auroras: [{ ...createDefaultClouds()[0], id: 'a1', palette: 'violet' }],
    weather: 'snow'
  },
  windStrength: 0.3,
  soundVolume: 0.5,
  objects: [{ id: 'obj-tulip-1', pluginId: 'tulip', seed: 3, data: { spots: [] } }],
  stonesManaged: true
});

describe('Prüfung gespeicherter Szenen', () => {
  it('übernimmt eine gültige Szene unverändert', () => {
    const scene = validScene();
    expect(parseSerializedScene(JSON.parse(JSON.stringify(scene)))).toEqual(scene);
  });

  it('lehnt fremde oder unlesbare Inhalte ab', () => {
    const foreign = [null, 42, 'text', [], {}, { version: 2 }, { ...validScene(), species: 'palme' }];
    for (const raw of foreign) expect(parseSerializedScene(raw)).toBeNull();
    // Geerbte Objekt-Eigenschaften sind keine Baumarten
    expect(parseSerializedScene({ version: 1, species: 'constructor' })).toBeNull();
  });

  it('ersetzt kaputte Einzelteile, statt die ganze Szene zu verlieren', () => {
    const scene = parseSerializedScene({
      ...validScene(),
      treeSeed: 'abc',
      windStrength: 900,
      soundVolume: null,
      sky: {
        mood: 'lila',
        season: 'karneval',
        weather: 7,
        elevation: null,
        clouds: [{ points: [] }, 'x', { points: [{ azimuth: 1 }, { azimuth: 0, elevation: 0.3 }] }],
        rainbows: [{ startAzimuth: 'links' }]
      },
      objects: [null, { pluginId: 5 }, { pluginId: 'moss' }, { pluginId: 'moss', data: {} }]
    })!;
    expect(scene.treeSeed).toBe(1337);
    expect(scene.windStrength).toBe(1.5);
    expect(scene.soundVolume).toBe(0.15);
    expect(scene.sky).toMatchObject({
      mood: 'day',
      season: 'summer',
      weather: 'none',
      elevation: 0.56,
      clouds: [],
      rainbows: [],
      auroras: []
    });
    expect(scene.objects).toHaveLength(1);
  });

  it('zeigt Szenen aus der Zeit vor den Jahreszeiten weiter im Sommer', () => {
    const old = validScene();
    const { season: _season, ...sky } = old.sky;
    expect(parseSerializedScene({ ...old, sky })!.sky.season).toBe('summer');
  });

  it('übernimmt geformten Boden und lässt unlesbaren weg, ohne die Szene zu verlieren', () => {
    const map = new TerrainMap();
    map.brush('raise', 8, 3, 2.6, 0.5);
    const terrain = map.encode();
    expect(parseSerializedScene({ ...validScene(), terrain })!.terrain).toBe(terrain);
    for (const broken of [undefined, null, 7, '', 'abc', '%%%', terrain.slice(8)]) {
      const scene = parseSerializedScene({ ...validScene(), terrain: broken })!;
      expect('terrain' in scene).toBe(false);
      expect(scene.species).toBe('willow');
    }
  });

  it('übernimmt Gewässer und verwirft unlesbare', () => {
    const map = new WaterMap();
    map.writeMarks([[4000, STILL_WATER]]);
    const water = map.encode();
    expect(parseSerializedScene({ ...validScene(), water })!.water).toBe(water);
    for (const broken of [undefined, null, 7, '', 'abc', '%%%', water.slice(8)]) {
      expect('water' in parseSerializedScene({ ...validScene(), water: broken })!).toBe(false);
    }
  });

  it('begrenzt absurde Skizzen, sodass daraus immer ein Baum wachsen kann', () => {
    const scene = parseSerializedScene({
      ...validScene(),
      species: 'oak',
      sketch: {
        canopyStrokes: [[{ x: 1e12, y: -5 }, { x: 'a' }, { x: -1e12, y: 1e12 }], 'kaputt', [null]],
        trunkStrokes: [[{ x: 0, y: 0 }, { x: 0, y: 0 }]]
      }
    })!;
    const tree = generateTreeFromSketch('oak', scene.sketch!, scene.treeSeed);
    expect(tree.skeleton.segments.length).toBeGreaterThan(0);
    for (const s of tree.skeleton.segments) expect(Number.isFinite(s.end.length())).toBe(true);
    tree.dispose();
  });

  it('behält eine noch nicht erzeugte Skizze getrennt vom angezeigten Baum', () => {
    const draftSketch = { canopyStrokes: [], trunkStrokes: [] };
    const scene = parseSerializedScene({ ...validScene(), draftSketch })!;
    expect(scene.draftSketch).toEqual(draftSketch);
    expect(scene.sketch).toEqual(createPresetSketch('willow'));
  });
});
