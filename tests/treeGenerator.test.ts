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

  it('verknüpft jedes Segment mit dem Segment, aus dem es herauswächst', () => {
    for (const { id } of SPECIES_LIST) {
      const { segments } = generateTreeFromSketch(id, createPresetSketch(id), 1337).skeleton;
      const byId = new Map(segments.map((s) => [s.id, s]));
      for (const seg of segments) {
        if (seg.parentId === null) expect(seg.start.y).toBeLessThan(0.01);
        else expect(byId.get(seg.parentId)!.end.distanceTo(seg.start)).toBeLessThan(1e-6);
      }
    }
  });

  it.each(['oak', 'willow', 'birch'] as const)(
    'lässt auch eine weit neben dem Stamm gezeichnete Krone voll austreiben (%s)',
    (species) => {
      const crownAt = (cx: number) =>
        Array.from({ length: 30 }, (_, i) => {
          const a = (i / 29) * Math.PI * 2;
          return { x: cx + 1.8 * Math.cos(a), y: 5.7 + 2.2 * Math.sin(a) };
        });
      const trunk = [
        [{ x: -4, y: 0 }, { x: -4, y: 4 }],
        [{ x: -4, y: 3 }, { x: -5, y: 4 }]
      ];
      const grow = (cx: number) =>
        generateTreeFromSketch(species, { canopyStrokes: [crownAt(cx)], trunkStrokes: trunk }, 1);
      const inCrown = (tree: ReturnType<typeof grow>, cx: number) =>
        tree.skeleton.segments.filter(
          (s) => !s.isTrunk && Math.abs(s.end.x - cx) < 2.3 && Math.abs(s.end.y - 5.7) < 2.7
        ).length;

      const near = inCrown(grow(-4), -4);
      const far = inCrown(grow(4), 4);
      expect(near).toBeGreaterThan(20);
      expect(far).toBeGreaterThan(near * 0.5);
    }
  );
});
