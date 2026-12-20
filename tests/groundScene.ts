import * as THREE from 'three';
import { WindSystem } from '../src/core/WindSystem';
import { projectWorldToScreen } from '../src/editor/ProjectionMapper';
import { TerrainEditor } from '../src/editor/TerrainEditor';
import { GroundClearing, type GroundTool } from '../src/environment/GroundClearing';
import { findGroundContacts, type TerrainTool } from '../src/environment/TerrainMap';
import { GroundFollower } from '../src/objects/groundFollow';
import { SceneObjectManager } from '../src/objects/ObjectRegistry';
import { createDefaultObjectRegistry } from '../src/objects/plugins';
import type { PlacedObjectInstance, PlacementPayload } from '../src/objects/types';
import { createPresetSketch } from '../src/tree/species';
import { generateTreeFromSketch } from '../src/tree/TreeGenerator';

export const registry = createDefaultObjectRegistry();
export const tree = generateTreeFromSketch('oak', createPresetSketch('oak'), 1337);
export const contacts = findGroundContacts(tree.skeleton.nodes);

/** Lichtung mit einer Eiche und Helfern zum Aufstellen und Formen */
export function createScene() {
  const ground = new GroundClearing(new THREE.Scene(), new WindSystem());
  ground.setTreeContacts(contacts);
  for (const p of tree.skeleton.perchPoints) p.occupiedBy = null;
  const objects = new SceneObjectManager(new THREE.Scene(), registry, {
    getSkeleton: () => tree.skeleton,
    wind: new WindSystem(),
    isNight: () => false,
    getGroundHeight: (x, z) => ground.getHeightAt(x, z)
  });
  const hit = (x: number, z: number) => ({
    position: new THREE.Vector3(x, ground.getHeightAt(x, z), z),
    normal: ground.getNormalAt(x, z)
  });
  const place = (id: string, x: number, z: number): PlacedObjectInstance => {
    const payload: PlacementPayload = {
      surfaceHits: [hit(x, z), hit(x + 0.8, z)],
      perchPoint: tree.skeleton.perchPoints.find((p) => p.occupiedBy === null),
      stoneShape: {
        position: new THREE.Vector3(x, ground.getHeightAt(x, z) - 0.04, z),
        radiusX: 0.6,
        radiusY: 0.5,
        radiusZ: 0.5,
        rotY: 0.3
      },
      volumeZone: { center: new THREE.Vector3(x, 2, z), radiusX: 1, radiusY: 1, radiusZ: 1 }
    };
    return objects.spawnFromPlacement(id, payload, 42)!;
  };
  const sculpt = (tool: TerrainTool, x: number, z: number, radius: number, seconds: number) => {
    const follower = new GroundFollower(objects, ground, ground.snapshotShape());
    for (let i = 0; i < seconds * 60; i++) ground.sculpt(tool, [{ x, z }], radius, 1.5 / 60);
    return follower;
  };
  return { ground, objects, place, sculpt };
}

export const bottomOf = (object: THREE.Object3D): number => {
  object.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(object).min.y;
};

/** Dieselbe Lichtung mit dem Werkzeug unter dem Finger, von schräg oben wie im Edit Mode */
export function createEditor(tool: GroundTool = 'raise', radius = 2) {
  const size = { width: 800, height: 800 };
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
  camera.position.set(0, 19, 20);
  camera.lookAt(0, 0, 1.6);
  camera.updateMatrixWorld(true);

  const scene = createScene();
  const { ground, objects } = scene;
  const brush = { tool, radius };
  const commits: GroundTool[] = [];
  const messages: string[] = [];
  const editor = new TerrainEditor({
    ground,
    objects,
    getCamera: () => camera,
    getSize: () => size,
    getBrush: () => brush,
    onSculpt: () => {},
    onCommit: (t) => commits.push(t),
    onMessage: (text) => messages.push(text)
  });
  const onScreen = (x: number, z: number) =>
    projectWorldToScreen(
      new THREE.Vector3(x, ground.getSurfaceHeightAt(x, z), z),
      camera,
      size.width,
      size.height
    );
  return { ...scene, editor, brush, commits, messages, onScreen };
}
