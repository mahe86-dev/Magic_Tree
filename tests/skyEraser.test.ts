import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AppState, type SkyStateData } from '../src/core/AppState';
import {
  getSkyElementPaths,
  pickSkyElements,
  projectSkyPath,
  type SkyElementPath
} from '../src/editor/skyEraser';

const W = 800;
const H = 600;

function lookAtSky(aspect = W / H): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(60, aspect, 0.1, 320);
  camera.position.set(0, 2, 12);
  camera.lookAt(0, 30, -60);
  camera.updateMatrixWorld();
  return camera;
}

const sky = (patch: Partial<SkyStateData>): SkyStateData => ({ ...new AppState().sky, ...patch });
const line = (id: string, azimuth: number, elevation: number, length = 0.2) => ({
  id,
  seed: 1,
  points: [0, 0.5, 1].map((t) => ({ azimuth: azimuth + (t - 0.5) * length, elevation }))
});
const idOf = (path: SkyElementPath) => (path.element as { id: string }).id;

describe('Himmel-Radiergummi', () => {
  const camera = lookAtSky();
  const middleOf = (path: SkyElementPath) => {
    const points = projectSkyPath(path, camera, W, H).flat();
    return points[Math.floor(points.length / 2)];
  };
  const pick = (paths: SkyElementPath[], ...stroke: Array<{ x: number; y: number }>): string[] =>
    [...pickSkyElements(stroke, paths, camera, W, H)].map(idOf);

  const allKinds = sky({
    clouds: [line('wolke', -0.35, 0.45)],
    stormClouds: [line('gewitter', 0.35, 0.45)],
    mist: [line('nebel', -0.35, 0.15)],
    auroras: [{ ...line('nordlicht', 0, 0.75), palette: 'ice' }],
    rainbows: [
      { id: 'regenbogen', startAzimuth: -0.3, endAzimuth: 0.3, baseElevation: 0, peakElevation: 0.3 }
    ]
  });

  it('entfernt jede Art von Himmels-Element mit einem Tipp darauf', () => {
    const paths = getSkyElementPaths(allKinds);
    expect(paths.map(idOf).sort()).toEqual(['gewitter', 'nebel', 'nordlicht', 'regenbogen', 'wolke']);
    for (const path of paths) expect(pick(paths, middleOf(path))).toEqual([idOf(path)]);
  });

  it('lässt beim Tippen daneben alles stehen', () => {
    const paths = getSkyElementPaths(allKinds);
    expect(pick(paths, { x: 5, y: 595 })).toEqual([]);
    expect(pick([], { x: 400, y: 300 })).toEqual([]);
  });

  it('entfernt bei Überlagerung nur das Element, dessen Mitte am nächsten liegt', () => {
    const paths = getSkyElementPaths(
      sky({ clouds: [line('unten', 0, 0.42), line('oben', 0, 0.47)], mist: [line('nebel', 0, 0.44)] })
    );
    for (const path of paths) expect(pick(paths, middleOf(path))).toEqual([idOf(path)]);
  });

  it('entfernt beim Wischen alles, worüber der Finger geht', () => {
    const paths = getSkyElementPaths(
      sky({ clouds: [line('links', -0.4, 0.45), line('mitte', 0, 0.45), line('rechts', 0.4, 0.45)] })
    );
    const [left, middle, right] = paths.map(middleOf);
    expect(pick(paths, left, middle)).toEqual(['links', 'mitte']);
    expect(pick(paths, left, middle, right)).toEqual(['links', 'mitte', 'rechts']);
  });

  it('trifft Nordlichter auf halber Höhe des Vorhangs, nicht nur am gemalten Strich', () => {
    const [aurora] = getSkyElementPaths(sky({ auroras: [{ ...line('n', 0, 0.4), palette: 'ice' }] }));
    const [strokeLine] = getSkyElementPaths(sky({ clouds: [line('strich', 0, 0.4)] }));
    expect(middleOf(aurora).y).toBeLessThan(middleOf(strokeLine).y - 40);
    expect(pick([aurora], middleOf(aurora))).toEqual(['n']);
    expect(pick([aurora], middleOf(strokeLine))).toEqual(['n']);
  });

  it('folgt der Wolke, während sie im Wind schwebt', () => {
    const clouds = sky({ clouds: [line('wolke', 0, 0.45)] });
    const drift = new THREE.Matrix4().makeRotationY(0.3);
    const [resting] = getSkyElementPaths(clouds);
    const [drifted] = getSkyElementPaths(clouds, () => drift);
    expect(Math.abs(middleOf(drifted).x - middleOf(resting).x)).toBeGreaterThan(100);
  });

  it('trifft nichts, was hinter der Kamera liegt', () => {
    const paths = getSkyElementPaths(sky({ clouds: [line('hinten', Math.PI, 0.2, 1.2)] }));
    expect(projectSkyPath(paths[0], camera, W, H)).toEqual([]);
    const grid = Array.from({ length: 81 }, (_, i) => ({
      x: (i % 9) * 100,
      y: Math.floor(i / 9) * 75
    }));
    expect(pick(paths, ...grid)).toEqual([]);
  });
});
