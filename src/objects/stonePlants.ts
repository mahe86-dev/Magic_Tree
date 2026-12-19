import * as THREE from 'three';
import { getAttachedGroups } from './objectPose';
import type { SurfaceSpot } from './treeAttachment';
import type { PlacedObjectInstance } from './types';

/** Moos oder Efeu, von dem mindestens ein Teil auf einem bestimmten Stein wächst */
export interface PlantOnStone {
  plant: PlacedObjectInstance;
  /** Je Moospolster bzw. Ranke (siehe `getAttachedGroups`): Wächst sie auf dem Stein? */
  isOnStone: boolean[];
}

const raycaster = new THREE.Raycaster();

/** Findet Moos und Efeu auf einem Stein, damit sie ihn begleiten können, wenn er seinen Platz wechselt. */
export function findPlantsOnStone(
  stone: THREE.Object3D,
  objects: readonly PlacedObjectInstance[]
): PlantOnStone[] {
  const plants = objects.filter((inst) => inst.pluginId === 'moss' || inst.pluginId === 'ivy');
  if (plants.length === 0) return [];
  stone.updateWorldMatrix(true, true);
  const { center, radius } = new THREE.Box3().setFromObject(stone).getBoundingSphere(new THREE.Sphere());

  const isSpotOnStone = (p: SurfaceSpot): boolean => {
    const point = new THREE.Vector3(p.x, p.y, p.z);
    if (point.distanceTo(center) > radius + 0.35) return false;
    const normal = new THREE.Vector3(p.nx, p.ny, p.nz).normalize();
    raycaster.set(point.addScaledVector(normal, 0.15), normal.negate());
    raycaster.far = 0.3;
    return raycaster.intersectObject(stone, true).length > 0;
  };
  return plants
    .map((plant) => ({
      plant,
      isOnStone: getAttachedGroups(plant.data).map(
        (group) => group.filter(isSpotOnStone).length > group.length / 2
      )
    }))
    .filter(({ isOnStone }) => isOnStone.includes(true));
}
