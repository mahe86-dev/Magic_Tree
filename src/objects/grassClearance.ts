import type { ShortGrassSpot } from '../environment/GrassField';
import { readScale } from './objectPose';
import type { SurfaceSpot } from './treeAttachment';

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
  beaver: 0.75,
  'beaver-lodge': 1.25,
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
    if (pluginId === 'gnome-door') return getDoorwaySpots(data, getGroundHeight);
    const clearance = CLEARANCE[pluginId];
    if (clearance === undefined) return [];
    const points = (Array.isArray(data.spots) ? data.spots : [data]) as GroundPoint[];
    const radius = clearance * (readScale(data) ?? 1);
    return points
      .filter((p) => Math.abs(p.y - getGroundHeight(p.x, p.z)) < MAX_HEIGHT_ABOVE_GROUND)
      .map(({ x, z }) => ({ x, z, radius }));
  });
}

/** Vor einer Tür am Stammfuß ist der Weg freigetreten; oben am Stamm stört kein Gras */
function getDoorwaySpots(
  data: Record<string, unknown>,
  getGroundHeight: (x: number, z: number) => number
): ShortGrassSpot[] {
  const [door] = (data.spots ?? []) as SurfaceSpot[];
  if (!door || door.y - getGroundHeight(door.x, door.z) > 1) return [];
  const radius = 0.42 * (readScale(data) ?? 1);
  return [0.6, 1.4].map((step) => ({
    x: door.x + door.nx * radius * step,
    z: door.z + door.nz * radius * step,
    radius
  }));
}
