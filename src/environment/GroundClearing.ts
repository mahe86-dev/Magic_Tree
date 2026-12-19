import * as THREE from 'three';
import type { WindSystem } from '../core/WindSystem';
import type { Season } from '../tree/types';
import { fbm2D } from '../utils/rng';
import { GrassField, grassDensityAt, type ShortGrassSpot } from './GrassField';
import { applyTopSnowShader, type SnowUniform } from './snowShader';
import {
  castRayOnGround,
  MAX_TERRAIN_OFFSET,
  mergeRegions,
  TERRAIN_CELL,
  TERRAIN_HALF,
  TerrainMap,
  type GroundContact,
  type HeightAt,
  type TerrainRegion,
  type TerrainTool
} from './TerrainMap';

export interface StoneFootprint {
  x: number;
  z: number;
  radiusX: number;
  radiusZ: number;
  rotY: number;
}

/** Färbung des Waldbodens; der Sommer ist der unveränderte Grundzustand */
const SEASON_TINTS: Record<Season, THREE.Color> = {
  spring: new THREE.Color(1.25, 1.22, 0.95),
  summer: new THREE.Color(1, 1, 1),
  // Der Boden ist dunkelgrün eingefärbt; erst kräftiges Rot macht daraus Herbstbraun
  autumn: new THREE.Color(3, 1.3, 0.7),
  winter: new THREE.Color(1.15, 1.02, 0.98)
};

const CENTER_COLOR = new THREE.Color(0x2d4f34);
const MOSS_COLOR = new THREE.Color(0x3f6b3c);
const OUTER_COLOR = new THREE.Color(0x182b24);
const LUSH_COLOR = new THREE.Color(0x568a45);
const EARTH_COLOR = new THREE.Color(0x5d4a35);

const GROUND_HALF = 60;
/** Höchste natürliche Erhebung der Lichtung, großzügig gerundet */
const MAX_NATURAL_HEIGHT = 1;
const WHOLE_GROUND: TerrainRegion = {
  minX: -GROUND_HALF,
  maxX: GROUND_HALF,
  minZ: -GROUND_HALF,
  maxZ: GROUND_HALF
};

/** Stützstellen des Bodennetzes: fein, wo sich der Boden formen lässt, zum Horizont hin immer gröber */
function createGroundAxis(): number[] {
  const outer: number[] = [];
  let step = TERRAIN_CELL;
  for (let v = TERRAIN_HALF; v < GROUND_HALF; ) {
    step = Math.min(2.5, step * 1.15);
    v = Math.min(GROUND_HALF, v + step);
    outer.push(v);
  }
  const inner: number[] = [];
  for (let v = -TERRAIN_HALF; v <= TERRAIN_HALF; v += TERRAIN_CELL) inner.push(v);
  return [...outer.map((v) => -v).reverse(), ...inner, ...outer];
}

/** Ab etwa 35° Gefälle kommt Erde zum Vorschein, ab 55° bleibt kaum Grün übrig */
const barenessFromNormal = (normalY: number): number =>
  THREE.MathUtils.smoothstep(1 - normalY, 0.18, 0.43);

/** Höhe der Lichtung, bevor jemand den Boden formt */
function getNaturalHeight(x: number, z: number): number {
  const dist = Math.hypot(x, z);
  // Sanfter Hügel direkt unter dem Baum, danach leichte Waldboden-Wellen
  const mound = Math.exp(-(dist * dist) / 22) * 0.65;
  const hillRing = Math.sin(dist * 0.14) * 0.28 * THREE.MathUtils.smoothstep(dist, 5, 22);
  const noise = (fbm2D(x * 0.12 + 10, z * 0.12 + 10, 3) - 0.5) * 0.9;
  return mound + hillRing + noise * THREE.MathUtils.smoothstep(dist, 1.2, 9) - 0.55;
}

/**
 * Erzeugt eine sanft gewölbte, moosige Märchenwald-Lichtung unter dem Baum
 * inkl. wiegender Grasbüschel (InstancedMesh), die unter platzierten Steinen sauber ausgeblendet werden.
 */
export class GroundClearing {
  public readonly group = new THREE.Group();
  public readonly groundMesh: THREE.Mesh;
  private readonly snowUniform: SnowUniform;
  private targetSnow = 0;
  private readonly grass: GrassField;
  private readonly groundColor: THREE.Color;
  private season: Season = 'summer';
  public readonly terrain = new TerrainMap();
  private readonly axis = createGroundAxis();
  /** Natürliche Höhe jedes Netzpunkts; ihre Berechnung wäre beim Formen in jedem Bild zu teuer */
  private readonly naturalHeights: Float32Array;

  constructor(scene: THREE.Scene, wind: WindSystem, snowUniform: SnowUniform = { value: 0 }) {
    this.group.name = 'GroundClearing';
    this.snowUniform = snowUniform;

    // 1. Organischer Waldboden-Hügel mit Vertex-Colors (moosiges Grün -> tiefes Waldgrün)
    const points = this.axis.length;
    const plane = new THREE.PlaneGeometry(1, 1, points - 1, points - 1);
    plane.deleteAttribute('uv');
    plane.setAttribute('color', new THREE.BufferAttribute(new Float32Array(points * points * 3), 3));
    const pos = plane.attributes.position;
    this.naturalHeights = new Float32Array(points * points);
    for (let i = 0; i < pos.count; i++) {
      const x = this.axis[i % points];
      const z = this.axis[Math.floor(i / points)];
      this.naturalHeights[i] = getNaturalHeight(x, z);
      pos.setXYZ(i, x, this.naturalHeights[i], z);
    }
    // Fasst auch die höchsten und tiefsten Formen, damit der Boden nie aus dem Bild fällt
    plane.boundingSphere = new THREE.Sphere(new THREE.Vector3(), GROUND_HALF * 1.5);

    const groundMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      metalness: 0.02
    });
    applyTopSnowShader(groundMat, this.snowUniform, {
      maxCover: 0.88,
      minSlopeY: 0.1,
      maxSlopeY: 0.78,
      cacheTag: 'ground_snow'
    });

    this.groundColor = groundMat.color;
    this.groundMesh = new THREE.Mesh(plane, groundMat);
    this.groundMesh.receiveShadow = true;
    this.groundMesh.name = 'GroundMesh';
    this.groundMesh.raycast = (raycaster, hits) => this.castRay(raycaster, hits);
    this.updateMesh(WHOLE_GROUND);
    this.group.add(this.groundMesh);

    // 2. Wiegende Grasbüschel rund um den Baum
    this.grass = new GrassField({
      wind,
      snow: this.snowUniform,
      groundTint: this.groundColor,
      getHeightAt: (x, z) => this.getHeightAt(x, z),
      getGroundColorAt: (x, z, target) => this.getColorAt(x, z, this.getBareness(x, z), target),
      getBareness: (x, z) => this.getBareness(x, z)
    });
    this.group.add(this.grass.mesh);

    scene.add(this.group);
  }

  public setSnowTarget(snowing: boolean): void {
    this.targetSnow = snowing ? 1 : 0;
  }

  public setSeason(season: Season): void {
    this.season = season;
  }

  /** Springt ohne Übergang in den Zielzustand, etwa nach dem Öffnen eines anderen Baums */
  public settle(): void {
    this.groundColor.copy(SEASON_TINTS[this.season]);
    this.grass.settle(this.season);
    this.snowUniform.value = this.targetSnow;
  }

  public update(dt: number): void {
    // Gleitet unabhängig von der Bildrate in die Farben der Jahreszeit
    const blend = 1 - Math.exp(-dt * 1.8);
    this.groundColor.lerp(SEASON_TINTS[this.season], blend);
    this.grass.update(this.season, blend);

    // Sanftes Anschneien / Abtauen der gesamten Landschaft & des Baums über ~2.5 Sekunden
    const rate = this.targetSnow > this.snowUniform.value ? 0.45 : 0.75;
    const diff = this.targetSnow - this.snowUniform.value;
    if (Math.abs(diff) > 0.002) {
      this.snowUniform.value = THREE.MathUtils.clamp(
        this.snowUniform.value + Math.sign(diff) * Math.min(Math.abs(diff), dt * rate),
        0,
        1
      );
    }
  }

  public getHeightAt(x: number, z: number): number {
    return getNaturalHeight(x, z) + this.terrain.getOffsetAt(x, z);
  }

  public getNormalAt(x: number, z: number, target = new THREE.Vector3()): THREE.Vector3 {
    const d = TERRAIN_CELL / 2;
    return target
      .set(
        this.getHeightAt(x - d, z) - this.getHeightAt(x + d, z),
        d * 2,
        this.getHeightAt(x, z - d) - this.getHeightAt(x, z + d)
      )
      .normalize();
  }

  /** Hält die jetzige Form des Bodens fest, auch wenn er danach verändert wird */
  public snapshotHeights(): HeightAt {
    const offsetAt = this.terrain.snapshot();
    return (x, z) => getNaturalHeight(x, z) + offsetAt(x, z);
  }

  /**
   * Formt den Boden mit dem Pinsel entlang einiger Punkte (siehe `TerrainMap.brush`).
   * Liefert den veränderten Ausschnitt oder null, wenn sich hier nichts ändern lässt.
   */
  public sculpt(
    tool: TerrainTool,
    path: ReadonlyArray<{ x: number; z: number }>,
    radius: number,
    amount: number
  ): TerrainRegion | null {
    let region = null as TerrainRegion | null;
    for (const { x, z } of path) {
      const part = this.terrain.brush(tool, x, z, radius, amount);
      if (!part) continue;
      region = mergeRegions(region, part);
    }
    if (region) this.refreshGround(region);
    return region;
  }

  public loadTerrain(text: string): void {
    if (text === this.terrain.encode()) return;
    this.terrain.load(text);
    this.refreshGround(WHOLE_GROUND);
  }

  /** Hält den Platz um den Baum natürlich. false = am sichtbaren Boden ändert sich dadurch nichts */
  public setTreeContacts(contacts: GroundContact[]): boolean {
    if (!this.terrain.setContacts(contacts) || this.terrain.isFlat) return false;
    this.refreshGround(WHOLE_GROUND);
    return true;
  }

  private refreshGround(region: TerrainRegion): void {
    this.updateMesh(region);
    this.grass.followGround(region);
  }

  private updateMesh(region: TerrainRegion): void {
    const { axis } = this;
    const points = axis.length;
    const last = points - 1;
    const { position, normal, color } = this.groundMesh.geometry.attributes as Record<
      string,
      THREE.BufferAttribute
    >;
    // Die Neigung am Rand hängt von den Nachbarn ab: einen Punkt weiter rechnen
    const first = (min: number): number => Math.max(0, axis.findIndex((v) => v >= min) - 1);
    const end = (max: number): number => Math.min(last, axis.filter((v) => v <= max).length);
    const [x0, x1] = [first(region.minX), end(region.maxX)];
    const [z0, z1] = [first(region.minZ), end(region.maxZ)];

    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const i = iz * points + ix;
        position.setY(i, this.naturalHeights[i] + this.terrain.getOffsetAt(axis[ix], axis[iz]));
      }
    }

    const slope = new THREE.Vector3();
    const tint = new THREE.Color();
    for (let iz = z0; iz <= z1; iz++) {
      const up = Math.max(0, iz - 1);
      const down = Math.min(last, iz + 1);
      for (let ix = x0; ix <= x1; ix++) {
        const left = Math.max(0, ix - 1);
        const right = Math.min(last, ix + 1);
        const i = iz * points + ix;
        const riseX = position.getY(iz * points + right) - position.getY(iz * points + left);
        const riseZ = position.getY(down * points + ix) - position.getY(up * points + ix);
        slope
          .set(-riseX / (axis[right] - axis[left]), 1, -riseZ / (axis[down] - axis[up]))
          .normalize();
        normal.setXYZ(i, slope.x, slope.y, slope.z);
        this.getColorAt(axis[ix], axis[iz], barenessFromNormal(slope.y), tint).toArray(color.array, i * 3);
      }
    }

    for (const attribute of [position, normal, color]) {
      // Nur die betroffenen Zeilen zur Grafikkarte schicken
      attribute.addUpdateRange(z0 * points * 3, (z1 - z0 + 1) * points * 3);
      attribute.needsUpdate = true;
    }
  }

  private getBareness(x: number, z: number): number {
    return barenessFromNormal(this.getNormalAt(x, z).y);
  }

  /** Wo ein Strahl auf den Boden trifft, auf Wunsch auf eine frühere Form des Bodens */
  public findHit(ray: THREE.Ray, heightAt: HeightAt = (x, z) => this.getHeightAt(x, z)): THREE.Vector3 | null {
    return castRayOnGround(ray, heightAt, GROUND_HALF, MAX_NATURAL_HEIGHT + MAX_TERRAIN_OFFSET);
  }

  /** Ersetzt den Test gegen alle Dreiecke des Bodens */
  private castRay(raycaster: THREE.Raycaster, hits: THREE.Intersection[]): void {
    const point = this.findHit(raycaster.ray);
    if (!point) return;
    const distance = raycaster.ray.origin.distanceTo(point);
    if (distance < raycaster.near || distance > raycaster.far) return;
    const normal = this.getNormalAt(point.x, point.z);
    hits.push({
      distance,
      point,
      object: this.groundMesh,
      face: { a: 0, b: 0, c: 0, normal, materialIndex: 0 }
    });
  }

  /** Moosiges Grün unter dem Baum, heller wo Gras wächst, außen tiefes Waldgrün, am Steilhang Erde */
  private getColorAt(x: number, z: number, bareness: number, target: THREE.Color): THREE.Color {
    const mossNoise = fbm2D(x * 0.25 + 31, z * 0.25 + 17, 2);
    return target
      .copy(CENTER_COLOR)
      .lerp(MOSS_COLOR, mossNoise * 0.85)
      .lerp(OUTER_COLOR, THREE.MathUtils.smoothstep(Math.hypot(x, z), 6, 36))
      .lerp(LUSH_COLOR, grassDensityAt(x, z) * 0.5)
      .lerp(EARTH_COLOR, bareness * 0.85);
  }

  /**
   * Blendet alle Grasbüschel aus, die unter oder direkt am Rand eines platzierten Steins liegen,
   * und kürzt sie neben kleinen Objekten (wächst nach, falls das Objekt später gelöscht wird).
   */
  public updateStoneFootprints(footprints: StoneFootprint[], shortGrass: ShortGrassSpot[] = []): void {
    this.grass.updateFootprints(footprints, shortGrass);
  }
}
