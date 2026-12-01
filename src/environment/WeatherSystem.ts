import * as THREE from 'three';
import type { WeatherType } from '../core/AppState';
import type { WindSystem } from '../core/WindSystem';
import { createRng, randRange } from '../utils/rng';

interface RainRipple {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
}

/**
 * Simuliert hochperformantes 3D-Wetter (Regen mit Windneigung + Boden-Plätscherringen
 * sowie sanft im Wind taumelnde Schneeflocken) komplett rein aus Code.
 */
export class WeatherSystem {
  public readonly group = new THREE.Group();
  private weather: WeatherType = 'none';

  // Regen-Partikel (1 Draw-Call als LineSegments)
  private readonly rainCount = 850;
  private readonly rainLines: THREE.LineSegments;
  private readonly rainBasePos: Float32Array;
  private readonly rainSpeeds: Float32Array;
  private readonly rainLengths: Float32Array;
  private readonly rainRipples: RainRipple[] = [];
  private readonly rippleGroup = new THREE.Group();

  // Schnee-Partikel (1 Draw-Call als Points)
  private readonly snowCount = 650;
  private readonly snowPoints: THREE.Points;
  private readonly snowPhases: Float32Array;
  private readonly snowSpeeds: Float32Array;

  private readonly areaHalf = 14.5;
  private readonly maxHeight = 19.0;
  private readonly getGroundHeight: (x: number, z: number) => number;

  constructor(scene: THREE.Scene, getGroundHeight: (x: number, z: number) => number) {
    this.group.name = 'WeatherSystem';
    this.getGroundHeight = getGroundHeight;
    const rng = createRng(9091);

    // 1. Regen aufbauen
    this.rainBasePos = new Float32Array(this.rainCount * 3);
    this.rainSpeeds = new Float32Array(this.rainCount);
    this.rainLengths = new Float32Array(this.rainCount);
    const lineVerts = new Float32Array(this.rainCount * 6);

    for (let i = 0; i < this.rainCount; i++) {
      const x = randRange(rng, -this.areaHalf, this.areaHalf);
      const y = randRange(rng, 0, this.maxHeight);
      const z = randRange(rng, -this.areaHalf, this.areaHalf);
      this.rainBasePos[i * 3] = x;
      this.rainBasePos[i * 3 + 1] = y;
      this.rainBasePos[i * 3 + 2] = z;
      this.rainSpeeds[i] = randRange(rng, 14.5, 21.5);
      this.rainLengths[i] = randRange(rng, 0.42, 0.78);

      lineVerts[i * 6] = x;
      lineVerts[i * 6 + 1] = y;
      lineVerts[i * 6 + 2] = z;
      lineVerts[i * 6 + 3] = x;
      lineVerts[i * 6 + 4] = y - this.rainLengths[i];
      lineVerts[i * 6 + 5] = z;
    }

    const rainGeom = new THREE.BufferGeometry();
    rainGeom.setAttribute('position', new THREE.BufferAttribute(lineVerts, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: 0xaad4ff,
      transparent: true,
      opacity: 0.44,
      depthWrite: false
    });
    this.rainLines = new THREE.LineSegments(rainGeom, rainMat);
    this.rainLines.visible = false;
    this.rainLines.frustumCulled = false;
    this.group.add(this.rainLines);

    // Kleine Regen-Ringe am Boden
    const ringGeom = new THREE.RingGeometry(0.08, 0.12, 16);
    ringGeom.rotateX(-Math.PI * 0.5);
    for (let i = 0; i < 24; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xc2e2ff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(ringGeom, mat);
      const rx = randRange(rng, -10.5, 10.5);
      const rz = randRange(rng, -10.5, 10.5);
      mesh.position.set(rx, this.getGroundHeight(rx, rz) + 0.04, rz);
      this.rippleGroup.add(mesh);
      this.rainRipples.push({
        mesh,
        mat,
        age: rng() * 0.7,
        life: randRange(rng, 0.45, 0.85)
      });
    }
    this.rippleGroup.visible = false;
    this.group.add(this.rippleGroup);

    // 2. Schnee aufbauen
    const snowPositions = new Float32Array(this.snowCount * 3);
    this.snowPhases = new Float32Array(this.snowCount);
    this.snowSpeeds = new Float32Array(this.snowCount);

    for (let i = 0; i < this.snowCount; i++) {
      snowPositions[i * 3] = randRange(rng, -this.areaHalf, this.areaHalf);
      snowPositions[i * 3 + 1] = randRange(rng, 0, this.maxHeight);
      snowPositions[i * 3 + 2] = randRange(rng, -this.areaHalf, this.areaHalf);
      this.snowPhases[i] = rng() * Math.PI * 2;
      this.snowSpeeds[i] = randRange(rng, 1.0, 2.2);
    }

    const snowGeom = new THREE.BufferGeometry();
    snowGeom.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
    const snowMat = new THREE.PointsMaterial({
      color: 0xf4f9ff,
      map: this.createSnowflakeTexture() ?? undefined,
      size: 0.24,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      sizeAttenuation: true
    });
    this.snowPoints = new THREE.Points(snowGeom, snowMat);
    this.snowPoints.visible = false;
    this.snowPoints.frustumCulled = false;
    this.group.add(this.snowPoints);

    scene.add(this.group);
  }

  public setWeather(weather: WeatherType): void {
    this.weather = weather;
    this.rainLines.visible = weather === 'rain';
    this.rippleGroup.visible = weather === 'rain';
    this.snowPoints.visible = weather === 'snow';
  }

  public getWeather(): WeatherType {
    return this.weather;
  }

  public update(dt: number, elapsed: number, wind: WindSystem): void {
    if (this.weather === 'rain') {
      this.updateRain(dt, wind);
    } else if (this.weather === 'snow') {
      this.updateSnow(dt, elapsed, wind);
    }
  }

  private updateRain(dt: number, wind: WindSystem): void {
    const posAttr = this.rainLines.geometry.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const wx = wind.direction.x * (1.2 + wind.strength * 3.8);
    const wz = wind.direction.y * (1.2 + wind.strength * 3.8);
    const half = this.areaHalf;

    for (let i = 0; i < this.rainCount; i++) {
      let x = this.rainBasePos[i * 3] + wx * dt;
      let y = this.rainBasePos[i * 3 + 1] - this.rainSpeeds[i] * dt;
      let z = this.rainBasePos[i * 3 + 2] + wz * dt;

      if (y < -0.4) {
        y += this.maxHeight + 0.4;
      }
      if (x > half) x -= half * 2;
      if (x < -half) x += half * 2;
      if (z > half) z -= half * 2;
      if (z < -half) z += half * 2;

      this.rainBasePos[i * 3] = x;
      this.rainBasePos[i * 3 + 1] = y;
      this.rainBasePos[i * 3 + 2] = z;

      const len = this.rainLengths[i];
      const slant = len / this.rainSpeeds[i];
      arr[i * 6] = x;
      arr[i * 6 + 1] = y;
      arr[i * 6 + 2] = z;
      arr[i * 6 + 3] = x + wx * slant;
      arr[i * 6 + 4] = y - len;
      arr[i * 6 + 5] = z + wz * slant;
    }
    posAttr.needsUpdate = true;

    // Boden-Plätscherringe animieren
    for (const r of this.rainRipples) {
      r.age += dt;
      if (r.age >= r.life) {
        r.age = 0;
        const rx = (Math.random() * 2 - 1) * 10.5;
        const rz = (Math.random() * 2 - 1) * 10.5;
        r.mesh.position.set(rx, this.getGroundHeight(rx, rz) + 0.04, rz);
      }
      const t = r.age / r.life;
      r.mesh.scale.setScalar(0.5 + t * 2.6);
      r.mat.opacity = (1 - t) * 0.42;
    }
  }

  private updateSnow(dt: number, elapsed: number, wind: WindSystem): void {
    const posAttr = this.snowPoints.geometry.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const wx = wind.direction.x * (0.45 + wind.strength * 1.9);
    const wz = wind.direction.y * (0.45 + wind.strength * 1.9);
    const half = this.areaHalf;

    for (let i = 0; i < this.snowCount; i++) {
      const phase = this.snowPhases[i];
      const flutterX = Math.sin(elapsed * 1.4 + phase) * 0.65;
      const flutterZ = Math.cos(elapsed * 1.15 + phase * 1.3) * 0.65;

      let x = arr[i * 3] + (wx + flutterX) * dt;
      let y = arr[i * 3 + 1] - this.snowSpeeds[i] * dt;
      let z = arr[i * 3 + 2] + (wz + flutterZ) * dt;

      if (y < -0.5) {
        y = this.maxHeight;
      }
      if (x > half) x -= half * 2;
      if (x < -half) x += half * 2;
      if (z > half) z -= half * 2;
      if (z < -half) z += half * 2;

      arr[i * 3] = x;
      arr[i * 3 + 1] = y;
      arr[i * 3 + 2] = z;
    }
    posAttr.needsUpdate = true;
  }

  private createSnowflakeTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.42, 'rgba(240, 248, 255, 0.85)');
    grad.addColorStop(0.75, 'rgba(220, 238, 255, 0.25)');
    grad.addColorStop(1, 'rgba(220, 238, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
}
