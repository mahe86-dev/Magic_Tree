import './ui/styles.css';
import * as THREE from 'three';
import { AudioEngine } from './audio/AudioEngine';
import {
  AppState,
  createDefaultSky,
  type AuroraPaletteId,
  type BaukastenFilterCategory,
  type EditTab,
  type ObjectView,
  type SerializedScene,
  type SkyBodyType,
  type SkyCategory,
  type SkyMood,
  type SkyStateData,
  type TerrainBrushSize,
  type WeatherType
} from './core/AppState';
import {
  copySky,
  describeRemoved,
  diffScenes,
  getHistoryShortcut,
  SceneHistory,
  type SceneSnapshot
} from './core/History';
import { SceneManager, type EditView } from './core/SceneManager';
import { parseSerializedScene } from './core/sceneValidation';
import { loadSoundVolume, openStorage, saveSoundVolume } from './core/storage';
import { cleanTreeName, MAX_NAME_LENGTH, MAX_TREES, TreeLibrary } from './core/TreeLibrary';
import { WindSystem } from './core/WindSystem';
import { EditOverlay } from './editor/EditOverlay';
import { ObjectEditor } from './editor/ObjectEditor';
import {
  mapScreenToSkySpherical,
  mapStrokeToLianaPlacement,
  mapStrokeToStoneShape,
  mapStrokeToSurfaceHits,
  mapStrokeToVolumeZone,
  mapTapToBarkHits,
  mapTapToPerchPoint,
  type ScreenPoint
} from './editor/ProjectionMapper';
import {
  getSkyElementPaths,
  pickSkyElements,
  SKY_ELEMENT_LABELS,
  type SkyElementKind
} from './editor/skyEraser';
import { TerrainEditor } from './editor/TerrainEditor';
import { AURORA_SPHERE_RADIUS, AuroraSystem } from './environment/AuroraSystem';
import {
  CELESTIAL_SPHERE_RADIUS,
  CLOUD_SPHERE_RADIUS,
  CloudSystem,
  createDefaultClouds
} from './environment/CloudSystem';
import { GroundClearing, isWaterTool, type GroundTool } from './environment/GroundClearing';
import { MIST_SPHERE_RADIUS, MistSystem } from './environment/MistSystem';
import { RAINBOW_SPHERE_RADIUS, RainbowSystem } from './environment/RainbowSystem';
import { SkySystem } from './environment/SkySystem';
import { ShedLeaves } from './environment/ShedLeaves';
import type { SnowUniform } from './environment/snowShader';
import { StormCloudSystem } from './environment/StormCloudSystem';
import { findGroundContacts } from './environment/TerrainMap';
import { WaterSurface } from './environment/WaterSurface';
import { WeatherSystem } from './environment/WeatherSystem';
import { getShortGrassSpots } from './objects/grassClearance';
import { getPlaceHeight, GroundFollower, settleInPlace } from './objects/groundFollow';
import { readScale } from './objects/objectPose';
import { SceneObjectManager } from './objects/ObjectRegistry';
import { createDefaultObjectRegistry } from './objects/plugins';
import { createDefaultClearingStonePayloads } from './objects/plugins/StonePlugins';
import { getFloatingObstacles, getLodges } from './objects/swimming';
import type { PlacementPayload } from './objects/types';
import { createPresetSketch, SPECIES_CONFIGS, SPECIES_LIST } from './tree/species';
import { generateTreeFromSketch } from './tree/TreeGenerator';
import type {
  FoliageStyle,
  GeneratedTree,
  Season,
  TreeSketchData,
  TreeSpeciesId
} from './tree/types';
import { createFpsDisplay } from './ui/fpsDisplay';
import { HudController } from './ui/HudController';
import { askChoice, askText, isModalOpen } from './ui/modal';
import { ObjectToolbar } from './ui/ObjectToolbar';
import { TreeGallery } from './ui/TreeGallery';

const GROUND_ONLY_PLUGIN_IDS = new Set([
  'bluebell',
  'sunflower',
  'tulip',
  'daisy',
  'rabbit',
  'badger',
  'mole',
  'fawn',
  'doe',
  'stag',
  'duck',
  'beaver',
  'beaver-lodge',
  'frog',
  'fish',
  'dragonfly',
  'water-lily',
  'reed'
]);
const CATEGORY_TOAST_LABELS: Record<BaukastenFilterCategory, string> = {
  all: 'Alle Baukasten-Objekte',
  animals: 'Alle Tiere',
  water: 'Alles am und im Wasser',
  mushrooms: 'Alle Pilze',
  plants: 'Alle Pflanzen',
  stones: 'Alle Steine',
  magic: 'Alle Magie-Effekte'
};
const AREA_LABELS: Record<EditTab, string> = {
  tree: 'Baum',
  objects: 'Baukasten',
  terrain: 'Gelände',
  sky: 'Himmel'
};
const TERRAIN_STEP_LABELS: Record<GroundTool, string> = {
  raise: 'Boden angehoben',
  lower: 'Boden abgesenkt',
  smooth: 'Boden geglättet',
  lake: 'See angelegt',
  river: 'Fluss angelegt',
  drain: 'Wasser entfernt'
};
/** Pinselradius in Metern */
const TERRAIN_BRUSH_RADII: Record<TerrainBrushSize, number> = { small: 1.4, medium: 2.6, large: 4.4 };
/** Halbe Breite eines Flusses in Metern */
const RIVER_RADII: Record<TerrainBrushSize, number> = { small: 0.75, medium: 1.2, large: 1.9 };
const MOOD_LABELS: Record<SkyMood, string> = {
  moonlit: '🌙 Mondnacht',
  dawn: '🌤️ Morgenlicht',
  day: '☀️ Märchen-Tag',
  twilight: '🌅 Dämmerung'
};
const WEATHER_LABELS: Record<WeatherType, string> = {
  none: '✨ Klares Wetter',
  rain: '🌧️ Regen',
  snow: '❄️ Schneefall'
};
const SEASON_LABELS: Record<Season, string> = {
  spring: '🌸 Frühling',
  summer: '🌻 Sommer',
  autumn: '🍂 Herbst',
  winter: '⛄ Winter'
};
const BODY_LABELS: Record<SkyBodyType, string> = { sun: 'Sonne', moon: 'Mond' };
const PORTRAIT_SIZE = 360;
const STORAGE_FULL_MESSAGE = 'Der Speicher ist voll — bitte lösche zuerst einen anderen Baum';

function bootstrap(): void {
  const webglCanvas = document.getElementById('webgl-canvas') as HTMLCanvasElement | null;
  const overlayCanvas = document.getElementById('edit-overlay') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root') as HTMLElement | null;

  if (!webglCanvas || !overlayCanvas || !hudRoot) {
    throw new Error('Erforderliche DOM-Elemente fehlen.');
  }

  const state = new AppState();
  const { store, lasting } = openStorage();
  const library = new TreeLibrary(store);
  const wind = new WindSystem();
  const audioEngine = new AudioEngine(state.soundVolume, './');
  let lastNonZeroVolume = state.soundVolume > 0.04 ? state.soundVolume : 0.15;
  const snowUniform: SnowUniform = { value: 0 };
  const sceneManager = new SceneManager(webglCanvas);
  const skySystem = new SkySystem(sceneManager.scene);
  const cloudSystem = new CloudSystem(sceneManager.scene);
  const stormCloudSystem = new StormCloudSystem(sceneManager.scene, (pan) =>
    audioEngine.triggerDistantThunder(pan)
  );
  const mistSystem = new MistSystem(sceneManager.scene);
  const rainbowSystem = new RainbowSystem(sceneManager.scene);
  const auroraSystem = new AuroraSystem(sceneManager.scene);
  const groundClearing = new GroundClearing(sceneManager.scene, wind, snowUniform);
  const waterSurface = new WaterSurface(sceneManager.scene, groundClearing.water, {
    wind,
    snow: snowUniform,
    sky: skySystem.skyUniforms
  });
  // Regen, Laub und Kamera bleiben über dem Wasser
  const getSurfaceHeight = (x: number, z: number): number => groundClearing.getSurfaceHeightAt(x, z);
  const weatherSystem = new WeatherSystem(sceneManager.scene, getSurfaceHeight);
  const shedLeaves = new ShedLeaves(sceneManager.scene, getSurfaceHeight, groundClearing.water);
  sceneManager.setGroundHeightProvider(getSurfaceHeight);

  let currentTree: GeneratedTree | null = null;
  // Skizze im Zeichen-Editor; weicht vom Baum ab, bis „Baum erzeugen“ getippt wird
  let currentSketch: TreeSketchData = createPresetSketch(state.species);
  // Skizze, aus der der aktuell sichtbare Baum gewachsen ist
  let treeSketch: TreeSketchData = currentSketch;

  const registry = createDefaultObjectRegistry();
  const objectManager = new SceneObjectManager(sceneManager.scene, registry, {
    getSkeleton: () => currentTree?.skeleton ?? null,
    getBark: () => currentTree?.barkGeometry ?? null,
    wind,
    isNight: () => skySystem.isNightLike(),
    snowUniform,
    getGroundHeight: (x, z) => groundClearing.getHeightAt(x, z),
    water: groundClearing,
    playSound: (id) => audioEngine.playOnce(id)
  });

  const spawnDefaultClearingStones = (): void => {
    const defaults = createDefaultClearingStonePayloads((x, z) =>
      groundClearing.getHeightAt(x, z)
    );
    for (const item of defaults) {
      objectManager.spawnFromPlacement(item.pluginId, item.payload, item.seed);
    }
  };

  const serializeScene = (): SerializedScene => ({
    version: 1,
    species: state.species,
    foliageStyle: state.foliageStyle,
    treeSeed: state.treeSeed,
    sketch: treeSketch,
    ...(currentSketch !== treeSketch ? { draftSketch: currentSketch } : {}),
    sky: copySky(state.sky),
    windStrength: state.windStrength,
    objects: objectManager.serialize(),
    ...(groundClearing.terrain.isFlat ? {} : { terrain: groundClearing.terrain.encode() }),
    ...(groundClearing.water.isUnpainted ? {} : { water: groundClearing.water.encode() }),
    stonesManaged: true
  });

  let saveFailed = false;
  const persistScene = (): void => {
    const saved = library.save(serializeScene());
    if (!saved && !saveFailed) {
      // Erst nach der Meldung zur eigentlichen Aktion, sonst würde diese den Hinweis gleich ersetzen
      queueMicrotask(() => hud.showToast('⚠️ Speicher voll — Änderungen werden nicht mehr gesichert'));
    }
    saveFailed = !saved;
  };

  const computeCategoryCount = (): number => {
    if (state.objectCategory === 'all') return objectManager.getCount();
    return objectManager.getCountByCategory(state.objectCategory);
  };

  const syncGrassWithObjects = (): void => {
    const stones = objectManager.getInstancesByCategory('stones');
    const footprints = stones.map((inst) => {
      const scale = readScale(inst.data) ?? 1;
      return {
        x: Number(inst.data.x ?? inst.anchorPosition.x),
        z: Number(inst.data.z ?? inst.anchorPosition.z),
        radiusX: Number(inst.data.radiusX ?? 0.5) * scale,
        radiusZ: Number(inst.data.radiusZ ?? 0.5) * scale,
        rotY: Number(inst.data.rotY ?? 0)
      };
    });
    // Auch unter Maulwurfshügeln Grashalme sauber ausblenden
    const animals = objectManager.getInstancesByCategory('animals');
    for (const inst of animals) {
      if (inst.pluginId !== 'mole') continue;
      const r = Number(inst.data.moundRadius ?? 0.48) * (readScale(inst.data) ?? 1);
      footprints.push({
        x: Number(inst.data.x ?? inst.anchorPosition.x),
        z: Number(inst.data.z ?? inst.anchorPosition.z),
        radiusX: r,
        radiusZ: r,
        rotY: 0
      });
    }
    groundClearing.updateStoneFootprints(
      footprints,
      getShortGrassSpots(objectManager.getAll(), (x, z) => groundClearing.getHeightAt(x, z))
    );
    shedLeaves.setFootprints(footprints);
    groundClearing.setFloatingObstacles(getFloatingObstacles(objectManager.getAll()));
    groundClearing.setLodges(getLodges(objectManager.getAll()));
  };

  /** Liegt Schnee, sind auch Seen und Flüsse zugefroren */
  const isSnowy = (): boolean => state.sky.weather === 'snow' || state.sky.season === 'winter';

  const syncAudioContext = (): void => {
    audioEngine.syncSceneContext({
      activeAnimalIds: objectManager.getAll().map((i) => i.pluginId),
      mood: state.sky.mood,
      weather: state.sky.weather ?? 'none',
      windStrength: state.windStrength,
      hasStormClouds: state.sky.stormClouds.length > 0,
      hasRiver: groundClearing.water.hasRiver,
      isFrozen: isSnowy()
    });
  };

  /** Nach jeder Änderung an den Objekten: Gras, Geräusche und Zähler nachziehen */
  const updateObjectMeta = (): void => {
    syncGrassWithObjects();
    syncAudioContext();
    state.objectCount = objectManager.getCount();
    state.activeCategoryCount = computeCategoryCount();
  };

  const captureScene = (): SceneSnapshot => ({
    species: state.species,
    foliageStyle: state.foliageStyle,
    treeSeed: state.treeSeed,
    treeSketch,
    draftSketch: currentSketch,
    sky: copySky(state.sky),
    objects: objectManager.serialize(),
    terrain: groundClearing.terrain.encode(),
    water: groundClearing.water.encode()
  });

  const syncHud = (): void => {
    state.treeName = library.activeName;
    state.canUndo = history.canUndo;
    state.canRedo = history.canRedo;
    state.hasTerrain = !groundClearing.terrain.isFlat || !groundClearing.water.isUnpainted;
    state.hasWater = groundClearing.water.hasWater;
    objectEditor.refresh();
    state.emit();
  };

  const publishScene = (): void => {
    persistScene();
    syncHud();
  };

  /**
   * Schließt jede Änderung an der Szene ab: Schritt merken, Oberfläche aktualisieren, speichern.
   * Liefert false, wenn sich nichts geändert hat und es folglich nichts rückgängig zu machen gibt.
   */
  const commitStep = (area: EditTab | null, done: string, undone: string): boolean => {
    const recorded = history.record({ area, done, undone }, captureScene());
    // Ein „Rückgängig“ in einer älteren Meldung würde jetzt den falschen Schritt treffen
    hud.dismissToast();
    publishScene();
    return recorded;
  };

  const restoreScene = (target: SceneSnapshot): void => {
    const changed = diffScenes(captureScene(), target);
    if (changed.sky) {
      state.sky = copySky(target.sky);
      applySkyAndClouds(
        changed.clouds,
        changed.mist,
        changed.rainbows,
        changed.auroras,
        changed.stormClouds
      );
    }
    if (changed.terrain) groundClearing.loadGround(target.terrain, target.water);
    if (changed.tree) {
      state.species = target.species;
      state.foliageStyle = target.foliageStyle;
      state.treeSeed = target.treeSeed;
      rebuildTree(target.species, target.treeSketch, target.treeSeed, false);
    }
    treeSketch = target.treeSketch;
    currentSketch = target.draftSketch;
    editOverlay.setSketch(currentSketch);
    if (changed.tree || changed.objects || changed.terrain) {
      objectManager.restore(target.objects, changed.tree);
      updateObjectMeta();
    }
  };

  const travelHistory = (direction: 'undo' | 'redo'): void => {
    // Nicht mitten im Strich: Er würde sonst auf einer anderen Szene enden, als er begonnen hat
    if (editOverlay.isDrawing() || objectEditor.isBusy()) return;
    const isUndo = direction === 'undo';
    const result = isUndo ? history.undo() : history.redo();
    if (!result) {
      hud.showToast(isUndo ? 'Es gibt nichts zum Rückgängigmachen' : 'Es gibt nichts zum Wiederholen');
      return;
    }
    restoreScene(result.target);
    publishScene();

    const { area, done, undone } = result.step;
    const isVisible = area === null || (state.mode === 'edit' && state.editTab === area);
    const where = isVisible ? '' : `${AREA_LABELS[area]}: `;
    hud.showToast(isUndo ? `↩ ${where}${undone}` : `↪ ${where}${done}`);
  };

  /** Meldung nach dem Entfernen; der Knopf darin holt das Entfernte sofort zurück */
  const showRemovedToast = (message: string, canUndo: boolean): void =>
    hud.showToast(
      message,
      canUndo ? { label: '↩ Rückgängig', onClick: () => travelHistory('undo') } : undefined
    );

  const describeLost = (names: string[]): string => `Ohne Wasser verschwunden: ${describeRemoved(names)}`;

  const applySkyAndClouds = (
    rebuildClouds = false,
    rebuildMist = false,
    rebuildRainbows = false,
    rebuildAuroras = false,
    rebuildStormClouds = false
  ): void => {
    const bloomStrength = skySystem.applyState(state.sky);
    sceneManager.postProcessing.setBloomStrength(bloomStrength);
    const palette = skySystem.getCloudPalette();
    if (rebuildClouds) {
      cloudSystem.syncClouds(state.sky.clouds, palette);
    } else {
      cloudSystem.updatePalette(palette);
    }
    if (rebuildStormClouds) {
      stormCloudSystem.syncStormClouds(state.sky.stormClouds, palette);
    } else {
      stormCloudSystem.updatePalette(palette);
    }
    if (rebuildMist) {
      mistSystem.syncMist(state.sky.mist, palette);
    } else {
      mistSystem.updatePalette(palette);
    }
    if (rebuildRainbows) {
      rainbowSystem.syncRainbows(state.sky.rainbows, skySystem.isNightLike());
    } else {
      rainbowSystem.setNightMode(skySystem.isNightLike());
    }
    if (rebuildAuroras) {
      auroraSystem.syncAuroras(state.sky.auroras, skySystem.isNightLike());
    } else {
      auroraSystem.setNightMode(skySystem.isNightLike());
    }
    applyWeatherAndSeason();
  };

  const applyWeatherAndSeason = (): void => {
    const { weather, season } = state.sky;
    weatherSystem.setWeather(weather);
    waterSurface.setRaining(weather === 'rain');
    groundClearing.setSeason(season);
    groundClearing.setSnowTarget(isSnowy());
    currentTree?.setSeason(season, true);
    shedLeaves.setSeason(season);
    syncAudioContext();
  };

  /** Merkt sich den jetzigen Boden, um die Objekte danach auf den geänderten zu setzen */
  const createGroundFollower = (): GroundFollower =>
    new GroundFollower(objectManager, groundClearing, groundClearing.snapshotShape());

  const rebuildTree = (
    species: TreeSpeciesId,
    sketch: TreeSketchData,
    seed: number,
    adaptObjects = true
  ): void => {
    const previousTree = currentTree;
    currentTree = generateTreeFromSketch(
      species,
      sketch,
      seed,
      wind,
      snowUniform,
      state.foliageStyle,
      state.sky.season
    );
    if (previousTree) {
      sceneManager.scene.remove(previousTree.group);
      previousTree.dispose();
    }
    treeSketch = sketch;
    sceneManager.scene.add(currentTree.group);
    shedLeaves.setTree(currentTree, state.sky.season);

    currentTree.setFoliageXRay(hasXRayFoliage());
    editOverlay.setSkeleton(currentTree.skeleton);

    // Unter dem neuen Baum wird der Boden eben; wo der alte stand, kann er jetzt Hügel bekommen
    const follower = createGroundFollower();
    groundClearing.setTreeContacts(findGroundContacts(currentTree.skeleton.nodes));
    if (adaptObjects) {
      follower.apply();
      objectManager.notifyTreeChanged(currentTree.skeleton, previousTree?.skeleton ?? null);
    }
  };

  const skyElementPaths = () =>
    getSkyElementPaths(state.sky, (kind, id) => {
      if (kind === 'clouds') return cloudSystem.getDrift(id);
      if (kind === 'stormClouds') return stormCloudSystem.getDrift(id);
      return kind === 'mist' ? mistSystem.getDrift(id) : null;
    });

  const rebuildSkyElements = (kinds: SkyElementKind[]): void =>
    applySkyAndClouds(
      kinds.includes('clouds'),
      kinds.includes('mist'),
      kinds.includes('rainbows'),
      kinds.includes('auroras'),
      kinds.includes('stormClouds')
    );

  const clearSkyElements = (kind: SkyElementKind, label: string): void => {
    state.sky[kind] = [];
    rebuildSkyElements([kind]);
    const recorded = commitStep('sky', `${label} gelöscht`, `${label} wieder da`);
    showRemovedToast(`${label} gelöscht`, recorded);
  };

  /** Frische Lichtung mit dem Beispielbaum der Art; die Steine gehören als Grundbild immer dazu. */
  const growNewScene = (species: TreeSpeciesId, sky: SkyStateData): void => {
    objectManager.clear();
    groundClearing.loadGround('', '');
    spawnDefaultClearingStones();
    state.species = species;
    state.sky = sky;
    currentSketch = createPresetSketch(species);
    editOverlay.setSketch(currentSketch);
    rebuildTree(species, currentSketch, state.treeSeed);
    applySkyAndClouds(true, true, true, true, true);
    updateObjectMeta();
  };

  /** Überspringt den Rest laufender Übergänge von Jahreszeit und Schnee */
  const settleSeason = (): void => {
    groundClearing.settle();
    waterSurface.update(Infinity);
    currentTree?.update(Infinity);
    currentTree?.updateSnowVisibility?.(snowUniform.value);
    shedLeaves.settle(snowUniform.value);
  };

  /** Das Bild des geöffneten Baums veraltet mit jeder Änderung; gebraucht wird es erst, wenn man ihn verlässt. */
  /** Türen und Fenster sitzen in der Rinde statt davor */
  const cutOpenings = (): void => currentTree?.cutOpenings(objectManager.getOpenings());

  const updatePortrait = (): void => {
    if (!library.activeId || hasXRayFoliage()) return;
    settleSeason();
    cutOpenings();
    library.setActiveImage(sceneManager.capturePortrait(PORTRAIT_SIZE));
  };

  /** Nach jedem Baumwechsel: keine Übergänge aus der vorigen Szene, keine fremden Rückgängig-Schritte */
  const finishTreeSwitch = (): void => {
    settleSeason();
    objectEditor.select(null);
    history.reset(captureScene());
    hud.dismissToast();
    syncHud();
  };

  const openTree = (id: string): boolean => {
    if (id === library.activeId) return true;
    updatePortrait();
    const scene = library.open(id);
    if (!scene) {
      hud.showToast('Dieser Baum lässt sich leider nicht öffnen');
      return false;
    }
    loadSerializedScene(scene);
    finishTreeSwitch();
    return true;
  };

  /** Baut eine Szene auf einem neuen Platz auf. false = kein Speicherplatz, der bisherige Baum bleibt. */
  const createTree = (buildScene: () => void, name?: string): boolean => {
    updatePortrait();
    const previous = serializeScene();
    buildScene();
    const created = library.create(serializeScene(), name);
    if (created) {
      finishTreeSwitch();
    } else {
      loadSerializedScene(previous);
      syncHud();
      hud.showToast(STORAGE_FULL_MESSAGE);
    }
    return created;
  };

  const gallery = new TreeGallery(
    {
      getTrees: () => library.list(),
      getActiveId: () => library.activeId,

      onOpen(id) {
        if (openTree(id)) gallery.hide();
        else gallery.refresh();
      },

      async onCreate() {
        const species = await askChoice(
          'Welche Baumart soll es werden?',
          SPECIES_LIST.map(({ id, icon, name }) => ({ value: id, label: `${icon} ${name}` }))
        );
        if (!species) return;
        const sky = { ...createDefaultSky(), clouds: createDefaultClouds() };
        if (!createTree(() => growNewScene(species, sky))) return;
        gallery.hide();
        hud.showToast('🌱 Neuer Baum gepflanzt');
      },

      async onRename({ id, name }) {
        const newName = cleanTreeName(await askText('Wie soll dein Baum heißen?', name, MAX_NAME_LENGTH));
        if (!newName || newName === name) return;
        if (!library.rename(id, newName)) hud.showToast(STORAGE_FULL_MESSAGE);
        gallery.refresh();
        syncHud();
      },

      onDuplicate({ id, name }) {
        const copied = library.duplicate(id);
        gallery.refresh();
        hud.showToast(copied ? `⧉ „${name}“ verdoppelt` : STORAGE_FULL_MESSAGE);
      },

      async onRemove({ id, name }) {
        const confirmed = await askChoice(`Möchtest du „${name}“ löschen?`, [
          { value: true, label: '🗑️ Löschen', look: 'danger' }
        ]);
        if (!confirmed) return;

        // Erst einen anderen Baum öffnen, damit nie eine Szene ohne eigenen Platz zu sehen ist
        const wasOpen = id === library.activeId;
        const others = library.list().filter((entry) => entry.id !== id);
        if (wasOpen && !others.some((entry) => openTree(entry.id))) return;

        const restore = library.remove(id);
        gallery.refresh();
        hud.showToast(`„${name}“ gelöscht`, {
          label: '↩ Rückgängig',
          onClick: () => {
            const restored = restore();
            if (restored && wasOpen) openTree(id);
            gallery.refresh();
            hud.showToast(restored ? `↩ „${name}“ ist wieder da` : STORAGE_FULL_MESSAGE);
          }
        });
      }
    },
    lasting
  );

  /** Objekte und Boden sollen auch hinter der Krone zu erkennen sein */
  const hasXRayFoliage = (): boolean =>
    state.mode === 'edit' && (state.editTab === 'objects' || state.editTab === 'terrain');

  /** Welchen Ausschnitt der Baukasten zeigt, hängt davon ab, was man gerade setzt */
  const getObjectView = (): ObjectView => {
    // Von vorn ist ein See nur ein schmaler Streifen: Für alles am Wasser schräg von oben schauen
    if (state.objectCategory === 'water') return 'terrain';
    const plugin = registry.get(state.activeObjectTool);
    if (plugin) return plugin.fitToTrunk ? 'trunk' : 'tree';
    // „Bewegen“ und „Entfernen“ bleiben nah am Stamm, wenn man dort gerade etwas gesetzt hat
    const canStay = state.objectCategory === 'magic' || state.objectCategory === 'all';
    return canStay && state.objectView === 'trunk' ? 'trunk' : 'tree';
  };

  const syncEditCameraAndVisuals = (): void => {
    state.objectView = getObjectView();
    if (state.mode === 'edit') {
      const angle = state.editTab === 'tree' ? 0 : state.editAngleDeg;
      const views: Record<EditTab, EditView> = {
        tree: 'tree',
        objects: state.objectView,
        terrain: 'terrain',
        sky: state.skyCategory === 'season' ? 'landscape' : 'sky'
      };
      sceneManager.enterEditMode(angle, views[state.editTab]);
      currentTree?.setFoliageXRay(hasXRayFoliage());
    } else {
      sceneManager.exitEditMode();
      currentTree?.setFoliageXRay(false);
    }
  };

  // 2D-Edit-Overlay anbinden
  const editOverlay: EditOverlay = new EditOverlay(overlayCanvas, () => sceneManager.camera, {
    onTreeStrokeComplete(brush, stroke) {
      if (brush === 'canopy') {
        currentSketch = {
          ...currentSketch,
          canopyStrokes: [...currentSketch.canopyStrokes, stroke]
        };
      } else {
        currentSketch = {
          ...currentSketch,
          trunkStrokes: [...currentSketch.trunkStrokes, stroke]
        };
      }
      editOverlay.setSketch(currentSketch);
      const name = brush === 'canopy' ? 'Kronen-Strich' : 'Stamm-Strich';
      commitStep('tree', `${name} gezeichnet`, `${name} entfernt`);
    },

    onObjectStrokeComplete(toolId, stroke: ScreenPoint[]) {
      if (!currentTree) return;
      const { width, height } = editOverlay.getSize();
      const camera = sceneManager.camera;

      if (toolId === 'erase') {
        const removed = objectManager.eraseNearScreenStroke(stroke, camera, width, height);
        if (removed.length > 0) {
          const name = describeRemoved(removed.map((id) => registry.get(id)?.label ?? 'Element'));
          updateObjectMeta();
          const recorded = commitStep('objects', `${name} entfernt`, `${name} wieder da`);
          showRemovedToast(`${name} entfernt`, recorded);
        }
        return;
      }

      const plugin = registry.get(toolId);
      if (!plugin) return;
      if (plugin.waterHabit === 'lives' && !groundClearing.water.hasWater) {
        hud.showToast(`${plugin.icon} Hier fehlt noch Wasser`, {
          label: '💧 Anlegen',
          onClick: () => {
            state.setTerrainTool('lake');
            state.setEditTab('terrain');
            syncEditCameraAndVisuals();
          }
        });
        return;
      }

      const payload: PlacementPayload = {};
      if (plugin.placementMode === 'branch-stroke') {
        const lianaHits = mapStrokeToLianaPlacement(
          stroke,
          currentTree.skeleton,
          camera,
          width,
          height
        );
        payload.branchAnchors = lianaHits.anchors;
        payload.branchArches = lianaHits.arches;
      } else if (plugin.fitToTrunk) {
        const tap = stroke[Math.floor(stroke.length / 2)];
        payload.surfaceHits = mapTapToBarkHits(tap, currentTree.barkMesh, camera, width, height);
      } else if (plugin.placementMode === 'surface-paint') {
        const targets =
          plugin.movement === 'bark'
            ? [currentTree.barkMesh]
            : plugin.id === 'ivy'
              ? [currentTree.barkMesh, ...objectManager.getObjectsByCategory('stones')]
              : GROUND_ONLY_PLUGIN_IDS.has(plugin.id)
                ? [groundClearing.groundMesh]
                : plugin.id === 'moss'
                  ? [
                      currentTree.barkMesh,
                      groundClearing.groundMesh,
                      ...objectManager.getObjectsByCategory('stones')
                    ]
                  : [currentTree.barkMesh, groundClearing.groundMesh];
        payload.surfaceHits = mapStrokeToSurfaceHits(
          stroke,
          targets,
          camera,
          width,
          height
        );
      } else if (plugin.placementMode === 'ground-shape') {
        payload.stoneShape = mapStrokeToStoneShape(
          stroke,
          groundClearing.groundMesh,
          camera,
          width,
          height,
          sceneManager.getEditAngleRad(),
          (x, z) => groundClearing.getHeightAt(x, z)
        );
        if (payload.stoneShape) {
          const { position, ...size } = payload.stoneShape;
          position.y = getPlaceHeight(groundClearing, plugin, size, position.x, position.z) - 0.04;
        }
      } else if (plugin.placementMode === 'branch-perch' || plugin.placementMode === 'tree-roam') {
        const tap = stroke[Math.floor(stroke.length / 2)];
        payload.perchPoint = mapTapToPerchPoint(
          tap,
          currentTree.skeleton,
          camera,
          width,
          height,
          true
        );
      } else if (plugin.placementMode === 'volume-zone') {
        payload.volumeZone = mapStrokeToVolumeZone(
          stroke,
          camera,
          width,
          height,
          sceneManager.getEditAngleRad()
        );
        const { center } = payload.volumeZone;
        center.y = Math.max(center.y, getSurfaceHeight(center.x, center.z) + 0.9);
      }

      const created = objectManager.spawnFromPlacement(plugin.id, payload);
      if (created) {
        settleInPlace(objectManager, groundClearing, created);
        updateObjectMeta();
        commitStep('objects', `${plugin.label} hinzugefügt`, `${plugin.label} entfernt`);
        hud.showToast(`${plugin.icon} ${plugin.label} hinzugefügt`);
      } else {
        hud.showToast(
          plugin.fitToTrunk
            ? 'Bitte auf eine freie Stelle am Stamm oder an einem dicken Ast tippen'
            : 'Bitte direkt auf den passenden Bereich am Baum oder Boden malen'
        );
      }
    },

    onSkyCelestialDrag(pt: ScreenPoint, isFinal: boolean) {
      const { width, height } = editOverlay.getSize();
      const coord = mapScreenToSkySpherical(
        pt,
        sceneManager.camera,
        width,
        height,
        CELESTIAL_SPHERE_RADIUS,
        0.08
      );
      state.sky.azimuth = coord.azimuth;
      state.sky.elevation = coord.elevation;
      applySkyAndClouds(false, false);
      if (isFinal) {
        const name = BODY_LABELS[state.sky.body];
        commitStep('sky', `${name} verschoben`, `${name} wieder am alten Platz`);
      }
    },

    onSkyCloudStrokeComplete(stroke: ScreenPoint[]) {
      if (stroke.length < 2) return;
      const { width, height } = editOverlay.getSize();
      const points = stroke.map((p) =>
        mapScreenToSkySpherical(p, sceneManager.camera, width, height, CLOUD_SPHERE_RADIUS, 0.08)
      );
      state.sky.clouds.push({
        id: `cloud-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        points,
        seed: Math.floor(Math.random() * 999999)
      });
      applySkyAndClouds(true, false);
      commitStep('sky', 'Wolkenfeld hinzugefügt', 'Wolkenfeld entfernt');
      hud.showToast('☁️ Wolkenfeld hinzugefügt');
    },

    onSkyStormCloudStrokeComplete(stroke: ScreenPoint[]) {
      if (stroke.length < 2) return;
      const { width, height } = editOverlay.getSize();
      const points = stroke.map((p) =>
        mapScreenToSkySpherical(p, sceneManager.camera, width, height, CLOUD_SPHERE_RADIUS * 0.95, 0.14)
      );
      state.sky.stormClouds.push({
        id: `storm-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        points,
        seed: Math.floor(Math.random() * 999999)
      });
      applySkyAndClouds(false, false, false, false, true);
      commitStep('sky', 'Gewitterwolke hinzugefügt', 'Gewitterwolke entfernt');
      hud.showToast('⛈️ Gewitterwolke hinzugefügt');
    },

    onSkyMistStrokeComplete(stroke: ScreenPoint[]) {
      if (stroke.length < 2) return;
      const { width, height } = editOverlay.getSize();
      const points = stroke.map((p) =>
        mapScreenToSkySpherical(p, sceneManager.camera, width, height, MIST_SPHERE_RADIUS, -0.02)
      );
      state.sky.mist.push({
        id: `mist-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        points,
        seed: Math.floor(Math.random() * 999999)
      });
      applySkyAndClouds(false, true);
      commitStep('sky', 'Nebelschwaden hinzugefügt', 'Nebelschwaden entfernt');
      hud.showToast('🌫️ Nebelschwaden hinzugefügt');
    },

    onSkyRainbowStrokeComplete(stroke: ScreenPoint[]) {
      if (stroke.length < 2) return;
      const { width, height } = editOverlay.getSize();
      const startCoord = mapScreenToSkySpherical(
        stroke[0],
        sceneManager.camera,
        width,
        height,
        RAINBOW_SPHERE_RADIUS,
        -0.14
      );
      const endCoord = mapScreenToSkySpherical(
        stroke[stroke.length - 1],
        sceneManager.camera,
        width,
        height,
        RAINBOW_SPHERE_RADIUS,
        -0.14
      );

      let maxEl = Math.max(startCoord.elevation, endCoord.elevation);
      for (const sp of stroke) {
        const c = mapScreenToSkySpherical(
          sp,
          sceneManager.camera,
          width,
          height,
          RAINBOW_SPHERE_RADIUS,
          -0.14
        );
        if (c.elevation > maxEl) maxEl = c.elevation;
      }

      let deltaAz = endCoord.azimuth - startCoord.azimuth;
      while (deltaAz > Math.PI) deltaAz -= Math.PI * 2;
      while (deltaAz < -Math.PI) deltaAz += Math.PI * 2;

      const baseElevation = Math.min(startCoord.elevation, endCoord.elevation);
      const autoPeak = baseElevation + Math.max(0.32, Math.abs(deltaAz) * 0.42);
      const peakElevation = Math.min(1.42, Math.max(maxEl, autoPeak));

      state.sky.rainbows.push({
        id: `rainbow-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        startAzimuth: startCoord.azimuth,
        endAzimuth: endCoord.azimuth,
        baseElevation,
        peakElevation
      });
      applySkyAndClouds(false, false, true, false);
      commitStep('sky', 'Regenbogen hinzugefügt', 'Regenbogen entfernt');
      hud.showToast('🌈 Regenbogen hinzugefügt');
    },

    onSkyAuroraStrokeComplete(stroke: ScreenPoint[]) {
      if (stroke.length < 2) return;
      const { width, height } = editOverlay.getSize();
      const points = stroke.map((p) =>
        mapScreenToSkySpherical(p, sceneManager.camera, width, height, AURORA_SPHERE_RADIUS, 0.1)
      );
      state.sky.auroras.push({
        id: `aurora-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        points,
        palette: state.auroraPalette,
        seed: Math.floor(Math.random() * 999999)
      });
      applySkyAndClouds(false, false, false, true);
      commitStep('sky', 'Nordlicht hinzugefügt', 'Nordlicht entfernt');
      hud.showToast('🌌 Nordlicht hinzugefügt');
    },

    onSkyEraseStrokeComplete(stroke: ScreenPoint[]) {
      const { width, height } = editOverlay.getSize();
      const paths = skyElementPaths();
      const hits = [...pickSkyElements(stroke, paths, sceneManager.camera, width, height)];
      if (hits.length === 0) {
        hud.showToast(
          paths.length === 0
            ? 'Am Himmel gibt es gerade nichts zu entfernen'
            : 'Tippe direkt auf eine der markierten Linien am Himmel'
        );
        return;
      }

      const removed = new Set(hits.map((hit) => hit.element));
      const keep = (element: object): boolean => !removed.has(element);
      state.sky.clouds = state.sky.clouds.filter(keep);
      state.sky.stormClouds = state.sky.stormClouds.filter(keep);
      state.sky.mist = state.sky.mist.filter(keep);
      state.sky.rainbows = state.sky.rainbows.filter(keep);
      state.sky.auroras = state.sky.auroras.filter(keep);
      rebuildSkyElements(hits.map((hit) => hit.kind));

      const name = describeRemoved(hits.map((hit) => SKY_ELEMENT_LABELS[hit.kind]));
      const recorded = commitStep('sky', `${name} entfernt`, `${name} wieder da`);
      showRemovedToast(`${name} entfernt`, recorded);
    },

    getSkyElementPaths: skyElementPaths,

    onMoveToolPointer(phase, pointerId, pt) {
      if (phase === 'down') objectEditor.pointerDown(pointerId, pt);
      else if (phase === 'move') objectEditor.pointerMove(pointerId, pt);
      else if (phase === 'up') objectEditor.pointerUp(pointerId);
      else objectEditor.cancel();
    },

    getSelectionMark: () => objectEditor.getMark(),

    onTerrainPointer: (phase, pt) => terrainEditor.handlePointer(phase, pt),
    getTerrainGuide: () => terrainEditor.getGuide(),
    getTerrainGuideKey: () => terrainEditor.getGuideKey()
  });

  const terrainEditor = new TerrainEditor({
    ground: groundClearing,
    objects: objectManager,
    getCamera: () => sceneManager.camera,
    getSize: () => editOverlay.getSize(),
    getBrush: () => ({
      tool: state.terrainTool,
      radius: (state.terrainTool === 'river' ? RIVER_RADII : TERRAIN_BRUSH_RADII)[state.terrainBrushSize]
    }),
    onSculpt: (region) => shedLeaves.followGround(region),
    onCommit(tool, lost) {
      updateObjectMeta();
      const undone = isWaterTool(tool) ? 'Gewässer wieder wie vorher' : 'Boden wieder wie vorher';
      const recorded = commitStep('terrain', TERRAIN_STEP_LABELS[tool], undone);
      if (lost.length > 0) showRemovedToast(describeLost(lost), recorded);
    },
    onMessage: (text) => hud.showToast(text)
  });

  const objectEditor: ObjectEditor = new ObjectEditor({
    objects: objectManager,
    getCamera: () => sceneManager.camera,
    getSize: () => editOverlay.getSize(),
    getTree: () => currentTree,
    groundMesh: groundClearing.groundMesh,
    ground: groundClearing,
    onCommit(done, undone) {
      updateObjectMeta();
      commitStep('objects', done, undone);
    },
    onSelectionChange: () => objectToolbar.show(objectEditor.getSelection()),
    onMessage: (text) => hud.showToast(text)
  });

  const removeSelectedObject = (): void => {
    const label = objectEditor.removeSelected();
    if (!label) return;
    updateObjectMeta();
    const recorded = commitStep('objects', `${label} gelöscht`, `${label} wieder da`);
    showRemovedToast(`${label} gelöscht`, recorded);
  };

  const objectToolbar = new ObjectToolbar({
    onNudge: (turn, scaleFactor) => objectEditor.nudge(turn, scaleFactor),
    onNudgeEnd: () => objectEditor.finishEdit(),
    onDuplicate: () => objectEditor.duplicate(),
    onRemove: removeSelectedObject
  });

  // HUD-Controller anbinden
  const hud = new HudController(hudRoot, registry, {
    onCenterView: () => sceneManager.centerView(),
    onToggleMode(mode) {
      terrainEditor.finish();
      state.setMode(mode);
      syncEditCameraAndVisuals();
    },

    onOpenGallery() {
      updatePortrait();
      gallery.show();
    },

    onSelectEditTab(tab) {
      terrainEditor.finish();
      state.setEditTab(tab);
      if (tab === 'tree') {
        state.setEditAngleDeg(0);
      }
      syncEditCameraAndVisuals();
    },

    async onSelectSpecies(species) {
      if (species === state.species) return;
      const { name } = SPECIES_CONFIGS[species];
      const replace = { value: 'replace', label: 'Jetzigen Baum ersetzen' } as const;
      const choice = await askChoice(
        library.isFull
          ? `Neue Baumart: ${name}. Alle ${MAX_TREES} Plätze in „Meine Bäume“ sind belegt. Möchtest du deinen jetzigen Baum ersetzen? Er verschwindet samt Objekten, Gelände und Himmels-Elementen; mit ↩ holst du ihn zurück.`
          : `Neue Baumart: ${name}. Möchtest du einen neuen Baum anlegen? „${library.activeName}“ bleibt dann unverändert in „Meine Bäume“.`,
        library.isFull
          ? [replace]
          : [{ value: 'new', label: '🌱 Neuen Baum anlegen', look: 'primary' }, replace]
      );
      if (!choice) return;

      // Tages- und Jahreszeit bleiben, alles Gemalte am Himmel gehört zum bisherigen Baum
      const { body, mood, season, azimuth, elevation } = state.sky;
      const sky = { ...createDefaultSky(), body, mood, season, azimuth, elevation };
      if (choice === 'new') {
        const previousName = library.activeName;
        if (createTree(() => growNewScene(species, sky))) {
          hud.showToast(`🌱 Neuer Baum — „${previousName}“ bleibt in „Meine Bäume“`);
        }
        return;
      }
      growNewScene(species, sky);
      const recorded = commitStep(null, `Neue Baumart: ${name}`, 'Vorherige Szene wieder da');
      showRemovedToast('Baumart gewechselt — neue Szene begonnen', recorded);
    },

    onSelectFoliageStyle(style) {
      if (style === state.foliageStyle) return;
      const previousStyle = state.foliageStyle;
      state.setFoliageStyle(style);
      // Nur das Laub wechseln: eine noch nicht erzeugte Skizze darf den Baum nicht verändern
      rebuildTree(state.species, treeSketch, state.treeSeed);
      const name = (s: FoliageStyle) => `Laub-Stil: ${s === 'realistic' ? 'Realistisch' : 'Abstrakt'}`;
      commitStep('tree', name(style), name(previousStyle));
      hud.showToast(
        style === 'realistic'
          ? '🍃 Laub-Stil: Realistisch (Einzelblätter & feine Zweige)'
          : '💎 Laub-Stil: Abstrakt (Low-Poly)'
      );
    },

    onSelectTreeBrush(brush) {
      state.setTreeBrush(brush);
    },

    onClearSketch() {
      currentSketch = { canopyStrokes: [], trunkStrokes: [] };
      editOverlay.setSketch(currentSketch);
      const recorded = commitStep('tree', 'Skizze geleert', 'Skizze wieder da');
      showRemovedToast('Skizze geleert — zeichne eine neue Baumform!', recorded);
    },

    onLoadPresetSketch() {
      currentSketch = createPresetSketch(state.species);
      editOverlay.setSketch(currentSketch);
      rebuildTree(state.species, currentSketch, state.treeSeed);
      updateObjectMeta();
      const recorded = commitStep('tree', 'Beispiel-Skizze geladen', 'Vorheriger Baum');
      showRemovedToast('Beispiel-Skizze geladen', recorded);
    },

    onGenerateTree(newSeed) {
      if (currentSketch.canopyStrokes.length === 0) {
        hud.showToast('Bitte zuerst eine Baumkrone zeichnen (oder Beispiel wählen)');
        return;
      }
      if (!newSeed && currentSketch === treeSketch) {
        hud.showToast('Der Baum passt schon zu deiner Skizze — „Variieren“ verändert ihn');
        return;
      }
      if (newSeed) {
        state.treeSeed = Math.floor(Math.random() * 999_999);
      }
      rebuildTree(state.species, currentSketch, state.treeSeed);
      updateObjectMeta();
      commitStep('tree', newSeed ? 'Neue Baum-Variante' : 'Neuer Baum', 'Vorheriger Baum');
      hud.showToast('✨ 3D-Baum aus deiner 2D-Skizze erzeugt!');
    },

    onSelectObjectCategory(category) {
      state.objectCategory = category;
      const isPlacing = state.activeObjectTool !== 'erase' && state.activeObjectTool !== 'move';
      if (category !== 'all' && isPlacing) {
        const activePlugin = registry.get(state.activeObjectTool);
        if (!activePlugin || activePlugin.category !== category) {
          const firstInCat = registry.getByCategory(category)[0];
          if (firstInCat) state.activeObjectTool = firstInCat.id;
        }
      }
      state.activeCategoryCount = computeCategoryCount();
      syncEditCameraAndVisuals();
      state.emit();
    },

    onSelectObjectTool(toolId) {
      state.activeObjectTool = toolId;
      syncEditCameraAndVisuals();
      state.emit();
    },

    onSetEditAngle(angleDeg) {
      state.setEditAngleDeg(angleDeg);
      syncEditCameraAndVisuals();
    },

    onUndo() {
      travelHistory('undo');
    },

    onRedo() {
      travelHistory('redo');
    },

    onClearObjectsInActiveCategory() {
      if (state.objectCategory === 'all') {
        objectManager.clear();
      } else {
        objectManager.removeByCategory(state.objectCategory);
      }
      updateObjectMeta();
      const name = CATEGORY_TOAST_LABELS[state.objectCategory];
      const recorded = commitStep('objects', `${name} entfernt`, `${name} wieder da`);
      showRemovedToast(`${name} entfernt`, recorded);
    },

    onSelectTerrainTool(tool) {
      state.setTerrainTool(tool);
    },

    onSelectTerrainBrushSize(size) {
      state.setTerrainBrushSize(size);
    },

    onResetTerrain() {
      terrainEditor.finish();
      const follower = createGroundFollower();
      groundClearing.loadGround('', '');
      const lost = follower.apply();
      updateObjectMeta();
      const recorded = commitStep('terrain', 'Boden zurückgesetzt', 'Gelände und Gewässer wieder da');
      showRemovedToast(lost.length > 0 ? describeLost(lost) : 'Boden zurückgesetzt', recorded);
    },

    onSelectSkyCategory(category: SkyCategory) {
      state.skyCategory = category;
      if (category === 'celestial') {
        state.skyTool = 'celestial';
      } else if (
        category === 'clouds' &&
        state.skyTool !== 'clouds' &&
        state.skyTool !== 'storm' &&
        state.skyTool !== 'mist' &&
        state.skyTool !== 'erase'
      ) {
        state.skyTool = 'clouds';
      } else if (
        category === 'effects' &&
        state.skyTool !== 'rainbow' &&
        state.skyTool !== 'aurora' &&
        state.skyTool !== 'erase'
      ) {
        state.skyTool = 'rainbow';
      }
      syncEditCameraAndVisuals();
      state.emit();
    },

    onSelectSkyTool(tool) {
      state.setSkyTool(tool);
    },

    onSelectAuroraPalette(palette: AuroraPaletteId) {
      state.setAuroraPalette(palette);
    },

    onSelectSkyBody(body) {
      const previousBody = state.sky.body;
      state.sky.body = body;
      if (body === 'sun' && state.sky.mood === 'moonlit') {
        state.sky.mood = 'twilight';
      } else if (body === 'moon' && state.sky.mood === 'day') {
        state.sky.mood = 'moonlit';
      }
      applySkyAndClouds(false, false);
      commitStep('sky', `${BODY_LABELS[body]} am Himmel`, `${BODY_LABELS[previousBody]} am Himmel`);
    },

    onSelectSkyMood(mood: SkyMood) {
      const previousMood = state.sky.mood;
      state.sky.mood = mood;
      state.sky.body =
        mood === 'moonlit' ? 'moon' : mood === 'day' || mood === 'dawn' ? 'sun' : state.sky.body;
      applySkyAndClouds(false, false, false);
      commitStep('sky', MOOD_LABELS[mood], MOOD_LABELS[previousMood]);
    },

    onSelectWeather(weather: WeatherType) {
      const previousWeather = state.sky.weather;
      state.sky.weather = weather;
      applyWeatherAndSeason();
      commitStep('sky', WEATHER_LABELS[weather], WEATHER_LABELS[previousWeather]);
      hud.showToast(WEATHER_LABELS[weather]);
    },

    onSelectSeason(season: Season) {
      const previousSeason = state.sky.season;
      state.sky.season = season;
      applyWeatherAndSeason();
      commitStep('sky', SEASON_LABELS[season], SEASON_LABELS[previousSeason]);
      hud.showToast(SEASON_LABELS[season]);
    },

    onClearClouds() {
      clearSkyElements('clouds', 'Wolken');
    },

    onClearStormClouds() {
      clearSkyElements('stormClouds', 'Gewitterwolken');
    },

    onClearMist() {
      clearSkyElements('mist', 'Nebelschwaden');
    },

    onClearRainbows() {
      clearSkyElements('rainbows', 'Regenbögen');
    },

    onClearAuroras() {
      clearSkyElements('auroras', 'Nordlichter');
    },

    onSetWindStrength(value) {
      state.setWindStrength(value);
      wind.setStrength(value);
      syncAudioContext();
      persistScene();
    },

    onSetSoundVolume(value) {
      if (value > 0.04) lastNonZeroVolume = value;
      state.setSoundVolume(value);
      audioEngine.setVolume(value);
      saveSoundVolume(store, value);
    },

    onToggleMute() {
      if (state.soundVolume <= 0.005) {
        const restored = Math.max(0.15, lastNonZeroVolume);
        state.setSoundVolume(restored);
        audioEngine.setVolume(restored);
        hud.showToast('🔊 Ton aktiviert');
      } else {
        lastNonZeroVolume = state.soundVolume;
        state.setSoundVolume(0);
        audioEngine.setVolume(0);
        hud.showToast('🔇 Ton deaktiviert');
      }
      saveSoundVolume(store, state.soundVolume);
    },

    onQuickToggleDayNight() {
      const cycle: Array<{ mood: SkyMood; body: SkyBodyType }> = [
        { mood: 'moonlit', body: 'moon' },
        { mood: 'dawn', body: 'sun' },
        { mood: 'day', body: 'sun' },
        { mood: 'twilight', body: 'sun' }
      ];
      const previousMood = state.sky.mood;
      const idx = cycle.findIndex((step) => step.mood === previousMood);
      const next = cycle[(idx + 1) % cycle.length];

      state.sky.mood = next.mood;
      state.sky.body = next.body;
      applySkyAndClouds(false, false, false, false);
      commitStep('sky', MOOD_LABELS[next.mood], MOOD_LABELS[previousMood]);
      hud.showToast(MOOD_LABELS[next.mood]);
    },

    onTakeScreenshot() {
      const dataUrl = sceneManager.captureScreenshotDataUrl();
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `${getFileName()}.png`;
      a.click();
      hud.showToast('📸 PNG-Screenshot gespeichert');
    },

    onExportJson() {
      const file = { ...serializeScene(), name: library.activeName };
      const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${getFileName()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      hud.showToast('💾 Szene als JSON exportiert');
    },

    async onImportJson(jsonText: string) {
      // Erst prüfen, dann laden: eine ungültige Datei lässt die aktuelle Szene unberührt
      let scene: SerializedScene | null = null;
      let name: string | null = null;
      try {
        const file = JSON.parse(jsonText);
        scene = parseSerializedScene(file);
        name = cleanTreeName(file?.name);
      } catch {
        // Kein gültiges JSON
      }
      if (!scene) {
        hud.showToast('Datei konnte nicht geladen werden — deine Szene bleibt unverändert');
        return;
      }
      const loadedScene = scene;
      if (!library.isFull) {
        if (createTree(() => loadSerializedScene(loadedScene), name ?? undefined)) {
          hud.showToast(`📂 „${library.activeName}“ geladen und in „Meine Bäume“ abgelegt`);
        }
        return;
      }
      const confirmed = await askChoice(
        `Alle ${MAX_TREES} Plätze in „Meine Bäume“ sind belegt. Soll der geladene Baum „${library.activeName}“ ersetzen? Mit ↩ holst du ihn zurück.`,
        [{ value: true, label: 'Ersetzen', look: 'danger' }]
      );
      if (!confirmed) return;
      loadSerializedScene(loadedScene);
      const recorded = commitStep(null, 'Szene geladen', 'Vorherige Szene wieder da');
      showRemovedToast('📂 Szene erfolgreich geladen!', recorded);
    }
  });

  /** Dateiname aus dem Baumnamen; was darin Probleme machen könnte, wird zum Bindestrich */
  const getFileName = (): string => {
    const name = library.activeName.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
    return `magic-tree-${name || state.species}`;
  };

  const loadSerializedScene = (saved: SerializedScene): void => {
    state.species = saved.species;
    state.foliageStyle = saved.foliageStyle ?? 'realistic';
    state.treeSeed = saved.treeSeed;
    state.windStrength = saved.windStrength;
    wind.setStrength(state.windStrength);
    state.sky = saved.sky;

    // Alte Objekte zuerst entfernen, damit sie nicht noch an den neuen Baum angepasst werden
    objectManager.clear();
    groundClearing.loadGround(saved.terrain ?? '', saved.water ?? '');
    const savedTreeSketch = saved.sketch ?? createPresetSketch(state.species);
    rebuildTree(state.species, savedTreeSketch, state.treeSeed);
    // Nach dem Baum, sonst bekäme der alte noch das Laub der neuen Jahreszeit
    applySkyAndClouds(true, true, true, true, true);
    currentSketch = saved.draftSketch ?? savedTreeSketch;
    editOverlay.setSketch(currentSketch);
    objectManager.loadSerialized(saved.objects);
    // Abwärtskompatibilität: ältere gespeicherte Szenen erhalten einmalig die harmonischen Default-Steine
    if (!saved.stonesManaged && objectManager.getCountByCategory('stones') === 0) {
      spawnDefaultClearingStones();
    }
    updateObjectMeta();
  };

  const startFreshScene = (): void => {
    wind.setStrength(state.windStrength);
    growNewScene(state.species, { ...createDefaultSky(), clouds: createDefaultClouds() });
    spawnEnchantedStarterObjects(currentTree, objectManager, groundClearing);
    updateObjectMeta();
    persistScene();
  };

  const stored = library.openLast();
  state.soundVolume = loadSoundVolume(store) ?? stored.scene?.soundVolume ?? state.soundVolume;
  if (state.soundVolume > 0.04) lastNonZeroVolume = state.soundVolume;
  audioEngine.setVolume(state.soundVolume);
  saveSoundVolume(store, state.soundVolume);

  if (stored.scene) loadSerializedScene(stored.scene);
  else startFreshScene();
  const history = new SceneHistory(captureScene());
  finishTreeSwitch();
  if (stored.unreadable) hud.showToast('Der zuletzt geöffnete Baum war leider nicht lesbar');

  state.subscribe((snap) => {
    const isMoveTool =
      snap.mode === 'edit' && snap.editTab === 'objects' && snap.activeObjectTool === 'move';
    if (!isMoveTool && objectEditor.getSelection()) objectEditor.select(null);
    hud.render(snap);
    editOverlay.setState(snap);
  });

  window.addEventListener('resize', () => {
    sceneManager.resize();
    editOverlay.resize();
    hud.render(state.getSnapshot());
  });

  window.addEventListener('keydown', (e) => {
    if (isModalOpen()) return;
    if (objectEditor.getSelection()) {
      if (e.key === 'Escape') objectEditor.select(null);
      else if (e.key === 'Delete') removeSelectedObject();
    }
    const shortcut = getHistoryShortcut(e);
    if (!shortcut) return;
    // Strg+Y würde sonst z. B. den Browser-Verlauf öffnen
    e.preventDefault();
    travelHistory(shortcut);
  });

  // Im Hintergrund stoppt der Browser nur das Bild, der Ton liefe sonst weiter
  document.addEventListener('visibilitychange', () => audioEngine.setPaused(document.hidden));

  const clock = new THREE.Clock();
  const showFps = new URLSearchParams(location.search).has('fps')
    ? createFpsDisplay(sceneManager.renderer)
    : null;
  let lastFrameAt = performance.now();
  const animate = (now: number): void => {
    requestAnimationFrame(animate);
    sceneManager.reportFrameTime(now - lastFrameAt);
    showFps?.(now - lastFrameAt);
    lastFrameAt = now;
    const dt = Math.min(clock.getDelta(), 0.05);
    terrainEditor.update(dt);
    wind.update(dt);
    skySystem.update(wind.elapsed);
    cloudSystem.update(dt, wind);
    stormCloudSystem.update(dt, wind);
    mistSystem.update(dt, wind.elapsed, wind);
    rainbowSystem.update(wind.elapsed);
    auroraSystem.update(wind.elapsed);
    weatherSystem.update(dt, wind.elapsed, wind);
    groundClearing.update(dt);
    waterSurface.update(dt);
    currentTree?.updateSnowVisibility?.(snowUniform.value);
    currentTree?.update(dt);
    shedLeaves.update(dt, wind, snowUniform.value);
    objectManager.update(dt, wind.elapsed);
    cutOpenings();
    audioEngine.update(dt, wind.elapsed);
    sceneManager.update(dt);
    hud.setViewShifted(sceneManager.isViewShifted());
    sceneManager.render();
    editOverlay.render();
    objectToolbar.place(objectEditor.getMark(), objectEditor.isDragging());
  };
  requestAnimationFrame(animate);
}

function spawnEnchantedStarterObjects(
  tree: GeneratedTree | null,
  objectManager: SceneObjectManager,
  ground: GroundClearing
): void {
  if (!tree) return;
  const skel = tree.skeleton;

  if (skel.perchPoints.length > 0) {
    const sortedFront = [...skel.perchPoints].sort((a, b) => b.position.z - a.position.z);
    const owlPerch = sortedFront[0];
    objectManager.spawnFromPlacement('owl', { perchPoint: owlPerch }, 501);

    for (let i = 1; i <= 2; i++) {
      const spPerch = sortedFront[Math.min(i * 3, sortedFront.length - 1)];
      objectManager.spawnFromPlacement('sparrow', { perchPoint: spPerch }, 600 + i * 17);
    }
  }

  const mushSpots = [
    { x: -0.9, z: 0.7 },
    { x: 0.85, z: 0.65 },
    { x: 0.15, z: 1.05 }
  ].map((p) => ({
    position: new THREE.Vector3(p.x, ground.getHeightAt(p.x, p.z) + 0.03, p.z),
    normal: new THREE.Vector3(0, 1, 0)
  }));
  objectManager.spawnFromPlacement('mushroom', { surfaceHits: mushSpots }, 707);

  objectManager.spawnFromPlacement(
    'firefly',
    {
      volumeZone: {
        center: new THREE.Vector3(0, 4.4, 0.2),
        radiusX: 3.4,
        radiusY: 2.3,
        radiusZ: 2.8
      }
    },
    808
  );
}

bootstrap();
