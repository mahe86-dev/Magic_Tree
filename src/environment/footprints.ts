import type { StoneFootprint } from './GroundClearing';

/**
 * Liefert eine Prüfung, ob ein Punkt unter oder direkt am Rand eines Steins (oder Erdhügels) liegt.
 * Der Sicherheitszuschlag (1.24x + 0.1 m) fängt asymmetrische Steinformen ab.
 */
export function createFootprintTest(
  footprints: StoneFootprint[]
): (x: number, z: number) => boolean {
  const prepared = footprints.map((fp) => ({
    x: fp.x,
    z: fp.z,
    cos: Math.cos(-fp.rotY),
    sin: Math.sin(-fp.rotY),
    invRx: 1 / Math.max(0.24, fp.radiusX * 1.24 + 0.1),
    invRz: 1 / Math.max(0.24, fp.radiusZ * 1.24 + 0.1)
  }));

  return (x, z) =>
    prepared.some((p) => {
      const dx = x - p.x;
      const dz = z - p.z;
      const nx = (dx * p.cos - dz * p.sin) * p.invRx;
      const nz = (dx * p.sin + dz * p.cos) * p.invRz;
      return nx * nx + nz * nz <= 1;
    });
}
