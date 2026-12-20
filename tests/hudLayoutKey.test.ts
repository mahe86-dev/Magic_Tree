import { describe, expect, it } from 'vitest';
import { AppState } from '../src/core/AppState';
import { getHudLayoutKey } from '../src/ui/HudController';

describe('HUD-Neuaufbau', () => {
  const keyAfter = (change: (s: AppState) => void): string => {
    const state = new AppState();
    change(state);
    return getHudLayoutKey(state.getSnapshot());
  };
  const base = keyAfter(() => {});

  it('baut beim Ziehen an Reglern nichts neu auf (sonst reißt der Regler ab)', () => {
    expect(keyAfter((s) => s.setWindStrength(0.1))).toBe(base);
    expect(keyAfter((s) => s.setSoundVolume(0))).toBe(base);
    expect(keyAfter((s) => s.setEditAngleDeg(135))).toBe(base);
  });

  it('baut bei jeder sichtbaren Änderung neu auf', () => {
    const changes: Array<(s: AppState) => void> = [
      (s) => (s.treeName = 'Omas Birke'),
      (s) => s.setMode('edit'),
      (s) => s.setEditTab('sky'),
      (s) => s.setEditTab('terrain'),
      (s) => s.setTerrainTool('lower'),
      (s) => s.setTerrainBrushSize('large'),
      (s) => (s.hasTerrain = true),
      (s) => (s.hasWater = true),
      (s) => s.setSpecies('pine'),
      (s) => s.setFoliageStyle('abstract'),
      (s) => s.setTreeBrush('trunk'),
      (s) => s.setObjectCategory('plants'),
      (s) => s.setActiveObjectTool('erase'),
      (s) => s.setSkyCategory('effects'),
      (s) => s.setSkyTool('aurora'),
      (s) => s.setAuroraPalette('rose'),
      (s) => (s.sky.mood = 'dawn'),
      (s) => (s.sky.season = 'autumn'),
      (s) => (s.sky.body = 'moon'),
      (s) => (s.sky.weather = 'rain'),
      (s) => (s.canUndo = true),
      (s) => (s.canRedo = true),
      (s) => (s.objectCount = 1),
      (s) => (s.activeCategoryCount = 1)
    ];
    const keys = changes.map(keyAfter);
    expect(keys).not.toContain(base);
    expect(new Set(keys).size).toBe(changes.length);
  });
});
