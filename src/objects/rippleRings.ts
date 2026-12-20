import * as THREE from 'three';

/** Knapp über dem Wasser, sonst flimmern beide Flächen ineinander */
const LIFT = 0.012;

const FRAGMENT = /* glsl */ `
  float r = length(vRippleUv);
  float crest;
  if (vRipple.y >= 0.0) {
    // Ein einzelner Ring läuft von einem Platscher nach außen
    float age = vRipple.y;
    crest = smoothstep(0.1, 0.0, abs(r - age * 0.9)) + 0.6 * smoothstep(0.07, 0.0, abs(r - age * 0.55));
    crest *= (1.0 - age) * (1.0 - age) * smoothstep(0.0, 0.14, age);
  } else {
    // Rings um ein schwimmendes Tier wandern laufend feine Wellen nach außen
    crest = smoothstep(0.35, 1.0, sin((r * 3.4 - uRippleTime * 0.55) * 6.2832)) * smoothstep(0.22, 0.4, r);
    crest *= pow(max(0.0, 1.0 - r), 1.4);
  }
  diffuseColor.a *= crest * vRipple.x;
  if (diffuseColor.a < 0.004) discard;
`;

export interface RippleRings {
  mesh: THREE.InstancedMesh;
  /** Ringe Nummer `index` an dieser Stelle (relativ zum Elternobjekt); `age` 0–1 = einzelner Platscher */
  set(index: number, x: number, z: number, radius: number, strength: number, age?: number): void;
  /** `isFrozen`: auf dem Eis gibt es keine Wellen */
  update(elapsed: number, isFrozen: boolean): void;
  dispose(): void;
}

/** Feine Wellenringe auf dem Wasser, alle zusammen in einem Zeichenaufruf */
export function createRippleRings(count: number): RippleRings {
  const geometry = new THREE.CircleGeometry(1, 28).rotateX(-Math.PI / 2);
  const state = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2);
  geometry.setAttribute('aRipple', state);
  const time = { value: 0 };
  const material = new THREE.MeshStandardMaterial({
    color: 0xe4f1f5,
    // Matt: Im Glitzern der Sonne würden die Ringe sonst weiß überstrahlen
    roughness: 0.95,
    transparent: true,
    opacity: 0.55,
    depthWrite: false
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRippleTime = time;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 aRipple;\nvarying vec2 vRipple;\nvarying vec2 vRippleUv;'
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRipple = aRipple;\nvRippleUv = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uRippleTime;\nvarying vec2 vRipple;\nvarying vec2 vRippleUv;'
      )
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAGMENT}`);
  };
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = 'Ripples';
  mesh.frustumCulled = false;
  // Beim Antippen und Auswählen zählt das Tier, nicht die Wellen darum herum
  mesh.raycast = () => {};
  mesh.boundingBox = new THREE.Box3();
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, matrix.makeScale(0, 0, 0));

  return {
    mesh,
    set(index, x, z, radius, strength, age = -1) {
      mesh.setMatrixAt(index, matrix.makeScale(radius, 1, radius).setPosition(x, LIFT, z));
      state.setXY(index, strength, age);
      mesh.instanceMatrix.needsUpdate = true;
      state.needsUpdate = true;
    },
    update(elapsed, isFrozen) {
      time.value = elapsed;
      mesh.visible = !isFrozen;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    }
  };
}
