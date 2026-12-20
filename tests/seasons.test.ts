import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AppState } from '../src/core/AppState';
import { copySky, diffScenes, SceneHistory, type SceneSnapshot } from '../src/core/History';
import { WindSystem } from '../src/core/WindSystem';
import { createFootprintTest } from '../src/environment/footprints';
import { GroundClearing } from '../src/environment/GroundClearing';
import { ShedLeaves } from '../src/environment/ShedLeaves';
import { getBlossomLook, getLeafLook, getShedLook, SEASONS } from '../src/tree/seasons';
import { createPresetSketch, SPECIES_LIST } from '../src/tree/species';
import { generateTreeFromSketch } from '../src/tree/TreeGenerator';
import type { FoliageStyle, GeneratedTree, Season, TreeSpeciesId } from '../src/tree/types';

const ALL_SPECIES = SPECIES_LIST.map((s) => s.id);
const LEAFY = ['oak', 'willow', 'birch'] as const;

const grow = (
  species: TreeSpeciesId,
  season: Season = 'summer',
  style: FoliageStyle = 'realistic'
): GeneratedTree =>
  generateTreeFromSketch(species, createPresetSketch(species), 1337, undefined, undefined, style, season);

const run = (tree: GeneratedTree, seconds: number) => {
  for (let t = 0; t < seconds; t += 1 / 30) tree.update(1 / 30);
};

const part = (tree: GeneratedTree, name: string) =>
  tree.group.getObjectByName(name) as THREE.InstancedMesh | undefined;

/** Was vom Baum zu sehen ist: Name → Anzahl gezeigter Instanzen */
const visibleParts = (tree: GeneratedTree) => {
  const out: Record<string, number> = {};
  tree.group.traverse((o) => {
    if (o instanceof THREE.InstancedMesh && o.visible) out[o.name] = o.count;
  });
  return out;
};

const averageColor = (mesh: THREE.InstancedMesh) => {
  const arr = mesh.instanceColor!.array;
  const sum = [0, 0, 0];
  for (let i = 0; i < arr.length; i++) sum[i % 3] += arr[i];
  return new THREE.Color(...(sum.map((v) => v / (arr.length / 3)) as [number, number, number]));
};

describe('Jahreszeiten-Farben', () => {
  it.each(ALL_SPECIES)('haben für %s in jeder Jahreszeit genauso viele Farben wie im Sommer', (id) => {
    const summer = getLeafLook(id, 'summer').colors;
    for (const season of SEASONS) {
      expect(getLeafLook(id, season).colors).toHaveLength(summer.length);
    }
    expect(getBlossomLook(id).colors.length).toBeGreaterThan(0);
  });

  it('lassen nur die Nadelbäume im Winter grün', () => {
    for (const id of LEAFY) expect(getLeafLook(id, 'winter').share).toBe(0);
    expect(getLeafLook('pine', 'winter').share).toBe(1);
  });
});

describe('Laub im Jahreslauf', () => {
  it.each(LEAFY)('%s färbt sich im Herbst rötlich und ist im Winter kahl mit feinen Zweigen', (id) => {
    const tree = grow(id);
    const leaves = part(tree, 'TreeFoliage')!;
    const full = leaves.count;
    const green = averageColor(leaves);
    expect(green.g).toBeGreaterThan(green.r);

    tree.setSeason('autumn', false);
    const warm = averageColor(leaves);
    expect(warm.r).toBeGreaterThan(warm.g);
    expect(leaves.count).toBeLessThan(full);
    expect(leaves.count).toBeGreaterThan(full * 0.7);

    tree.setSeason('winter', false);
    const shown = visibleParts(tree);
    expect(shown.TreeFoliage).toBeUndefined();
    expect(shown.WillowCurtains).toBeUndefined();
    expect(shown.BareTwigs).toBeGreaterThan(50);
    expect(shown.BareStrands !== undefined).toBe(id === 'willow');
    tree.dispose();
  });

  it('die Kiefer behält im Winter alle Nadeln', () => {
    const tree = grow('pine');
    const before = visibleParts(tree);
    tree.setSeason('winter', false);
    expect(visibleParts(tree)).toEqual(before);
    tree.dispose();
  });

  it.each(ALL_SPECIES)('%s blüht nur im Frühling', (id) => {
    const tree = grow(id);
    expect(visibleParts(tree).TreeBlossoms).toBeUndefined();
    tree.setSeason('spring', false);
    expect(visibleParts(tree).TreeBlossoms).toBeGreaterThan(20);
    tree.setSeason('summer', false);
    expect(visibleParts(tree).TreeBlossoms).toBeUndefined();
    tree.dispose();
  });

  it.each(ALL_SPECIES)('%s sieht nach einem ganzen Jahr wieder genau wie vorher aus', (id) => {
    const tree = grow(id);
    const shown = visibleParts(tree);
    const colors = part(tree, 'TreeFoliage')!.instanceColor!.array.slice();
    for (const season of ['autumn', 'winter', 'spring', 'summer'] as const) {
      tree.setSeason(season, true);
      run(tree, 3);
    }
    expect(visibleParts(tree)).toEqual(shown);
    expect(part(tree, 'TreeFoliage')!.instanceColor!.array).toEqual(colors);
    tree.dispose();
  });

  it.each(['realistic', 'abstract'] as const)(
    'ein im Winter gewachsener Baum gleicht einem, der in den Winter gewechselt ist (%s)',
    (style) => {
      for (const id of ALL_SPECIES) {
        const grown = grow(id, 'winter', style);
        const changed = grow(id, 'summer', style);
        changed.setSeason('winter', false);
        expect(visibleParts(grown)).toEqual(visibleParts(changed));
        // Äste und Sitzplätze der Tiere dürfen nicht von der Jahreszeit abhängen
        const summer = grow(id, 'summer', style).skeleton;
        expect(grown.skeleton.perchPoints.map((p) => p.position)).toEqual(
          summer.perchPoints.map((p) => p.position)
        );
      }
    }
  );

  it('wechselt sanft und kommt auch bei schnellem Umschalten richtig an', () => {
    const tree = grow('oak');
    const leaves = part(tree, 'TreeFoliage')!;
    const full = leaves.count;
    tree.setSeason('winter', true);
    expect(leaves.count).toBe(full);
    run(tree, 1.2);
    const midway = leaves.count;
    expect(midway).toBeGreaterThan(0);
    expect(midway).toBeLessThan(full);

    // Mitten im Laubfall zurück: Es geht vom gezeigten Stand aus weiter, ohne Sprung
    tree.setSeason('summer', true);
    tree.update(0.001);
    expect(Math.abs(leaves.count - midway)).toBeLessThan(full * 0.02);
    run(tree, 3);
    expect(leaves.count).toBe(full);
    expect(visibleParts(tree).BareTwigs).toBeUndefined();
    tree.dispose();
  });

  it('neues Laub treibt nach dem Winter sofort grün aus', () => {
    const tree = grow('oak', 'winter');
    tree.setSeason('spring', true);
    tree.update(0.1);
    const color = averageColor(part(tree, 'TreeFoliage')!);
    expect(color.g).toBeGreaterThan(color.r);
    tree.dispose();
  });

  it('dünnt das Laub in allen Bereichen der Krone gleichmäßig aus statt astweise', () => {
    const tree = grow('oak', 'autumn');
    const leaves = part(tree, 'TreeFoliage')!;
    const center = tree.skeleton.canopyBounds.getCenter(new THREE.Vector3());
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const areas = new Map<string, { gone: number; all: number }>();
    for (let i = 0; i < leaves.instanceMatrix.count; i++) {
      leaves.getMatrixAt(i, m);
      pos.setFromMatrixPosition(m).sub(center);
      const key = [pos.x > 0, pos.y > 0, pos.z > 0].join();
      const area = areas.get(key) ?? { gone: 0, all: 0 };
      area.all++;
      if (i >= leaves.count) area.gone++;
      areas.set(key, area);
    }
    const average = 1 - leaves.count / leaves.instanceMatrix.count;
    expect(areas.size).toBe(8);
    for (const { gone, all } of areas.values()) {
      expect(Math.abs(gone / all - average)).toBeLessThan(0.09);
    }
    tree.dispose();
  });

  it('die Weide behält alle kahlen Ruten, egal aus welcher Jahreszeit sie kommt', () => {
    const grown = grow('willow', 'winter');
    for (const season of ['spring', 'autumn'] as const) {
      const tree = grow('willow', season);
      tree.setSeason('winter', false);
      expect(visibleParts(tree)).toEqual(visibleParts(grown));
      tree.dispose();
    }
    grown.dispose();
  });

  it.each(LEAFY)('kahle Zweige wachsen an den Ästen von %s', (id) => {
    const tree = grow(id, 'winter');
    const twigs = part(tree, 'BareTwigs')!;
    const m = new THREE.Matrix4();
    const base = new THREE.Vector3();
    const nearest = new THREE.Vector3();
    const line = new THREE.Line3();
    for (let i = 0; i < twigs.count; i++) {
      twigs.getMatrixAt(i, m);
      base.setFromMatrixPosition(m);
      const distance = Math.min(
        ...tree.skeleton.segments.map((s) =>
          line.set(s.start, s.end).closestPointToPoint(base, true, nearest).distanceTo(base)
        )
      );
      expect(distance).toBeLessThan(0.001);
    }
    tree.dispose();
  });

  it('lässt nur das Herbstlaub warm durchscheinen, nicht die kahlen Zweige im Winter', () => {
    const tree = grow('birch');
    const glow = () =>
      (part(tree, 'TreeFoliage')!.material as THREE.MeshStandardMaterial).emissive.toArray();
    expect(glow()).toEqual([0, 0, 0]);
    tree.setSeason('autumn', true);
    run(tree, 3);
    expect(glow()[0]).toBeGreaterThan(0.02);
    tree.setSeason('winter', true);
    run(tree, 3);
    expect(glow()).toEqual([0, 0, 0]);
    tree.dispose();
  });

  it('gibt beim Entfernen auch Blüten und Zweige wieder frei', () => {
    const tree = grow('willow');
    tree.setSeason('spring', false);
    tree.setSeason('winter', false);
    const pending = new Set<string>();
    tree.group.traverse((o) => {
      if (!(o instanceof THREE.InstancedMesh)) return;
      pending.add(o.name);
      o.geometry.addEventListener('dispose', () => pending.delete(o.name));
    });
    expect(pending).toEqual(
      new Set(['TreeFoliage', 'WillowCurtains', 'TreeBlossoms', 'BareTwigs', 'BareStrands'])
    );
    tree.dispose();
    expect(pending.size).toBe(0);
  });
});

describe('Fallendes Laub', () => {
  const groundAt = (x: number, z: number) => Math.sin(x) * 0.1 + z * 0.02;
  const setup = (species: TreeSpeciesId, season: Season) => {
    const wind = new WindSystem();
    wind.setStrength(0.7);
    const shed = new ShedLeaves(new THREE.Scene(), groundAt);
    const tree = grow(species, season);
    shed.setTree(tree, season);
    const step = (seconds: number, snow = 0, check?: () => void) => {
      for (let t = 0; t < seconds; t += 1 / 30) {
        wind.update(1 / 30);
        shed.update(1 / 30, wind, snow);
        check?.();
      }
    };
    return { shed, step, tree };
  };
  const positions = (mesh: THREE.InstancedMesh) =>
    Array.from({ length: mesh.count }, (_, i) => {
      const m = new THREE.Matrix4();
      mesh.getMatrixAt(i, m);
      return new THREE.Vector3().setFromMatrixPosition(m);
    });

  it.each(['summer', 'winter'] as const)('im %s fällt nichts und liegt nichts', (season) => {
    const { shed, step } = setup('oak', season);
    step(12);
    expect(shed.fallingMesh.visible).toBe(false);
    expect(shed.litterMesh.visible).toBe(false);
  });

  it('im Herbst taumeln Blätter aus der Krone und landen auf dem Boden', () => {
    const { shed, step, tree } = setup('oak', 'autumn');
    const top = tree.skeleton.canopyBounds.max.y;
    let landed = 0;
    step(25, 0, () => {
      for (const p of positions(shed.fallingMesh)) {
        const above = p.y - groundAt(p.x, p.z);
        expect(above).toBeGreaterThan(0.029);
        expect(p.y).toBeLessThan(top + 0.5);
        if (above < 0.031) landed++;
      }
    });
    expect(shed.fallingMesh.count).toBeGreaterThan(15);
    expect(landed).toBeGreaterThan(100);
    expect(shed.litterMesh.count).toBe(getShedLook('oak', 'autumn')!.onGround);
  });

  it('nach dem Herbst landen die letzten Blätter, dann ist Ruhe', () => {
    const { shed, step } = setup('birch', 'autumn');
    step(15);
    shed.setSeason('summer');
    step(40);
    expect(shed.fallingMesh.visible).toBe(false);
    expect(shed.litterMesh.visible).toBe(false);
  });

  it('räumt vor dem Frühling das Herbstlaub weg, bevor Blütenblätter liegen', () => {
    const { shed, step } = setup('oak', 'autumn');
    step(4);
    const autumnLeaf = shed.litterMesh.geometry;
    shed.setSeason('spring');
    step(1);
    expect(shed.litterMesh.geometry).toBe(autumnLeaf);
    step(6);
    expect(shed.litterMesh.geometry).not.toBe(autumnLeaf);
    expect(shed.litterMesh.count).toBe(getShedLook('oak', 'spring')!.onGround);
  });

  it('lässt das Laub liegen, wenn dieselbe Jahreszeit noch einmal gesetzt wird', () => {
    const { shed, step } = setup('oak', 'autumn');
    step(4);
    const before = shed.litterMesh.count;
    shed.setSeason('autumn');
    step(0.5);
    expect(shed.litterMesh.count).toBe(before);
  });

  it('legt kein Laub unter Steine und holt es zurück, wenn der Stein weg ist', () => {
    const { shed, step } = setup('oak', 'autumn');
    step(4);
    const all = shed.litterMesh.count;
    const stone = { x: 1.4, z: 1.2, radiusX: 1.1, radiusZ: 0.7, rotY: 0.6 };
    shed.setFootprints([stone]);
    step(0.1);
    const isCovered = createFootprintTest([stone]);
    expect(shed.litterMesh.count).toBeLessThan(all);
    expect(positions(shed.litterMesh).some((p) => isCovered(p.x, p.z))).toBe(false);
    shed.setFootprints([]);
    step(0.1);
    expect(shed.litterMesh.count).toBe(all);
  });

  it('wird vom Schnee fast ganz begraben', () => {
    const { shed, step } = setup('oak', 'autumn');
    step(4);
    const before = shed.litterMesh.count;
    step(1, 1);
    expect(shed.litterMesh.count).toBeGreaterThan(0);
    expect(shed.litterMesh.count).toBeLessThan(before * 0.25);
  });

  it('liegt nach dem Öffnen eines Herbstbaums sofort da und ist nach dem Wechsel sofort weg', () => {
    const wind = new WindSystem();
    const shed = new ShedLeaves(new THREE.Scene(), groundAt);
    shed.setTree(grow('oak', 'autumn'), 'autumn');
    shed.settle(0);
    expect(shed.litterMesh.count).toBeGreaterThan(200);
    for (let i = 0; i < 600; i++) shed.update(1 / 30, wind, 0);
    expect(shed.fallingMesh.count).toBeGreaterThan(0);

    shed.setTree(grow('oak', 'winter'), 'winter');
    shed.settle(1);
    expect(shed.litterMesh.visible).toBe(false);
    shed.update(1 / 60, wind, 1);
    expect(shed.fallingMesh.visible).toBe(false);
  });

  it('von der Kiefer fallen keine Laubblätter', () => {
    const { shed, step } = setup('pine', 'autumn');
    step(15);
    expect(shed.fallingMesh.visible).toBe(false);
    expect(shed.litterMesh.visible).toBe(true);
  });
});

describe('Boden in den Jahreszeiten', () => {
  it('verfärbt sich im Herbst und wird danach wieder wie im Sommer', () => {
    const ground = new GroundClearing(new THREE.Scene(), new WindSystem());
    const color = (ground.groundMesh.material as THREE.MeshStandardMaterial).color;
    const run = (season: Season) => {
      ground.setSeason(season);
      for (let i = 0; i < 400; i++) ground.update(1 / 30);
      return color.toArray();
    };
    expect(run('summer')).toEqual([1, 1, 1]);
    const [r, g] = run('autumn');
    expect(r).toBeGreaterThan(g);
    run('summer').forEach((v) => expect(v).toBeCloseTo(1, 4));
  });
});

describe('Boden nach dem Öffnen eines anderen Baums', () => {
  it('zeigt Schnee und Farben ohne Übergang', () => {
    const snow = { value: 0 };
    const ground = new GroundClearing(new THREE.Scene(), new WindSystem(), snow);
    const color = (ground.groundMesh.material as THREE.MeshStandardMaterial).color;
    ground.setSeason('winter');
    ground.setSnowTarget(true);
    ground.settle();
    const settled = color.toArray();
    expect(snow.value).toBe(1);
    for (let i = 0; i < 100; i++) ground.update(1 / 30);
    color.toArray().forEach((v, i) => expect(v).toBeCloseTo(settled[i], 6));

    ground.setSeason('summer');
    ground.setSnowTarget(false);
    ground.settle();
    expect(snow.value).toBe(0);
    expect(color.toArray()).toEqual([1, 1, 1]);
  });
});

describe('Jahreszeit im Verlauf', () => {
  it('ist ein eigener Schritt, der weder Baum noch Objekte neu aufbaut', () => {
    const sketch = createPresetSketch('oak');
    const scene = (season: Season): SceneSnapshot => ({
      species: 'oak',
      foliageStyle: 'realistic',
      treeSeed: 1,
      treeSketch: sketch,
      draftSketch: sketch,
      sky: { ...copySky(new AppState().sky), season },
      objects: [],
      terrain: '',
      water: ''
    });
    const history = new SceneHistory(scene('summer'));
    expect(history.record({ area: 'sky', done: 'Herbst', undone: 'Sommer' }, scene('autumn'))).toBe(true);
    const back = history.undo()!.target;
    expect(back.sky.season).toBe('summer');
    expect(diffScenes(scene('autumn'), back)).toMatchObject({ sky: true, tree: false, objects: false });
  });
});
