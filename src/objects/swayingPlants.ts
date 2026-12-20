import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { WindSystem } from '../core/WindSystem';

/** Fertig zusammengesetzte Pflanze, die sich um ihren Fußpunkt wiegt. */
export interface SwayingPlant {
  /** Position = Fußpunkt, rotation.y = Ausrichtung; enthält alle Einzelteile als Meshes */
  root: THREE.Group;
  /** Versatz der Wiegebewegung, damit nicht alle im Gleichtakt schwingen */
  phase: number;
}

export interface SwayingPlantBatch {
  /** Ein Mesh je Material, unabhängig von der Anzahl der Pflanzen */
  meshes: THREE.Mesh[];
  update(elapsed: number, wind: WindSystem): void;
  dispose(): void;
}

interface SwayUniforms {
  uSwayTime: { value: number };
  /** Maximaler Neigungswinkel (Radiant) um die Welt-X-Achse und um die Längsachse der Pflanze */
  uSwayTilt: { value: THREE.Vector2 };
}

interface PlantPart {
  geometry: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
  plant: SwayingPlant;
}

/** So weit können sich hohe Pflanzen bei Sturm aus ihrer Ruhelage neigen */
const SWAY_BOUNDS_MARGIN = 0.5;

const SWAY_PARS = /* glsl */ `
  attribute vec4 aSwayFoot; // xyz = Fußpunkt, w = Phase
  attribute float aSwayYaw;
  uniform float uSwayTime;
  uniform vec2 uSwayTilt;

  vec3 swayRotate(vec3 v) {
    float wave = sin(uSwayTime * 2.1 + aSwayFoot.w) * 0.7 + sin(uSwayTime * 3.7 + aSwayFoot.w) * 0.3;

    // Neigung um die mitgedrehte Längsachse der Pflanze
    vec3 axis = vec3(sin(aSwayYaw), 0.0, cos(aSwayYaw));
    float s = sin(uSwayTilt.y * wave);
    float c = cos(uSwayTilt.y * wave);
    v = v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);

    // Neigung um die Welt-X-Achse
    s = sin(uSwayTilt.x * wave);
    c = cos(uSwayTilt.x * wave);
    return vec3(v.x, c * v.y - s * v.z, s * v.y + c * v.z);
  }
`;

const VIEW_POSITION_LINE = 'mvPosition = modelViewMatrix * mvPosition;';
const VIEW_NORMAL_LINE = 'transformedNormal = normalMatrix * transformedNormal;';

/** Ergänzt einen Three.js-Vertex-Shader um die Wiegebewegung. */
export function addSwayToVertexShader(vertexShader: string): string {
  return vertexShader
    .replace('#include <common>', `#include <common>\n${SWAY_PARS}`)
    .replace(
      '#include <defaultnormal_vertex>',
      THREE.ShaderChunk.defaultnormal_vertex.replace(
        VIEW_NORMAL_LINE,
        `transformedNormal = swayRotate(transformedNormal);\n${VIEW_NORMAL_LINE}`
      )
    )
    .replace(
      '#include <project_vertex>',
      THREE.ShaderChunk.project_vertex.replace(
        VIEW_POSITION_LINE,
        `mvPosition.xyz = aSwayFoot.xyz + swayRotate(mvPosition.xyz - aSwayFoot.xyz);\n${VIEW_POSITION_LINE}`
      )
    );
}

function applySway(material: THREE.Material, uniforms: SwayUniforms): void {
  // Ein Schneefilm (siehe `applyTopSnowShader`) bleibt dabei erhalten
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = addSwayToVertexShader(shader.vertexShader);
  };
}

/**
 * Fasst viele einzeln gebaute Pflanzen zu einem Mesh je Material zusammen. Das Wiegen im Wind
 * übernimmt die Grafikkarte, dadurch kostet eine ganze Blumenwiese kaum mehr als eine Blume.
 */
export function batchSwayingPlants(plants: SwayingPlant[], flexibility: number): SwayingPlantBatch {
  const uniforms: SwayUniforms = {
    uSwayTime: { value: 0 },
    uSwayTilt: { value: new THREE.Vector2() }
  };

  const partsByMaterial = new Map<THREE.Material, PlantPart[]>();
  const shadowCasters = new Set<THREE.Material>();
  for (const plant of plants) {
    plant.root.updateMatrixWorld(true);
    plant.root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const material = node.material as THREE.Material;
      const parts = partsByMaterial.get(material) ?? [];
      parts.push({ geometry: node.geometry, matrix: node.matrixWorld.clone(), plant });
      partsByMaterial.set(material, parts);
      if (node.castShadow) shadowCasters.add(material);
    });
  }

  const meshes: THREE.Mesh[] = [];
  const depthMaterials: THREE.Material[] = [];
  for (const [material, parts] of partsByMaterial) {
    applySway(material, uniforms);
    const sameShape = parts.every((p) => p.geometry === parts[0].geometry);
    const mesh = sameShape ? createInstancedParts(parts, material) : createMergedParts(parts, material);
    if (shadowCasters.has(material)) {
      mesh.castShadow = true;
      const depthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      applySway(depthMaterial, uniforms);
      mesh.customDepthMaterial = depthMaterial;
      depthMaterials.push(depthMaterial);
    }
    meshes.push(mesh);
  }

  return {
    meshes,
    update(elapsed, wind) {
      const amp = (0.045 + wind.currentGust * 0.11) * Math.max(0.2, wind.strength) * flexibility;
      uniforms.uSwayTime.value = elapsed;
      uniforms.uSwayTilt.value.set(wind.direction.y * amp, -wind.direction.x * amp);
    },
    dispose() {
      for (const mesh of meshes) {
        mesh.geometry.dispose();
        if (mesh instanceof THREE.InstancedMesh) mesh.dispose();
      }
      for (const m of depthMaterials) m.dispose();
    }
  };
}

/** Gleiche Form an vielen Stellen: Geometrie nur einmal speichern. */
function createInstancedParts(parts: PlantPart[], material: THREE.Material): THREE.Mesh {
  const geometry = parts[0].geometry.clone();
  const foot = new Float32Array(parts.length * 4);
  const yaw = new Float32Array(parts.length);
  const mesh = new THREE.InstancedMesh(geometry, material, parts.length);
  parts.forEach(({ matrix, plant }, i) => {
    mesh.setMatrixAt(i, matrix);
    plant.root.position.toArray(foot, i * 4);
    foot[i * 4 + 3] = plant.phase;
    yaw[i] = plant.root.rotation.y;
  });
  geometry.setAttribute('aSwayFoot', new THREE.InstancedBufferAttribute(foot, 4));
  geometry.setAttribute('aSwayYaw', new THREE.InstancedBufferAttribute(yaw, 1));
  mesh.computeBoundingSphere();
  mesh.boundingSphere!.radius += SWAY_BOUNDS_MARGIN;
  return mesh;
}

/** Unterschiedliche Formen (z. B. verschieden gebogene Stängel) zu einer Geometrie verschmelzen. */
function createMergedParts(parts: PlantPart[], material: THREE.Material): THREE.Mesh {
  const pieces = parts.map(({ geometry, matrix, plant }) => {
    const piece = geometry.clone().applyMatrix4(matrix);
    const count = piece.getAttribute('position').count;
    const foot = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      plant.root.position.toArray(foot, i * 4);
      foot[i * 4 + 3] = plant.phase;
    }
    piece.setAttribute('aSwayFoot', new THREE.BufferAttribute(foot, 4));
    piece.setAttribute(
      'aSwayYaw',
      new THREE.BufferAttribute(new Float32Array(count).fill(plant.root.rotation.y), 1)
    );
    return piece;
  });
  const geometry = mergeGeometries(pieces);
  geometry.computeBoundingSphere();
  geometry.boundingSphere!.radius += SWAY_BOUNDS_MARGIN;
  return new THREE.Mesh(geometry, material);
}
