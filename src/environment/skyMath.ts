/**
 * Mittlere Himmelsrichtung mehrerer Azimut-Winkel (Radiant).
 * Mittelt über die Richtungsvektoren, weil ein einfacher Durchschnitt bei ±π versagt:
 * Aus +3,1 und -3,1 (beides "hinten") würde sonst 0 ("vorne").
 */
export function averageAzimuth(points: Array<{ azimuth: number }>): number {
  let sin = 0;
  let cos = 0;
  for (const p of points) {
    sin += Math.sin(p.azimuth);
    cos += Math.cos(p.azimuth);
  }
  return Math.atan2(sin, cos);
}
