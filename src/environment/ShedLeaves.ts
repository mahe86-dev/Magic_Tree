import * as THREE from 'three';
import type { WindSystem } from '../core/WindSystem';
import { createShedLeafGeometry } from '../tree/RealisticFoliage';
import { getShedLook, type ShedLook } from '../tree/seasons';
import type { Season, TreeSkeleton, TreeSpeciesId } from '../tree/types';
import { createRng, randRange } from '../utils/rng';
import type { StoneFootprint } from './GroundClearing';
import { createFootprintTest } from './footprints';
import type { TerrainRegion } from './TerrainMap';
import { WATER_LEVEL, type WaterMap } from './WaterMap';

const MAX_FALLING = 40;
const MAX_ON_GROUND = 420;
const LITTER_FADE_SECONDS = 2.4;
const SHRINK_SECONDS = 0.7;
/** Knapp über dem Boden, sonst flimmern beide Flächen ineinander */
const LITTER_LIFT = 0.025;

export interface SheddingTree {
  leafSpots: THREE.Vector3[];
  skeleton: TreeSkeleton;
}

interface FallingLeaf {
  state: 'waiting' | 'falling' | 'resting';
  /** Restzeit im Zustand „waiting“ bzw. „resting“ */
  timer: number;
  position: THREE.Vector3;
  yaw: number;
  phase: number;
  speed: number;
  size: number;
}

/**
 * Was der Baum im Frühling und Herbst verliert: im Wind taumelnde Blätter bzw. Blütenblätter und
 * das, was davon am Boden liegt. Zwei Draw-Calls, außerhalb dieser Jahreszeiten keiner.
 */
export class ShedLeaves {
  public readonly group = new THREE.Group();
  public readonly fallingMesh: THREE.InstancedMesh;
  public readonly litterMesh: THREE.InstancedMesh;
  private readonly material = new THREE.MeshStandardMaterial({
    roughness: 0.82,
    metalness: 0,
    side: THREE.DoubleSide
  });
  private readonly leaves: FallingLeaf[] = [];
  private readonly rng = createRng(7301);
  private readonly dummy = new THREE.Object3D();
  private tree: SheddingTree | null = null;
  private footprints: StoneFootprint[] = [];
  private season: Season | null = null;

  /** Gewünschter Zustand und der, der gerade am Boden liegt (beim Wechsel räumt erst das Alte) */
  private look: ShedLook | null = null;
  private litterLook: ShedLook | null = null;
  private litterShare = 0;
  private litterTotal = 0;

  constructor(
    scene: THREE.Scene,
    /** Oberfläche des Bodens, auf Seen und Flüssen die des Wassers */
    private readonly getGroundHeight: (x: number, z: number) => number,
    private readonly water?: WaterMap
  ) {
    this.group.name = 'ShedLeaves';
    this.fallingMesh = this.createMesh('FallingLeaves', MAX_FALLING);
    this.litterMesh = this.createMesh('LeafLitter', MAX_ON_GROUND);
    for (let i = 0; i < MAX_FALLING; i++) {
      this.leaves.push({
        state: 'waiting',
        timer: 0,
        position: new THREE.Vector3(),
        yaw: 0,
        phase: this.rng() * Math.PI * 2,
        speed: 1,
        size: 0
      });
    }
    scene.add(this.group);
  }

  /** Ein anderer Baum verliert seine Blätter an anderer Stelle: ohne Übergang neu verteilen */
  public setTree(tree: SheddingTree, season: Season): void {
    this.tree = tree;
    this.season = season;
    this.look = getShedLook(tree.skeleton.species, season);
    if (this.litterShare > 0) this.layLitter();
    this.startFalling();
  }

  public setSeason(season: Season): void {
    if (!this.tree || season === this.season) return;
    this.season = season;
    this.look = getShedLook(this.tree.skeleton.species, season);
    this.startFalling();
  }

  /** Unter Steinen liegt kein Laub */
  public setFootprints(footprints: StoneFootprint[]): void {
    this.footprints = footprints;
    if (this.litterLook) this.layLitter();
  }

  /** Nimmt das liegende Laub mit, während der Boden geformt wird; genau ausgerichtet wird es danach. */
  public followGround({ minX, maxX, minZ, maxZ }: TerrainRegion): void {
    const matrices = this.litterMesh.instanceMatrix.array as Float32Array;
    for (let o = 0; o < this.litterTotal * 16; o += 16) {
      const x = matrices[o + 12];
      const z = matrices[o + 14];
      if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
      matrices[o + 13] = this.getGroundHeight(x, z) + LITTER_LIFT;
    }
    this.litterMesh.instanceMatrix.needsUpdate = true;
  }

  /** Springt ohne Übergang in den Zielzustand, etwa nach dem Öffnen eines anderen Baums */
  public settle(snowAmount: number): void {
    this.layLitter();
    this.litterShare = this.litterLook ? 1 : 0;
    this.updateLitter(0, snowAmount);
    for (const leaf of this.leaves) {
      leaf.state = 'waiting';
      leaf.timer = randRange(this.rng, 0, 9);
    }
  }

  public update(dt: number, wind: WindSystem, snowAmount: number): void {
    this.updateLitter(dt, snowAmount);
    this.updateFalling(dt, wind);
  }

  private createMesh(name: string, capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(new THREE.BufferGeometry(), this.material, capacity);
    mesh.name = name;
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    this.group.add(mesh);
    return mesh;
  }

  private updateLitter(dt: number, snowAmount: number): void {
    const isCurrent = this.litterLook === this.look;
    const step = (isCurrent && this.litterLook ? dt : -dt) / LITTER_FADE_SECONDS;
    this.litterShare = THREE.MathUtils.clamp(this.litterShare + step, 0, 1);
    if (!isCurrent && this.litterShare === 0) this.layLitter();

    // Schnee begräbt das Laub, ein paar Blätter schauen noch heraus
    const buried = 1 - snowAmount * 0.82;
    this.litterMesh.count = this.litterLook
      ? Math.round(this.litterTotal * this.litterShare * buried)
      : 0;
    this.litterMesh.visible = this.litterMesh.count > 0;
  }

  /** Verteilt das Laub am Boden: dicht unter der Krone, nach außen dünner */
  private layLitter(): void {
    this.litterLook = this.look;
    this.litterTotal = 0;
    if (!this.look || !this.tree) return;

    const { species, canopyBounds } = this.tree.skeleton;
    this.replaceGeometry(this.litterMesh, species, this.look);

    const rng = createRng(7307);
    const center = canopyBounds.getCenter(new THREE.Vector3());
    const size = canopyBounds.getSize(new THREE.Vector3());
    const isCovered = createFootprintTest(this.footprints);
    const palette = this.look.colors.map((hex) => new THREE.Color(hex));
    const color = new THREE.Color();
    const slope = new THREE.Quaternion();
    const turn = new THREE.Quaternion();
    const flat = new THREE.Euler();
    const isLeaf = this.look.kind === 'leaf';

    for (let i = 0; i < this.look.onGround; i++) {
      const angle = rng() * Math.PI * 2;
      const reach = 0.2 + 1.35 * Math.pow(rng(), 0.7);
      const x = center.x + Math.cos(angle) * (size.x / 2 + 0.6) * reach;
      const z = center.z + Math.sin(angle) * (size.z / 2 + 0.6) * reach;
      const tilt = [randRange(rng, -0.22, 0.22), rng() * Math.PI * 2, randRange(rng, -0.22, 0.22)];
      const leafSize = isLeaf ? randRange(rng, 0.8, 1.3) : randRange(rng, 0.8, 1.2);
      color.copy(palette[Math.floor(rng() * palette.length)]);
      color.offsetHSL(randRange(rng, -0.02, 0.02), 0, isLeaf ? randRange(rng, -0.09, 0.02) : 0);
      if (isCovered(x, z)) continue;
      const height = this.getGroundHeight(x, z);
      if (height === WATER_LEVEL) {
        // Auf stillem Wasser treibt nur vereinzelt Laub, ein Fluss nimmt alles mit
        if (i % 5 > 1 || this.water!.getFlowAt(x, z) > 0.1) continue;
        tilt[0] = 0;
        tilt[2] = 0;
      }

      this.dummy.position.set(x, height + LITTER_LIFT, z);
      slope.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, this.getGroundNormal(x, z));
      turn.setFromEuler(flat.set(tilt[0], tilt[1], tilt[2]));
      this.dummy.quaternion.copy(slope).multiply(turn);
      this.dummy.scale.setScalar(leafSize);
      this.dummy.updateMatrix();
      this.litterMesh.setMatrixAt(this.litterTotal, this.dummy.matrix);
      this.litterMesh.setColorAt(this.litterTotal, color);
      this.litterTotal++;
    }
    this.litterMesh.instanceMatrix.needsUpdate = true;
    this.litterMesh.instanceColor!.needsUpdate = true;
  }

  private getGroundNormal(x: number, z: number): THREE.Vector3 {
    const d = 0.15;
    const h = this.getGroundHeight;
    return new THREE.Vector3(h(x - d, z) - h(x + d, z), 2 * d, h(x, z - d) - h(x, z + d)).normalize();
  }

  private startFalling(): void {
    if (!this.look || !this.tree || this.look.falling === 0) return;
    this.replaceGeometry(this.fallingMesh, this.tree.skeleton.species, this.look);
    const palette = this.look.colors.map((hex) => new THREE.Color(hex));
    this.leaves.forEach((leaf, i) => {
      this.fallingMesh.setColorAt(i, palette[Math.floor(this.rng() * palette.length)]);
      leaf.state = 'waiting';
      // Verteilt die ersten Blätter über die Fallzeit, sonst käme alles auf einmal herunter
      leaf.timer = randRange(this.rng, 0, 9);
    });
    this.fallingMesh.instanceColor!.needsUpdate = true;
  }

  private updateFalling(dt: number, wind: WindSystem): void {
    const active = this.look?.falling ?? 0;
    const isLeaf = this.look?.kind === 'leaf';
    let shown = 0;

    for (let i = 0; i < this.leaves.length; i++) {
      const leaf = this.leaves[i];
      if (leaf.state === 'waiting') {
        // Nach dem Ende der Jahreszeit fällt nichts Neues mehr, Begonnenes landet noch
        if (i >= active) continue;
        leaf.timer -= dt * (0.6 + wind.strength);
        if (leaf.timer <= 0) this.releaseLeaf(leaf, isLeaf);
        continue;
      }

      const { position: p, phase } = leaf;
      if (leaf.state === 'falling') {
        const t = wind.elapsed;
        const drift = 0.12 + wind.currentGust * 0.9;
        const flutter = 0.55;
        p.x += (wind.direction.x * drift + Math.sin(t * 1.7 + phase) * flutter) * dt;
        p.z += (wind.direction.y * drift + Math.cos(t * 1.4 + phase * 1.3) * flutter) * dt;
        // Beim Ausschwingen trägt die Luft das Blatt, dazwischen sackt es ab
        p.y -= leaf.speed * (1 + 0.45 * Math.sin(t * 3.4 + phase)) * dt;
        leaf.yaw += dt * 0.9;
        this.dummy.rotation.set(
          Math.sin(t * 2.3 + phase) * 0.9,
          leaf.yaw,
          Math.cos(t * 1.9 + phase * 1.7) * 0.9
        );

        const ground = this.getGroundHeight(p.x, p.z) + 0.03;
        if (p.y <= ground) {
          p.y = ground;
          leaf.state = 'resting';
          leaf.timer = randRange(this.rng, 2.5, 6);
        }
      } else {
        leaf.timer -= dt;
        this.dummy.rotation.set(0.08, leaf.yaw, 0.06);
        if (leaf.timer <= 0) {
          leaf.state = 'waiting';
          leaf.timer = randRange(this.rng, 0, 4);
          continue;
        }
      }

      const shrink = leaf.state === 'resting' ? Math.min(1, leaf.timer / SHRINK_SECONDS) : 1;
      this.dummy.position.copy(p);
      this.dummy.scale.setScalar(leaf.size * shrink);
      this.dummy.updateMatrix();
      this.fallingMesh.setMatrixAt(shown++, this.dummy.matrix);
    }

    this.fallingMesh.count = shown;
    this.fallingMesh.visible = shown > 0;
    if (shown > 0) this.fallingMesh.instanceMatrix.needsUpdate = true;
  }

  private releaseLeaf(leaf: FallingLeaf, isLeaf: boolean): void {
    const spots = this.tree!.leafSpots;
    if (spots.length === 0) return;
    leaf.state = 'falling';
    leaf.position.copy(spots[Math.floor(this.rng() * spots.length)]);
    leaf.position.y -= 0.25;
    leaf.yaw = this.rng() * Math.PI * 2;
    leaf.speed = isLeaf ? randRange(this.rng, 0.65, 1.05) : randRange(this.rng, 0.42, 0.7);
    leaf.size = randRange(this.rng, 0.85, 1.25);
  }

  private replaceGeometry(mesh: THREE.InstancedMesh, species: TreeSpeciesId, look: ShedLook): void {
    mesh.geometry.dispose();
    mesh.geometry = createShedLeafGeometry(look.kind === 'petal' ? 'petal' : species);
  }
}
