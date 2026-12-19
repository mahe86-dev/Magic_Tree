import * as THREE from 'three';
import type { WindSystem } from '../core/WindSystem';
import type { Season } from '../tree/types';
import { fbm2D } from '../utils/rng';
import { GrassField, grassDensityAt, type ShortGrassSpot } from './GrassField';
import { applyTopSnowShader, type SnowUniform } from './snowShader';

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

  constructor(scene: THREE.Scene, wind: WindSystem, snowUniform: SnowUniform = { value: 0 }) {
    this.group.name = 'GroundClearing';
    this.snowUniform = snowUniform;

    // 1. Organischer Waldboden-Hügel mit Vertex-Colors (moosiges Grün -> tiefes Waldgrün)
    const plane = new THREE.PlaneGeometry(120, 120, 88, 88);
    plane.rotateX(-Math.PI / 2);

    const pos = plane.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const tempColor = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, this.getHeightAt(x, z));
      this.getColorAt(x, z, tempColor);

      colors[i * 3] = tempColor.r;
      colors[i * 3 + 1] = tempColor.g;
      colors[i * 3 + 2] = tempColor.b;
    }

    plane.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    plane.computeVertexNormals();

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
    this.group.add(this.groundMesh);

    // 2. Wiegende Grasbüschel rund um den Baum
    this.grass = new GrassField({
      wind,
      snow: this.snowUniform,
      groundTint: this.groundColor,
      getHeightAt: (x, z) => this.getHeightAt(x, z),
      getGroundColorAt: (x, z, target) => this.getColorAt(x, z, target)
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
    const dist = Math.hypot(x, z);
    // Sanfter Hügel direkt unter dem Baum, danach leichte Waldboden-Wellen
    const mound = Math.exp(-(dist * dist) / 22) * 0.65;
    const hillRing = Math.sin(dist * 0.14) * 0.28 * THREE.MathUtils.smoothstep(dist, 5, 22);
    const noise = (fbm2D(x * 0.12 + 10, z * 0.12 + 10, 3) - 0.5) * 0.9;
    return mound + hillRing + noise * THREE.MathUtils.smoothstep(dist, 1.2, 9) - 0.55;
  }

  /** Moosiges Grün unter dem Baum, heller wo Gras wächst, nach außen hin tiefes Waldgrün */
  private getColorAt(x: number, z: number, target: THREE.Color): THREE.Color {
    const mossNoise = fbm2D(x * 0.25 + 31, z * 0.25 + 17, 2);
    return target
      .copy(CENTER_COLOR)
      .lerp(MOSS_COLOR, mossNoise * 0.85)
      .lerp(OUTER_COLOR, THREE.MathUtils.smoothstep(Math.hypot(x, z), 6, 36))
      .lerp(LUSH_COLOR, grassDensityAt(x, z) * 0.5);
  }

  /**
   * Blendet alle Grasbüschel aus, die unter oder direkt am Rand eines platzierten Steins liegen,
   * und kürzt sie neben kleinen Objekten (wächst nach, falls das Objekt später gelöscht wird).
   */
  public updateStoneFootprints(footprints: StoneFootprint[], shortGrass: ShortGrassSpot[] = []): void {
    this.grass.updateFootprints(footprints, shortGrass);
  }
}
