import type { ShortGrassSpot } from '../environment/GrassField';
import { readScale } from './objectPose';

interface GroundPoint {
  x: number;
  y: number;
  z: number;
}

/** Umkreis in Metern, in dem das Gras um niedrige Objekte kurz bleibt */
const CLEARANCE: Record<string, number> = {
  rabbit: 0.6,
  badger: 0.75,
  frog: 0.5,
  mushroom: 0.4,
  chanterelle: 0.4,
  porcini: 0.4,
  bluebell: 0.3,
  daisy: 0.3,
  moss: 0.3
};

/** So weit darf ein Objekt über dem Boden sitzen und gilt trotzdem noch als „im Gras“ */
const MAX_HEIGHT_ABOVE_GROUND = 0.3;

/** Stellen, an denen kleine Tiere, Pilze und Blumen sonst im Gras verschwinden würden */
export function getShortGrassSpots(
  objects: ReadonlyArray<{ pluginId: string; data: Record<string, unknown> }>,
  getGroundHeight: (x: number, z: number) => number
): ShortGrassSpot[] {
  return objects.flatMap(({ pluginId, data }) => {
    const clearance = CLEARANCE[pluginId];
    if (clearance === undefined) return [];
    const points = (Array.isArray(data.spots) ? data.spots : [data]) as GroundPoint[];
    const radius = clearance * (readScale(data) ?? 1);
    return points
      .filter((p) => Math.abs(p.y - getGroundHeight(p.x, p.z)) < MAX_HEIGHT_ABOVE_GROUND)
      .map(({ x, z }) => ({ x, z, radius }));
  });
}
