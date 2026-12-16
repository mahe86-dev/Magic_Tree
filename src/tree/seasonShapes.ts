import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createRng, randRange } from '../utils/rng';

const UP = new THREE.Vector3(0, 1, 0);

/** Setzt Einzelteile zu einer Form zusammen und gibt die Einzelteile wieder frei. */
function merge(pieces: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(pieces);
  for (const p of pieces) p.dispose();
  return merged;
}

/** Dünner, spitz zulaufender Zweig von `from` in Richtung `dir` */
function createSprig(
  from: THREE.Vector3,
  dir: THREE.Vector3,
  length: number,
  radius: number
): THREE.BufferGeometry {
  const geom = new THREE.CylinderGeometry(radius * 0.3, radius, length, 3, 1, true);
  geom.translate(0, length / 2, 0);
  geom.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.clone().normalize()));
  geom.translate(from.x, from.y, from.z);
  return geom;
}

/** Verzweigter kahler Zweig, wächst von y=0 nach y≈1 */
export function createBareTwigGeometry(): THREE.BufferGeometry {
  const rng = createRng(6101);
  const pieces: THREE.BufferGeometry[] = [];
  const sideShoots = 7;

  pieces.push(createSprig(new THREE.Vector3(0, -0.04, 0), UP, 1.04, 0.02));
  for (let i = 0; i < sideShoots; i++) {
    const t = 0.22 + (i / sideShoots) * 0.68;
    const yaw = i * 2.4 + randRange(rng, -0.3, 0.3);
    const from = new THREE.Vector3(0, t, 0);
    const dir = new THREE.Vector3(Math.cos(yaw), randRange(rng, 0.75, 1.25), Math.sin(yaw)).normalize();
    const length = (1 - t * 0.6) * randRange(rng, 0.42, 0.56);
    pieces.push(createSprig(from, dir, length, 0.012));

    // Jeder Seitentrieb gabelt sich noch einmal
    const forkDir = dir.clone().add(new THREE.Vector3(Math.sin(yaw) * 0.6, 0.35, -Math.cos(yaw) * 0.6));
    pieces.push(
      createSprig(from.clone().addScaledVector(dir, length * 0.45), forkDir, length * 0.55, 0.009)
    );
  }
  return merge(pieces);
}

/** Kahler Weidenzweig, hängt von y=0 bis y=-1 (passend zum hängenden Wind-Shader) */
export function createBareStrandGeometry(): THREE.BufferGeometry {
  const rng = createRng(6103);
  const stem = new THREE.CylinderGeometry(0.014, 0.006, 1, 3, 4, true);
  stem.translate(0, -0.5, 0);
  const pieces: THREE.BufferGeometry[] = [stem];
  for (let i = 0; i < 6; i++) {
    const yaw = i * 2.2;
    const from = new THREE.Vector3(0, -0.1 - i * 0.12, 0);
    const dir = new THREE.Vector3(Math.cos(yaw) * 0.3, -1, Math.sin(yaw) * 0.3);
    pieces.push(createSprig(from, dir, randRange(rng, 0.18, 0.3), 0.007));
  }
  return merge(pieces);
}

/** Fünf gewölbte Blütenblätter um +Y */
function createFlower(radius: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const at = (angle: number, r: number, y: number) =>
      positions.push(Math.cos(angle) * r * radius, y * radius, Math.sin(angle) * r * radius);
    at(a, 0, 0);
    at(a - 0.52, 0.72, 0.16);
    at(a, 1, 0.3);
    at(a + 0.52, 0.72, 0.16);
    // Hellste Stelle der Blatttextur (Mittelrippe), damit die Blütenfarbe rein bleibt
    uvs.push(0.5, 0.7, 0.5, 0.7, 0.5, 0.7, 0.5, 0.7);
    const o = i * 4;
    indices.push(o, o + 2, o + 1, o, o + 3, o + 2);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/** Neigt die Normalen nach oben: Blüten fangen Licht, statt auf der Schattenseite grau zu wirken */
function liftNormals(geom: THREE.BufferGeometry): THREE.BufferGeometry {
  const normals = geom.attributes.normal as THREE.BufferAttribute;
  const n = new THREE.Vector3();
  for (let i = 0; i < normals.count; i++) {
    n.fromBufferAttribute(normals, i).addScaledVector(UP, 1.2).normalize();
    normals.setXYZ(i, n.x, n.y, n.z);
  }
  return geom;
}

/** Blütenschmuck auf einem Laubbüschel; `reach` rückt ihn bei dickeren Büscheln weiter nach außen */
export function createBlossomGeometry(
  shape: 'flower' | 'catkin' | 'bud',
  reach = 1
): THREE.BufferGeometry {
  const rng = createRng(6107);
  const pieces: THREE.BufferGeometry[] = [];

  if (shape === 'bud') {
    // Junge Maitriebe an den Spitzen des Nadelfächers
    for (const [x, y, z] of [[0, 0.05, 0.88], [0.37, 0, 0.74], [-0.37, 0, 0.74], [0.46, 0.02, 0.28], [-0.46, 0.02, 0.28]]) {
      const bud = new THREE.ConeGeometry(0.05, 0.26, 4);
      bud.translate(0, 0.1, 0);
      bud.rotateX(0.5);
      bud.translate(x, y, z);
      pieces.push(bud);
    }
    return merge(pieces);
  }

  const amount = shape === 'flower' ? 6 : 7;
  for (let i = 0; i < amount; i++) {
    const yaw = i * 2.4 + randRange(rng, -0.25, 0.25);
    const pitch = randRange(rng, -0.35, 0.85);
    const out = new THREE.Vector3(
      Math.cos(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      Math.sin(yaw) * Math.cos(pitch)
    );
    if (shape === 'flower') {
      const flower = createFlower(randRange(rng, 0.19, 0.25));
      flower.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, out));
      flower.translate(out.x * 0.52 * reach, (out.y * 0.46 - 0.02) * reach, out.z * 0.52 * reach);
      pieces.push(flower);
    } else {
      const catkin = new THREE.OctahedronGeometry(0.075, 0);
      catkin.scale(1, 2.6, 1);
      catkin.rotateZ(randRange(rng, -0.4, 0.4));
      catkin.translate(out.x * 0.42 * reach, out.y * 0.34 * reach - 0.14, out.z * 0.42 * reach);
      pieces.push(catkin);
    }
  }
  return liftNormals(merge(pieces));
}
