import * as THREE from 'three';

export interface SnowUniform {
  value: number;
}

export interface TopSnowOptions {
  maxCover?: number;
  minSlopeY?: number;
  maxSlopeY?: number;
  tintHex?: number;
  cacheTag?: string;
}

/**
 * Fügt einem MeshStandardMaterial per Shader einen realistischen, sanft anwachsenden
 * Schneefilm auf allen nach oben zeigenden Flächen hinzu (funktioniert für normale Meshes
 * und InstancedMeshes gleichermaßen und lässt bestehende Wind-Shader unangetastet).
 */
export function applyTopSnowShader(
  mat: THREE.MeshStandardMaterial,
  snowUniform: SnowUniform | undefined,
  options: TopSnowOptions = {}
): void {
  if (!snowUniform) return;

  const maxCover = options.maxCover ?? 0.86;
  const minSlopeY = options.minSlopeY ?? 0.28;
  const maxSlopeY = options.maxSlopeY ?? 0.78;
  const tint = new THREE.Color(options.tintHex ?? 0xebf3fc);
  const tag = options.cacheTag ?? `snow_${maxCover}_${minSlopeY}_${maxSlopeY}`;

  const prevCompile = mat.onBeforeCompile;
  const prevCacheKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `${prevCacheKey ? prevCacheKey() : ''}_${tag}`;

  mat.onBeforeCompile = (shader, renderer) => {
    prevCompile?.(shader, renderer);
    shader.uniforms.uSnowAmount = snowUniform;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vTopSnowPos;
        varying vec3 vTopSnowNorm;
      `
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        #include <worldpos_vertex>
        #ifdef USE_INSTANCING
          vTopSnowNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
          vTopSnowPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #else
          vTopSnowNorm = normalize(mat3(modelMatrix) * objectNormal);
          vTopSnowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif
      `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uSnowAmount;
        varying vec3 vTopSnowPos;
        varying vec3 vTopSnowNorm;
      `
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        if (uSnowAmount > 0.005) {
          float n = 0.5 + 0.5 * sin(vTopSnowPos.x * 1.4 + vTopSnowPos.y * 0.7) * cos(vTopSnowPos.z * 1.4 - vTopSnowPos.y * 0.5);
          float patchNoise = 0.76 + 0.24 * n;
          float slopeMask = smoothstep(${minSlopeY.toFixed(3)}, ${maxSlopeY.toFixed(3)}, vTopSnowNorm.y);
          float snowFactor = clamp(uSnowAmount * ${maxCover.toFixed(3)} * patchNoise * slopeMask, 0.0, 0.92);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${tint.r.toFixed(3)}, ${tint.g.toFixed(3)}, ${tint.b.toFixed(3)}), snowFactor);
        }
      `
      );
  };
}
