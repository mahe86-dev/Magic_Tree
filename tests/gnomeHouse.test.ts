import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { WindSystem } from '../src/core/WindSystem';
import { ObjectEditor } from '../src/editor/ObjectEditor';
import { mapTapToBarkHits, projectWorldToScreen } from '../src/editor/ProjectionMapper';
import { getShortGrassSpots } from '../src/objects/grassClearance';
import { SceneObjectManager } from '../src/objects/ObjectRegistry';
import { createDefaultObjectRegistry } from '../src/objects/plugins';
import type { SurfaceSpot } from '../src/objects/treeAttachment';
import type { PlacedObjectInstance } from '../src/objects/types';
import { BarkRelief } from '../src/tree/barkCut';
import { createPresetSketch } from '../src/tree/species';
import { generateTreeFromSketch } from '../src/tree/TreeGenerator';
import type { GeneratedTree, TreeSpeciesId } from '../src/tree/types';

const registry = createDefaultObjectRegistry();
const SPECIES: TreeSpeciesId[] = ['oak', 'willow', 'pine', 'birch'];
const GROUND_Y = 0.08;

function grow(species: TreeSpeciesId, seed = 1337): GeneratedTree {
  const tree = generateTreeFromSketch(species, createPresetSketch(species), seed);
  tree.group.updateMatrixWorld(true);
  return tree;
}
const trees = new Map(SPECIES.map((species) => [species, grow(species)]));

function createScene(species: TreeSpeciesId) {
  const world = { tree: trees.get(species)!, night: false, snow: { value: 0 } };
  const manager = new SceneObjectManager(new THREE.Scene(), registry, {
    getSkeleton: () => world.tree.skeleton,
    getBark: () => world.tree.barkGeometry,
    wind: new WindSystem(),
    isNight: () => world.night,
    getGroundHeight: () => GROUND_Y,
    snowUniform: world.snow
  });
  const size = 800;
  /** Tippt aus der Richtung `angle` auf die Stammmitte in Höhe `y` */
  const cameraAt = (angle: number, y: number): THREE.PerspectiveCamera => {
    const { x, z } = getAxis(world.tree, y);
    const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 200);
    camera.position.set(x + Math.sin(angle) * 17, y + 1.5, z + Math.cos(angle) * 17);
    camera.lookAt(x, y, z);
    camera.updateMatrixWorld(true);
    return camera;
  };
  const tap = (id: string, angle: number, y: number): PlacedObjectInstance | null => {
    const center = { x: size / 2, y: size / 2 };
    const hits = mapTapToBarkHits(center, world.tree.barkMesh, cameraAt(angle, y), size, size);
    return manager.spawnFromPlacement(id, { surfaceHits: hits }, 42);
  };
  return { world, manager, tap, cameraAt, size };
}

/** Mitte des Hauptstamms in dieser Höhe */
function getAxis({ skeleton }: GeneratedTree, y: number): THREE.Vector3 {
  const trunk = skeleton.segments.filter((s) => s.isTrunk && s.depth === 0);
  const seg = trunk.find((s) => s.start.y <= y && s.end.y >= y) ?? trunk[0];
  const t = THREE.MathUtils.clamp((y - seg.start.y) / (seg.end.y - seg.start.y), 0, 1);
  return seg.start.clone().lerp(seg.end, t);
}

/** Nur die Dreiecke, die wirklich gezeichnet werden */
function createDrawnGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const drawn = new THREE.BufferGeometry();
  drawn.setAttribute('position', geometry.attributes.position);
  drawn.setIndex([...geometry.index!.array.slice(0, geometry.drawRange.count)]);
  return drawn;
}

const spotOf = (inst: PlacedObjectInstance): SurfaceSpot => (inst.data.spots as SurfaceSpot[])[0];
const ANGLES = Array.from({ length: 24 }, (_, i) => (i / 24) * Math.PI * 2);

describe('Wichteltür', () => {
  it.each(SPECIES)('%s: steht rund um den Stamm auf dem Boden, nie hinter einer Wurzel', (species) => {
    const { tap, world } = createScene(species);
    const roots = world.tree.skeleton.segments.filter((s) => s.isTrunk && s.depth === 1 && s.end.y < 0.2);
    expect(roots.length).toBeGreaterThan(3);
    for (const angle of ANGLES) {
      const door = tap('gnome-door', angle, 0.55);
      expect(door, `${angle}`).not.toBeNull();
      const { y, nx, ny, nz } = spotOf(door!);
      const radius = door!.object3D.scale.x;
      expect(y - radius - GROUND_Y).toBeGreaterThan(0);
      expect(y - radius - GROUND_Y).toBeLessThan(0.05);
      expect(ny).toBe(0);
      const facing = Math.atan2(nx, nz);
      // Sie schaut weiter ungefähr dorthin, wo man sie hingetippt hat
      const turned = Math.abs(THREE.MathUtils.euclideanModulo(facing - angle + Math.PI, Math.PI * 2) - Math.PI);
      expect(turned).toBeLessThan(0.65);
      for (const root of roots) {
        const direction = Math.atan2(root.end.x - root.start.x, root.end.z - root.start.z);
        const gap = Math.abs(THREE.MathUtils.euclideanModulo(facing - direction + Math.PI, Math.PI * 2) - Math.PI);
        expect(gap, `${angle}`).toBeGreaterThan(0.25);
      }
    }
  });

  it('bleibt oben am Stamm hängen und bekommt dort einen Holztritt statt Trittsteinen', () => {
    const { tap } = createScene('oak');
    const high = tap('gnome-door', 0, 2)!;
    expect(spotOf(high).y).toBeGreaterThan(1.7);
    const depthOf = (inst: PlacedObjectInstance): number => {
      inst.object3D.updateMatrixWorld(true);
      return new THREE.Box3().setFromObject(inst.object3D).max.z - spotOf(inst).z;
    };
    // Die Steine reichen ein gutes Stück in die Wiese, der Tritt nicht
    expect(depthOf(high)).toBeLessThan(0.4);
    expect(depthOf(tap('gnome-door', 0, 0.55)!)).toBeGreaterThan(0.5);
  });

  it('hält das Gras vor der Schwelle kurz, aber nur unten', () => {
    const { tap } = createScene('oak');
    const flat = (): number => GROUND_Y;
    const door = tap('gnome-door', 0, 0.55)!;
    const spots = getShortGrassSpots([door], flat);
    expect(spots).toHaveLength(2);
    for (const { z } of spots) expect(z).toBeGreaterThan(spotOf(door).z);
    expect(getShortGrassSpots([tap('gnome-door', 0, 2)!], flat)).toEqual([]);
  });
});

describe('Sitz im Stamm', () => {
  it.each(SPECIES)('%s: Tür und Fenster stecken in der Rinde, und nichts davon liegt vor ihnen', (species) => {
    const { tap, manager, world } = createScene(species);
    for (const [id, y] of [['gnome-door', 0.55], ['gnome-window', 2.6]] as const) {
      for (const angle of ANGLES.filter((_, i) => i % 4 === 0)) {
        const inst = tap(id, angle, y);
        if (!inst) continue;
        const { x, z, nx, nz } = spotOf(inst);
        const { position, scale } = inst.object3D;
        // Vorderkante der Einfassung, gemessen von der Rinde in der Mitte
        const depth = ((position.x - x) * nx + (position.z - z) * nz) / scale.x;
        expect(depth).toBeLessThan(0.26);
        expect(depth).toBeGreaterThan(-0.6);

        world.tree.cutOpenings(manager.getOpenings());
        inst.object3D.updateMatrixWorld(true);
        const relief = new BarkRelief(
          createDrawnGeometry(world.tree.barkMesh.geometry),
          inst.object3D.matrixWorld.clone().invert(),
          1.3,
          0.05,
          inst.opening!.front
        );
        for (let i = 0; i < 40; i++) {
          const [turn, r] = [i * 2.4, Math.sqrt(i / 40) * 1.18];
          expect(relief.getHeight(Math.sin(turn) * r, Math.cos(turn) * r), `${id} ${angle}`).toBeNull();
        }
        manager.removeById(inst.id);
      }
    }
    world.tree.cutOpenings([]);
    expect(world.tree.barkMesh.geometry).toBe(world.tree.barkGeometry);
  });
});

describe('Fenster am Stamm', () => {
  it.each(SPECIES)('%s: sitzt an der Rinde und schaut dorthin, wo man hintippt', (species) => {
    const { tap, world } = createScene(species);
    let placed = 0;
    for (const angle of ANGLES) {
      const window = tap('gnome-window', angle, 2.6);
      if (!window) continue;
      placed++;
      const { x, y, z, nx, nz } = spotOf(window);
      const facing = new THREE.Vector3(nx, 0, nz);
      expect(facing.dot(new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle)))).toBeGreaterThan(0.5);
      const ray = new THREE.Raycaster(new THREE.Vector3(x, y, z).addScaledVector(facing, 0.05), facing.negate());
      const [hit] = ray.intersectObject(world.tree.barkMesh, true);
      expect(hit.distance).toBeLessThan(0.2);
      // Glas und Vorhänge liegen vor der Rinde, die Einfassung reicht bis in den Stamm hinein
      window.object3D.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(window.object3D);
      expect(box.containsPoint(hit.point)).toBe(true);
    }
    // Vereinzelt wächst genau dort ein Ast heraus
    expect(placed).toBeGreaterThan(18);
  });

  it('nimmt den Stamm hinter einem dünnen Zweig und lehnt dünne Zweige allein ab', () => {
    const { manager, world } = createScene('oak');
    const twig = world.tree.skeleton.segments.find((s) => !s.isTrunk && s.radiusStart < 0.12 && s.end.y > 5)!;
    const axis = getAxis(world.tree, 1.6);
    const onTwig = { position: twig.start.clone(), normal: new THREE.Vector3(0, 0, 1) };
    const onTrunk = { position: axis.clone().setZ(axis.z + 0.66), normal: new THREE.Vector3(0, 0, 1) };
    expect(manager.spawnFromPlacement('gnome-window', { surfaceHits: [onTwig] })).toBeNull();
    expect(manager.spawnFromPlacement('gnome-window', { surfaceHits: [] })).toBeNull();
    const window = manager.spawnFromPlacement('gnome-window', { surfaceHits: [onTwig, onTrunk] })!;
    expect(spotOf(window).y).toBeCloseTo(1.6, 2);
  });

  it('leuchtet nachts und verliert im Winter die Blumen', () => {
    const { tap, world, manager } = createScene('oak');
    // Mit diesem Startwert hat das Fenster einen Blumenkasten
    const window = tap('gnome-window', 0, 1.5)!;
    const { geometry, material } = window.object3D.children[0] as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.MeshStandardMaterial
    >;
    const shader = { uniforms: {} as Record<string, { value: number }>, vertexShader: '', fragmentShader: '' };
    material.onBeforeCompile(shader as never, null as never);
    const run = (): number => {
      for (let i = 0; i < 90; i++) manager.update(1 / 30, i / 30);
      return shader.uniforms.uGlow.value;
    };
    const day = run();
    world.night = true;
    expect(run()).toBeGreaterThan(day * 2);
    expect(geometry.drawRange.count).toBe(Infinity);
    world.snow.value = 1;
    run();
    expect(geometry.drawRange.count).toBeLessThan(geometry.index!.count);
    expect(geometry.drawRange.count).toBeGreaterThan(geometry.index!.count * 0.5);
  });
});

describe('Tür und Fenster bei Änderungen', () => {
  it('wandern nicht, wenn derselbe Baum noch einmal wächst, und folgen einem neuen', () => {
    const { tap, manager, world } = createScene('oak');
    tap('gnome-door', 0.4, 0.55);
    tap('gnome-window', 2, 1.6);
    // Schräger Hauptast: Dort liegt der nächste Punkt der Mittellinie seitlich versetzt
    const bough = world.tree.skeleton.segments.find((s) => !s.isTrunk && s.radiusEnd > 0.25 && s.end.x < -1)!;
    const middle = bough.start.clone().lerp(bough.end, 0.4);
    const onBough = middle.clone().setZ(middle.z + (bough.radiusStart + bough.radiusEnd) / 2);
    expect(
      manager.spawnFromPlacement('gnome-window', {
        surfaceHits: [{ position: onBough, normal: new THREE.Vector3(0, 0, 1) }]
      })
    ).not.toBeNull();

    const before = manager.getAll().map((inst) => ({ ...spotOf(inst) }));
    for (let i = 0; i < 4; i++) {
      const previous = world.tree.skeleton;
      world.tree = grow('oak');
      manager.notifyTreeChanged(world.tree.skeleton, previous);
    }
    manager.getAll().forEach((inst, i) => {
      const { x, y, z } = spotOf(inst);
      expect(Math.hypot(x - before[i].x, y - before[i].y, z - before[i].z)).toBeLessThan(0.02);
    });

    const previous = world.tree.skeleton;
    world.tree = grow('birch');
    manager.notifyTreeChanged(world.tree.skeleton, previous);
    expect(manager.getAll()).toHaveLength(3);
    for (const inst of manager.getAll()) {
      const { x, y, z, nx, nz } = spotOf(inst);
      const outside = new THREE.Vector3(x + nx * 0.05, y, z + nz * 0.05);
      const [hit] = new THREE.Raycaster(outside, new THREE.Vector3(-nx, 0, -nz)).intersectObject(
        world.tree.barkMesh,
        true
      );
      expect(hit?.distance).toBeLessThan(0.2);
      // An der schlanken Birke fällt alles kleiner aus
      expect(inst.object3D.scale.x).toBeLessThan(0.25);
    }
  });

  it('lassen sich speichern und unverändert wieder laden', () => {
    const { tap, manager } = createScene('willow');
    tap('gnome-door', 1, 0.55);
    tap('gnome-window', 1, 1.7);
    const saved = JSON.parse(JSON.stringify(manager.serialize()));
    const transforms = manager.getAll().map((i) => i.object3D.position.toArray());
    manager.loadSerialized(saved);
    expect(JSON.parse(JSON.stringify(manager.serialize()))).toEqual(saved);
    expect(manager.getAll().map((i) => i.object3D.position.toArray())).toEqual(transforms);
  });

  it('gleiten beim Ziehen am Stamm entlang; eine Tür rastet unten auf dem Boden ein', () => {
    const { tap, manager, world, cameraAt, size } = createScene('oak');
    const camera = cameraAt(0, 1.5);
    const editor: ObjectEditor = new ObjectEditor({
      objects: manager,
      getCamera: () => camera,
      getSize: () => ({ width: size, height: size }),
      getTree: () => world.tree,
      groundMesh: new THREE.Mesh(new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2)),
      ground: {
        getHeightAt: () => GROUND_Y,
        getNormalAt: () => new THREE.Vector3(0, 1, 0),
        isWater: () => false,
        findShore: (x, z) => ({ x, z }),
        findWater: () => null
      },
      onCommit: () => editor.refresh(),
      onSelectionChange: () => {},
      onMessage: () => {}
    });
    const door = tap('gnome-door', 0, 2)!;
    editor.select(door.id);
    const from = projectWorldToScreen(door.anchorPosition, camera, size, size);
    const target = getAxis(world.tree, 0.6);
    const to = projectWorldToScreen(target.setZ(target.z + 0.7), camera, size, size);
    editor.pointerDown(1, from);
    editor.pointerMove(1, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
    editor.pointerMove(1, to);
    editor.pointerUp(1);
    const moved = manager.getById(door.id)!;
    expect(spotOf(moved).y - moved.object3D.scale.x - GROUND_Y).toBeLessThan(0.05);

    // Eine Kopie steht daneben und überlappt nicht
    editor.duplicate();
    const [, copy] = manager.getAll();
    const [a, b] = [spotOf(moved), spotOf(copy)];
    expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThan(moved.object3D.scale.x * 2);
  });
});
