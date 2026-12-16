import * as THREE from 'three';
import { createRng, randRange } from '../../utils/rng';
import { readScale } from '../objectPose';
import type {
  ObjectSceneContext,
  PlacedObjectInstance,
  PlacementPayload,
  SceneObjectPlugin
} from '../types';

interface SerializedFireflyData {
  cx: number;
  cy: number;
  cz: number;
  rx: number;
  ry: number;
  rz: number;
  /** Drehung der Zone um die Hochachse (Blickrichtung beim Malen) */
  rotY?: number;
  count: number;
  scale?: number;
}

interface FireflyBug {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  baseOffset: THREE.Vector3;
  freqX: number;
  freqY: number;
  freqZ: number;
  phase: number;
  pulseSpeed: number;
  pulseOffset: number;
  baseColor: THREE.Color;
}

function buildFireflyInstance(
  id: string,
  seed: number,
  zone: SerializedFireflyData
): PlacedObjectInstance {
  const rng = createRng(seed);
  const group = new THREE.Group();
  group.name = id;

  const anchor = new THREE.Vector3(zone.cx, zone.cy, zone.cz);
  const upAxis = new THREE.Vector3(0, 1, 0);
  const rotY = zone.rotY ?? 0;
  const geom = new THREE.SphereGeometry(0.048, 8, 8);
  const bugs: FireflyBug[] = [];

  for (let i = 0; i < zone.count; i++) {
    const hue = randRange(rng, 0.14, 0.24); // Warmes Gold-Gelb bis sanftes Limettengrün
    const baseColor = new THREE.Color().setHSL(hue, 0.95, 0.68);
    // Helligkeit > 1.0 aktiviert den weichen Bloom-Effekt!
    const mat = new THREE.MeshBasicMaterial({
      color: baseColor.clone().multiplyScalar(1.8),
      transparent: true,
      opacity: 0.95
    });
    const mesh = new THREE.Mesh(geom, mat);

    const baseOffset = new THREE.Vector3(
      randRange(rng, -zone.rx, zone.rx),
      randRange(rng, -zone.ry, zone.ry),
      randRange(rng, -zone.rz, zone.rz)
    )
      .multiplyScalar(zone.scale ?? 1)
      .applyAxisAngle(upAxis, rotY);
    mesh.position.copy(anchor).add(baseOffset);
    group.add(mesh);

    bugs.push({
      mesh,
      mat,
      baseOffset,
      freqX: randRange(rng, 0.35, 0.9),
      freqY: randRange(rng, 0.45, 1.15),
      freqZ: randRange(rng, 0.35, 0.85),
      phase: rng() * Math.PI * 2,
      pulseSpeed: randRange(rng, 1.4, 3.2),
      pulseOffset: rng() * Math.PI * 2,
      baseColor
    });
  }

  return {
    id,
    pluginId: 'firefly',
    seed,
    object3D: group,
    anchorPosition: anchor,
    data: zone as unknown as Record<string, unknown>,
    update(_dt: number, elapsed: number, ctx: ObjectSceneContext) {
      const nightGlow = ctx.isNight() ? 2.2 : 1.05;
      const windDrift = ctx.wind.strength * 0.35;

      for (const b of bugs) {
        const t = elapsed;
        const dx = Math.sin(t * b.freqX + b.phase) * 0.55 + ctx.wind.direction.x * Math.sin(t * 0.7 + b.phase) * windDrift;
        const dy = Math.sin(t * b.freqY + b.phase * 1.4) * 0.38;
        const dz = Math.cos(t * b.freqZ + b.phase * 0.8) * 0.55 + ctx.wind.direction.y * Math.sin(t * 0.7 + b.phase) * windDrift;

        b.mesh.position.set(
          anchor.x + b.baseOffset.x + dx,
          Math.max(0.35, anchor.y + b.baseOffset.y + dy),
          anchor.z + b.baseOffset.z + dz
        );

        // Sanftes Auf- und Abglimmen wie echte Glühwürmchen
        const pulse = Math.pow(0.5 + 0.5 * Math.sin(t * b.pulseSpeed + b.pulseOffset), 2.2);
        const brightness = (0.28 + pulse * 1.1) * nightGlow;
        b.mat.color.copy(b.baseColor).multiplyScalar(brightness);
        b.mat.opacity = 0.25 + pulse * 0.75;
        b.mesh.scale.setScalar(0.65 + pulse * 0.75);
      }
    },
    dispose() {
      geom.dispose();
      for (const b of bugs) b.mat.dispose();
    }
  };
}

export const FireflyPlugin: SceneObjectPlugin = {
  id: 'firefly',
  label: 'Glühwürmchen',
  hint: 'Einen Bereich um den Baum markieren — dort schwebt ein leuchtender Glühwürmchen-Schwarm.',
  icon: '✨',
  category: 'magic',
  placementMode: 'volume-zone',
  movement: 'air',
  canTurn: true,

  createFromPlacement(id: string, seed: number, payload: PlacementPayload) {
    const z = payload.volumeZone;
    if (!z) return null;
    const data: SerializedFireflyData = {
      cx: z.center.x,
      cy: z.center.y,
      cz: z.center.z,
      rx: z.radiusX,
      ry: z.radiusY,
      rz: z.radiusZ,
      rotY: z.rotY ?? 0,
      count: 20
    };
    return buildFireflyInstance(id, seed, data);
  },

  createFromData(id: string, seed: number, data: Record<string, unknown>) {
    const zone: SerializedFireflyData = {
      cx: Number(data.cx ?? 0),
      cy: Number(data.cy ?? 4),
      cz: Number(data.cz ?? 0),
      rx: Number(data.rx ?? 2),
      ry: Number(data.ry ?? 1.6),
      rz: Number(data.rz ?? 2),
      rotY: Number(data.rotY ?? 0),
      count: Number(data.count ?? 20),
      scale: readScale(data)
    };
    return buildFireflyInstance(id, seed, zone);
  }
};
