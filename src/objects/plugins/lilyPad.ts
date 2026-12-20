import * as THREE from 'three';
import { applyTopSnowShader } from '../../environment/snowShader';
import { blend } from '../modelParts';
import type { ObjectSceneContext } from '../types';

const SEGMENTS = 30;
const RINGS = 4;
/** Halber Öffnungswinkel des Einschnitts, der das Seerosenblatt ausmacht */
const NOTCH = 0.16;

/** Seerosenblatt mit Halbmesser 1: fast rund, vorn eingeschnitten, der Rand leicht hochgebogen */
export function createLilyPadGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const tint = new THREE.Color();
  for (let ring = 0; ring <= RINGS; ring++) {
    const t = ring / RINGS;
    for (let i = 0; i <= SEGMENTS; i++) {
      const share = i / SEGMENTS;
      const angle = NOTCH + share * (Math.PI * 2 - NOTCH * 2);
      // Am Einschnitt läuft das Blatt in zwei runde Zipfel aus
      const lobe = 1 - 0.16 * Math.pow(Math.abs(share - 0.5) * 2, 14);
      const wobble = 1 + Math.sin(angle * 5) * 0.012;
      const radius = Math.pow(t, 0.8) * lobe * wobble;
      positions.push(
        Math.sin(angle) * radius,
        Math.pow(t, 6) * (0.05 + 0.025 * Math.sin(angle * 3 + 1)),
        Math.cos(angle) * radius
      );
      const vein = Math.pow(Math.abs(Math.cos((angle * SEGMENTS) / 4)), 6);
      blend(tint.setHex(0x3f8a3d), 0x78b553, vein * 0.5 * (1 - t * 0.4) + (1 - t) * 0.35);
      blend(tint, 0x7a5a35, Math.pow(t, 8) * 0.45);
      colors.push(tint.r, tint.g, tint.b);
    }
  }
  const row = SEGMENTS + 1;
  for (let ring = 0; ring < RINGS; ring++) {
    for (let i = 0; i < SEGMENTS; i++) {
      const a = ring * row + i;
      indices.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Matt, damit die Blätter in der tiefen Sonne nicht weiß glänzen; im Winter liegt Schnee darauf */
export function createLilyPadMaterial(snow: ObjectSceneContext['snowUniform']): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.86,
    side: THREE.DoubleSide
  });
  applyTopSnowShader(material, snow, { maxCover: 0.8, cacheTag: 'lily_snow' });
  return material;
}
