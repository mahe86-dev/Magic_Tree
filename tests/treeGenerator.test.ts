import { describe, expect, it } from 'vitest';
import { createPresetSketch, SPECIES_LIST } from '../src/tree/species';
import { generateTreeFromSketch } from '../src/tree/TreeGenerator';

describe('TreeGenerator (alle 4 Baumarten)', () => {
  for (const cfg of SPECIES_LIST) {
    it(`generiert ein valides 3D-Skelett mit Sitzpunkten & Laub für ${cfg.name} (${cfg.id})`, () => {
      const sketch = createPresetSketch(cfg.id);
      const tree = generateTreeFromSketch(cfg.id, sketch, 1234);

      expect(tree.skeleton.species).toBe(cfg.id);
      expect(tree.skeleton.nodes.length).toBeGreaterThan(15);
      expect(tree.skeleton.segments.length).toBeGreaterThan(14);
      expect(tree.skeleton.perchPoints.length).toBeGreaterThan(0);
      expect(tree.skeleton.rootPoints.length).toBeGreaterThan(0);
      expect(tree.foliageMeshes.length).toBeGreaterThan(0);

      // Trauerweide besitzt zusätzlich hängende Zweigvorhänge
      if (cfg.id === 'willow') {
        expect(tree.foliageMeshes.length).toBeGreaterThanOrEqual(2);
      }

      // Keine NaN-Werte in Astkoordinaten oder Radien
      for (const seg of tree.skeleton.segments) {
        expect(Number.isFinite(seg.start.x)).toBe(true);
        expect(Number.isFinite(seg.end.y)).toBe(true);
        expect(seg.radiusStart).toBeGreaterThan(0);
        expect(seg.radiusEnd).toBeGreaterThan(0);
      }

      tree.dispose();
    });

    it(`unterstützt umschaltbares Laub ('abstract' vs 'realistic') mit identischem Ast-Skelett für ${cfg.name}`, () => {
      const sketch = createPresetSketch(cfg.id);
      const abstractTree = generateTreeFromSketch(cfg.id, sketch, 1234, undefined, undefined, 'abstract');
      const realisticTree = generateTreeFromSketch(cfg.id, sketch, 1234, undefined, undefined, 'realistic');

      expect(realisticTree.skeleton.segments.length).toBe(abstractTree.skeleton.segments.length);
      expect(realisticTree.skeleton.perchPoints.length).toBe(abstractTree.skeleton.perchPoints.length);
      expect(realisticTree.foliageMeshes.length).toBe(abstractTree.foliageMeshes.length);

      abstractTree.dispose();
      realisticTree.dispose();
    });
  }
});
