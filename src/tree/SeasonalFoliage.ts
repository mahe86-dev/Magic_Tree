import * as THREE from 'three';
import { createRng, randRange } from '../utils/rng';
import { createBareStrandGeometry, createBareTwigGeometry, createBlossomGeometry } from './seasonShapes';
import { getBlossomLook, getLeafLook, getTwigColor } from './seasons';
import type { FoliageStyle, Season, TreeSkeleton, TreeSpeciesId } from './types';

/** Dauer eines Jahreszeitenwechsels; passt zum Anschneien der Landschaft */
const CHANGE_SECONDS = 2.4;

/** Platz eines Büschels in der Farbpalette samt seiner persönlichen Abweichung */
export interface LeafTint {
  paletteIndex: number;
  hue: number;
  saturation: number;
  lightness: number;
}

/** Laub einer Sorte. Die Büschel liegen gemischt vor, damit `count` sie gleichmäßig ausdünnt. */
export interface LeafLayer {
  mesh: THREE.InstancedMesh;
  tints: LeafTint[];
  isHanging: boolean;
}

interface Part {
  mesh: THREE.InstancedMesh;
  total: number;
  share: number;
  fromShare: number;
  toShare: number;
  /** Nur Laub ändert seine Farbe */
  layer: LeafLayer | null;
  fromColors: Float32Array | null;
  toColors: Float32Array | null;
}

/** Mischt reproduzierbar, ohne den Zufallsstrom des Baums zu verbrauchen. */
export function shuffled<T>(items: T[], seed: number): T[] {
  const rng = createRng(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Führt das Laub eines Baums durch die Jahreszeiten: färbt die vorhandenen Büschel um, dünnt sie aus
 * und ergänzt bei Bedarf Blüten oder kahle Zweige. Alles nutzt die Materialien des Laubs, damit
 * beim Wechsel kein neuer Shader übersetzt werden muss (das würde am Handy ruckeln).
 */
export class SeasonalFoliage {
  public readonly group = new THREE.Group();
  public readonly leafSpots: THREE.Vector3[];
  private readonly parts: Part[] = [];
  private blossoms: Part | null = null;
  private bareTwigs: Part[] = [];
  private progress = 1;
  private readonly glow = new THREE.Color(0);
  private readonly fromGlow = new THREE.Color(0);
  private readonly toGlow = new THREE.Color(0);

  constructor(
    private readonly skeleton: TreeSkeleton,
    private readonly layers: LeafLayer[],
    private readonly style: FoliageStyle,
    private season: Season
  ) {
    this.group.name = 'SeasonalFoliage';
    for (const layer of layers) this.addPart(layer.mesh, layer);
    this.leafSpots = this.collectLeafSpots();
    this.startChange();
    this.finishChange();
  }

  private get species(): TreeSpeciesId {
    return this.skeleton.species;
  }

  public setSeason(season: Season, animate: boolean): void {
    if (season === this.season) return;
    this.season = season;
    this.startChange();
    if (!animate) this.finishChange();
  }

  public update(dt: number): void {
    if (this.progress >= 1) return;
    this.progress = Math.min(1, this.progress + dt / CHANGE_SECONDS);
    this.applyProgress();
  }

  public dispose(): void {
    for (const part of this.parts) {
      part.mesh.geometry.dispose();
      part.mesh.dispose();
    }
  }

  private addPart(mesh: THREE.InstancedMesh, layer: LeafLayer | null = null): Part {
    const part: Part = {
      mesh,
      total: mesh.count,
      share: 0,
      fromShare: 0,
      toShare: 0,
      layer,
      fromColors: null,
      toColors: null
    };
    // Die Hülle muss alle Büschel umfassen, auch wenn gerade nur wenige gezeigt werden
    mesh.computeBoundingSphere();
    this.parts.push(part);
    this.group.add(mesh);
    return part;
  }

  private startChange(): void {
    if (this.season === 'spring' && !this.blossoms) this.blossoms = this.createBlossoms();
    if (this.season === 'winter' && this.bareTwigs.length === 0 && this.isBareIn('winter')) {
      this.bareTwigs = this.createBareTwigs();
    }

    const look = getLeafLook(this.species, this.season);
    for (const part of this.parts) {
      part.fromShare = part.share;
      if (part.layer) {
        part.toShare = look.share;
        part.toColors = computeLeafColors(part.layer.tints, look.colors);
        // Neues Laub treibt gleich in seiner eigenen Farbe aus
        const current = part.mesh.instanceColor!.array as Float32Array;
        part.fromColors = part.share > 0 ? current.slice() : part.toColors;
      } else if (part === this.blossoms) {
        part.toShare = this.season === 'spring' ? 1 : 0;
      } else {
        part.toShare = this.season === 'winter' ? 1 : 0;
      }
    }
    this.fromGlow.copy(this.glow);
    this.toGlow.setRGB(...look.glow);
    this.progress = 0;
  }

  private finishChange(): void {
    this.progress = 1;
    this.applyProgress();
  }

  private applyProgress(): void {
    const t = THREE.MathUtils.smoothstep(this.progress, 0, 1);
    this.glow.lerpColors(this.fromGlow, this.toGlow, t);
    for (const { mesh } of this.layers) {
      (mesh.material as THREE.MeshStandardMaterial).emissive.copy(this.glow);
    }
    for (const part of this.parts) {
      part.share = THREE.MathUtils.lerp(part.fromShare, part.toShare, t);
      part.mesh.count = Math.round(part.total * part.share);
      part.mesh.visible = part.mesh.count > 0;

      const { fromColors, toColors } = part;
      if (!fromColors || !toColors) continue;
      const attr = part.mesh.instanceColor!;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < arr.length; i++) arr[i] = fromColors[i] + (toColors[i] - fromColors[i]) * t;
      attr.needsUpdate = true;
      if (this.progress >= 1) part.fromColors = part.toColors = null;
    }
  }

  private isBareIn(season: Season): boolean {
    return getLeafLook(this.species, season).share === 0;
  }

  private collectLeafSpots(): THREE.Vector3[] {
    const spots: THREE.Vector3[] = [];
    const m = new THREE.Matrix4();
    for (const { mesh } of this.layers) {
      const n = Math.min(90, mesh.count);
      for (let i = 0; i < n; i++) {
        mesh.getMatrixAt(i, m);
        spots.push(new THREE.Vector3().setFromMatrixPosition(m));
      }
    }
    return spots;
  }

  /** Blüten sitzen auf den Büscheln und teilen deren Lage, dadurch wiegen sie sich genau mit ihnen. */
  private createBlossoms(): Part | null {
    const layer = this.layers.find((l) => !l.isHanging);
    if (!layer) return null;
    const clusters = layer.mesh;
    const { shape, colors, share } = getBlossomLook(this.species);
    const count = Math.round(layer.tints.length * share);
    const mesh = new THREE.InstancedMesh(
      // Die runden Low-Poly-Büschel sind praller als die lockeren Blattzweige
      createBlossomGeometry(shape, this.style === 'abstract' ? 1.36 : 1),
      clusters.material as THREE.Material,
      count
    );
    mesh.name = 'TreeBlossoms';
    mesh.receiveShadow = true;

    const rng = createRng(4211);
    const m = new THREE.Matrix4();
    const palette = colors.map((hex) => new THREE.Color(hex));
    for (let i = 0; i < count; i++) {
      clusters.getMatrixAt(i, m);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, palette[Math.floor(rng() * palette.length)]);
    }
    return this.addPart(mesh);
  }

  /** Ohne Laub wirkt das Ast-Skelett plump; feine Zweige geben der Krone im Winter ihre Form zurück. */
  private createBareTwigs(): Part[] {
    const parts: Part[] = [];
    const color = new THREE.Color(getTwigColor(this.species));

    for (const layer of this.layers) {
      const rng = createRng(layer.isHanging ? 5501 : 5503);
      const matrices = layer.isHanging ? copyMatrices(layer) : this.placeBareTwigs(rng);
      if (matrices.length === 0) continue;
      const mesh = new THREE.InstancedMesh(
        layer.isHanging ? createBareStrandGeometry() : createBareTwigGeometry(),
        layer.mesh.material as THREE.Material,
        matrices.length
      );
      mesh.name = layer.isHanging ? 'BareStrands' : 'BareTwigs';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const tint = new THREE.Color();
      shuffled(matrices, 5507).forEach((matrix, i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, tint.copy(color).offsetHSL(0, 0, randRange(rng, -0.04, 0.05)));
      });
      parts.push(this.addPart(mesh));
    }
    return parts;
  }

  private placeBareTwigs(rng: () => number): THREE.Matrix4[] {
    const { segments } = this.skeleton;
    const parentIds = new Set(segments.map((s) => s.parentId));
    const matrices: THREE.Matrix4[] = [];
    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const spin = new THREE.Quaternion();

    for (const seg of segments) {
      const isTip = !parentIds.has(seg.id);
      if (seg.isTrunk || (!isTip && seg.radiusEnd > 0.12)) continue;

      const amount = isTip ? 3 : 2;
      for (let i = 0; i < amount; i++) {
        const t = isTip ? randRange(rng, 0.7, 0.98) : randRange(rng, 0.2, 0.95);
        pos.lerpVectors(seg.start, seg.end, t);
        // Am Astende fächern die Zweige nach vorn auf, unterwegs zweigen sie zur Seite ab
        const spread = isTip ? 0.55 : 1.15;
        dir
          .subVectors(seg.end, seg.start)
          .normalize()
          .add(
            new THREE.Vector3(
              randRange(rng, -spread, spread),
              randRange(rng, -spread * 0.4, spread),
              randRange(rng, -spread, spread)
            )
          )
          .normalize();
        quat.setFromUnitVectors(up, dir).multiply(spin.setFromAxisAngle(up, rng() * Math.PI * 2));

        const length = isTip ? randRange(rng, 0.6, 0.95) : randRange(rng, 0.4, 0.7);
        const radius = THREE.MathUtils.lerp(seg.radiusStart, seg.radiusEnd, t);
        const width = length * THREE.MathUtils.clamp(radius / 0.04, 0.8, 1.5);
        matrices.push(
          new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(width, length, width))
        );
      }
    }
    return matrices;
  }
}

function copyMatrices({ mesh, tints }: LeafLayer): THREE.Matrix4[] {
  return Array.from({ length: tints.length }, (_, i) => {
    const m = new THREE.Matrix4();
    mesh.getMatrixAt(i, m);
    return m;
  });
}

export function computeLeafColors(tints: LeafTint[], colors: number[]): Float32Array {
  const palette = colors.map((hex) => new THREE.Color(hex));
  const out = new Float32Array(tints.length * 3);
  const c = new THREE.Color();
  tints.forEach((tint, i) => {
    c.copy(palette[tint.paletteIndex % palette.length])
      .offsetHSL(tint.hue, tint.saturation, tint.lightness)
      .toArray(out, i * 3);
  });
  return out;
}
