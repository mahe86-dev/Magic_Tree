import * as THREE from 'three';
import type { WindSystem } from '../core/WindSystem';
import { createRng, fbm2D, randRange } from '../utils/rng';

/**
 * Erzeugt eine sanft gewölbte, moosige Märchenwald-Lichtung unter dem Baum
 * inkl. wiegender Grasbüschel (InstancedMesh) und ein paar stilisierten Waldsteinen.
 */
export class GroundClearing {
  public readonly group = new THREE.Group();
  public readonly groundMesh: THREE.Mesh;
  public readonly stoneMeshes: THREE.Mesh[] = [];
  private readonly snowUniform = { value: 0 };
  private targetSnow = 0;

  constructor(scene: THREE.Scene, wind: WindSystem) {
    this.group.name = 'GroundClearing';

    // 1. Organischer Waldboden-Hügel mit Vertex-Colors (moosiges Grün -> tiefes Waldgrün)
    const radius = 58;
    const geom = new THREE.CircleGeometry(radius, 72, 0, Math.PI * 2);
    // Wir nutzen eine Plane/Ring-Unterteilung für sanfte Hügelhöhe
    geom.dispose();

    const plane = new THREE.PlaneGeometry(120, 120, 88, 88);
    plane.rotateX(-Math.PI / 2);

    const pos = plane.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cCenter = new THREE.Color(0x2d4f34);
    const cMoss = new THREE.Color(0x3f6b3c);
    const cOuter = new THREE.Color(0x182b24);
    const tempColor = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const dist = Math.hypot(x, z);

      // Sanfter Hügel direkt unter dem Baum, danach leichte Waldboden-Wellen
      const mound = Math.exp(-(dist * dist) / 22) * 0.65;
      const hillRing = Math.sin(dist * 0.14) * 0.28 * THREE.MathUtils.smoothstep(dist, 5, 22);
      const noise = (fbm2D(x * 0.12 + 10, z * 0.12 + 10, 3) - 0.5) * 0.9;
      const y = mound + hillRing + noise * THREE.MathUtils.smoothstep(dist, 1.2, 9);

      pos.setY(i, y - 0.55);

      const mossNoise = fbm2D(x * 0.25 + 31, z * 0.25 + 17, 2);
      tempColor.copy(cCenter).lerp(cMoss, mossNoise * 0.85);
      tempColor.lerp(cOuter, THREE.MathUtils.smoothstep(dist, 6, 36));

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
    this.injectSnowShader(groundMat, 0.86);

    this.groundMesh = new THREE.Mesh(plane, groundMat);
    this.groundMesh.receiveShadow = true;
    this.groundMesh.name = 'GroundMesh';
    this.group.add(this.groundMesh);

    // 2. Wiegender Gras-/Farn-Ring rund um den Baum (InstancedMesh + Wind-Shader)
    this.addGrassTufts(wind);

    // 3. Ein paar verträumte bemooste Steine am Rand der Lichtung
    this.addClearingStones();

    scene.add(this.group);
  }

  public setSnowTarget(snowing: boolean): void {
    this.targetSnow = snowing ? 1 : 0;
  }

  public update(dt: number): void {
    // Sanftes Anschneien / Abtauen der Landschaft über ~2.5 Sekunden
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

  private injectSnowShader(mat: THREE.MeshStandardMaterial, maxCover: number, topOnly = false): void {
    const snowU = this.snowUniform;
    const prevCompile = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      prevCompile?.(shader, renderer);
      shader.uniforms.uSnowAmount = snowU;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          varying vec3 vSnowWorldPos;
          varying vec3 vSnowWorldNorm;
        `
        )
        .replace(
          '#include <beginnormal_vertex>',
          /* glsl */ `
          #include <beginnormal_vertex>
          vSnowWorldNorm = normalize(mat3(modelMatrix) * objectNormal);
        `
        )
        .replace(
          '#include <worldpos_vertex>',
          /* glsl */ `
          #include <worldpos_vertex>
          vSnowWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        `
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uSnowAmount;
          varying vec3 vSnowWorldPos;
          varying vec3 vSnowWorldNorm;
        `
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          #include <color_fragment>
          if (uSnowAmount > 0.005) {
            float n = 0.5 + 0.5 * sin(vSnowWorldPos.x * 0.55) * cos(vSnowWorldPos.z * 0.55);
            float patchNoise = 0.72 + 0.28 * n;
            ${
              topOnly
                ? 'float slopeMask = smoothstep(0.25, 0.72, vSnowWorldNorm.y);'
                : 'float slopeMask = smoothstep(0.1, 0.8, vSnowWorldNorm.y);'
            }
            float snowFactor = clamp(uSnowAmount * ${maxCover.toFixed(2)} * patchNoise * slopeMask, 0.0, 0.92);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.90, 0.96), snowFactor);
          }
        `
        );
    };
  }

  public getHeightAt(x: number, z: number): number {
    const dist = Math.hypot(x, z);
    const mound = Math.exp(-(dist * dist) / 22) * 0.65;
    const hillRing = Math.sin(dist * 0.14) * 0.28 * THREE.MathUtils.smoothstep(dist, 5, 22);
    const noise = (fbm2D(x * 0.12 + 10, z * 0.12 + 10, 3) - 0.5) * 0.9;
    return mound + hillRing + noise * THREE.MathUtils.smoothstep(dist, 1.2, 9) - 0.55;
  }

  private addGrassTufts(wind: WindSystem): void {
    const bladeGeom = new THREE.ConeGeometry(0.065, 0.52, 4, 2);
    bladeGeom.translate(0, 0.26, 0);

    const grassMat = new THREE.MeshStandardMaterial({
      color: 0x3b6c40,
      roughness: 0.85,
      metalness: 0.0
    });

    const snowU = this.snowUniform;
    grassMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = wind.uniforms.uTime;
      shader.uniforms.uWindStrength = wind.uniforms.uWindStrength;
      shader.uniforms.uWindDir = wind.uniforms.uWindDir;
      shader.uniforms.uSnowAmount = snowU;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uTime;
          uniform float uWindStrength;
          uniform vec2 uWindDir;
          varying float vBladeTip;
        `
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          float tipFactor = clamp(position.y / 0.52, 0.0, 1.0);
          vBladeTip = tipFactor;
          vec4 instWorld = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float sway = sin(uTime * 2.2 + instWorld.x * 0.7 + instWorld.z * 0.7) * 0.16 * uWindStrength;
          transformed.x += uWindDir.x * sway * tipFactor * tipFactor;
          transformed.z += uWindDir.y * sway * tipFactor * tipFactor;
        `
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uSnowAmount;
          varying float vBladeTip;
        `
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
          #include <color_fragment>
          if (uSnowAmount > 0.005) {
            float frost = clamp(uSnowAmount * (0.35 + vBladeTip * 0.55), 0.0, 0.82);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.91, 0.97), frost);
          }
        `
        );
    };

    const count = 420;
    const inst = new THREE.InstancedMesh(bladeGeom, grassMat, count);
    inst.receiveShadow = true;

    const rng = createRng(777);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const r = randRange(rng, 1.15, 13.5);
      const angle = rng() * Math.PI * 2;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      const y = this.getHeightAt(x, z);

      dummy.position.set(x, y - 0.02, z);
      dummy.rotation.set(randRange(rng, -0.18, 0.18), rng() * Math.PI * 2, randRange(rng, -0.18, 0.18));
      const s = randRange(rng, 0.65, 1.55);
      dummy.scale.set(s, s * randRange(rng, 0.85, 1.35), s);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);

      color.setHSL(randRange(rng, 0.28, 0.37), randRange(rng, 0.34, 0.5), randRange(rng, 0.24, 0.4));
      inst.setColorAt(i, color);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    this.group.add(inst);
  }

  private addClearingStones(): void {
    const rng = createRng(888);
    const stoneGeom = new THREE.DodecahedronGeometry(1, 1);
    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0x4b555c,
      roughness: 0.92,
      metalness: 0.04,
      flatShading: true
    });
    this.injectSnowShader(stoneMat, 0.9, true);

    for (let i = 0; i < 11; i++) {
      const r = randRange(rng, 3.8, 12.0);
      const a = (i / 11) * Math.PI * 2 + randRange(rng, -0.25, 0.25);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = this.getHeightAt(x, z);

      const stone = new THREE.Mesh(stoneGeom, stoneMat);
      stone.position.set(x, y + 0.12, z);
      stone.scale.set(randRange(rng, 0.35, 0.95), randRange(rng, 0.22, 0.55), randRange(rng, 0.35, 0.85));
      stone.rotation.set(randRange(rng, 0, 1), randRange(rng, 0, Math.PI), randRange(rng, 0, 1));
      stone.castShadow = true;
      stone.receiveShadow = true;
      this.stoneMeshes.push(stone);
      this.group.add(stone);
    }
  }
}
