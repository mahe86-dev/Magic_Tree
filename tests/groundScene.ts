import * as THREE from 'three';
import { WindSystem } from '../src/core/WindSystem';
import { projectWorldToScreen } from '../src/editor/ProjectionMapper';
import { TerrainEditor } from '../src/editor/TerrainEditor';
import { GroundClearing, type GroundTool } from '../src/environment/GroundClearing';
import { findGroundContacts, type TerrainTool } from '../src/environment/TerrainMap';
import type { WaterTool } from '../src/environment/WaterStroke';
import { GroundFollower } from '../src/objects/groundFollow';
import { SceneObjectManager } from '../src/objects/ObjectRegistry';
import { createDefaultObjectRegistry } from '../src/objects/plugins';
import type { PlacedObjectInstance, PlacementPayload } from '../src/objects/types';
import { createPresetSketch } from '../src/tree/species';
import { generateTreeFromSketch } from '../src/tree/TreeGenerator';

export const registry = createDefaultObjectRegistry();
export const tree = generateTreeFromSketch('oak', createPresetSketch('oak'), 1337);
export const contacts = findGroundContacts(tree.skeleton.nodes);

export type Point = [x: number, z: number];

/** Malt Wasser wie ein Finger: in kleinen Schritten von Ecke zu Ecke */
export const paint = (ground: GroundClearing, tool: WaterTool, radius: number, corners: Point[]): void => {
  const stroke = ground.startWaterStroke(tool, radius);
  ground.extendWater(stroke, [{ x: corners[0][0], z: corners[0][1] }]);
  for (let k = 1; k < corners.length; k++) {
    const [[ax, az], [bx, bz]] = [corners[k - 1], corners[k]];
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.3);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      ground.extendWater(stroke, [{ x: ax + (bx - ax) * t, z: az + (bz - az) * t }]);
    }
  }
  ground.finishWater(stroke);
};

/** Lichtung mit einer Eiche und Helfern zum Aufstellen und Formen */
export function createScene() {
  const ground = new GroundClearing(new THREE.Scene(), new WindSystem());
  ground.setTreeContacts(contacts);
  for (const p of tree.skeleton.perchPoints) p.occupiedBy = null;
  const snow = { value: 0 };
  const objects = new SceneObjectManager(new THREE.Scene(), registry, {
    getSkeleton: () => tree.skeleton,
    wind: new WindSystem(),
    isNight: () => false,
    getGroundHeight: (x, z) => ground.getHeightAt(x, z),
    water: ground,
    snowUniform: snow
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
  return { ground, objects, place, sculpt, snow };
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
  const lost: string[] = [];
  const messages: string[] = [];
  const editor = new TerrainEditor({
    ground,
    objects,
    getCamera: () => camera,
    getSize: () => size,
    getBrush: () => brush,
    onSculpt: () => {},
    onCommit: (t, names) => {
      commits.push(t);
      lost.push(...names);
    },
    onMessage: (text) => messages.push(text)
  });
  const onScreen = (x: number, z: number) =>
    projectWorldToScreen(
      new THREE.Vector3(x, ground.getSurfaceHeightAt(x, z), z),
      camera,
      size.width,
      size.height
    );
  return { ...scene, editor, brush, commits, lost, messages, onScreen };
}
