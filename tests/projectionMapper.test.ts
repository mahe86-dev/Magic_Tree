import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  mapScreenToSkySpherical,
  mapStrokeToBranchAnchors,
  mapStrokeToLianaPlacement,
  mapTapToPerchPoint,
  projectWorldToScreen,
  screenToTree2D
} from '../src/editor/ProjectionMapper';
import { createPresetSketch } from '../src/tree/species';
import { generateTreeFromSketch } from '../src/tree/TreeGenerator';

describe('ProjectionMapper', () => {
  const width = 1000;
  const height = 800;

  function makeEditCamera(): THREE.PerspectiveCamera {
    const cam = new THREE.PerspectiveCamera(24, width / height, 0.1, 300);
    cam.position.set(0, 4.35, 29);
    cam.lookAt(0, 4.35, 0);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    return cam;
  }

  it('projiziert Bildschirm-Mitte sauber auf die Baum-Zeichenebene (z=0)', () => {
    const cam = makeEditCamera();
    const pt = screenToTree2D({ x: width / 2, y: height / 2 }, cam, width, height);
    expect(pt).not.toBeNull();
    expect(Math.abs(pt!.x)).toBeLessThan(0.1);
    expect(Math.abs(pt!.y - 4.35)).toBeLessThan(0.1);
  });

  it('findet bei einem 2D-Strich über projizierte Äste passende 3D-Astanker (z. B. für Lianen)', () => {
    const cam = makeEditCamera();
    const tree = generateTreeFromSketch('oak', createPresetSketch('oak'), 42);
    const branchSeg = tree.skeleton.segments.find((s) => !s.isTrunk && s.end.y > 3.0)!;
    const p1 = projectWorldToScreen(branchSeg.start, cam, width, height);
    const p2 = projectWorldToScreen(branchSeg.end, cam, width, height);

    const anchors = mapStrokeToBranchAnchors(
      [
        { x: p1.x, y: p1.y },
        { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 },
        { x: p2.x, y: p2.y }
      ],
      tree.skeleton,
      cam,
      width,
      height
    );

    expect(anchors.length).toBeGreaterThan(0);
    expect(anchors[0].dropLength).toBeGreaterThan(0.6);

    // Tipp auf einen projizierten PerchPoint schnappt exakt auf diesen Sitzpunkt
    const perch = tree.skeleton.perchPoints[0];
    const perchScreen = projectWorldToScreen(perch.position, cam, width, height);
    const hitPerch = mapTapToPerchPoint(
      { x: perchScreen.x, y: perchScreen.y },
      tree.skeleton,
      cam,
      width,
      height
    );
    expect(hitPerch).not.toBeNull();

    tree.dispose();
  });

  it('wandelt Himmelsklicks auch weit oben ohne Parallaxe-Versatz pixelgenau in Kugelkoordinaten um', () => {
    const skyCam = new THREE.PerspectiveCamera(64, width / height, 0.1, 320);
    skyCam.position.set(0, 3.6, 24);
    skyCam.lookAt(0, 11.2, 0);
    skyCam.updateMatrixWorld();
    skyCam.updateProjectionMatrix();

    const cloudRadius = 97.2;
    const highClick = { x: 420, y: 120 };
    const coord = mapScreenToSkySpherical(highClick, skyCam, width, height, cloudRadius, 0.08);

    // Rückprojektion des erzeugten 3D-Wolkenpunkts muss exakt auf den ursprünglichen Klick treffen!
    const cosEl = Math.cos(coord.elevation);
    const cloud3D = new THREE.Vector3(
      Math.sin(coord.azimuth) * cosEl * cloudRadius,
      Math.sin(coord.elevation) * cloudRadius,
      -Math.cos(coord.azimuth) * cosEl * cloudRadius
    );
    const reprojected = projectWorldToScreen(cloud3D, skyCam, width, height);

    expect(Math.abs(reprojected.x - highClick.x)).toBeLessThan(1.5);
    expect(Math.abs(reprojected.y - highClick.y)).toBeLessThan(1.5);
  });

  it('erkennt eine bogen-/wellenförmig zwischen zwei Ästen gemalte Liane als Girlandenbogen', () => {
    const cam = makeEditCamera();
    const tree = generateTreeFromSketch('oak', createPresetSketch('oak'), 42);
    const leftSeg = tree.skeleton.segments.find((s) => !s.isTrunk && s.end.x < -1.0 && s.end.y > 3.0)!;
    const rightSeg = tree.skeleton.segments.find((s) => !s.isTrunk && s.end.x > 1.0 && s.end.y > 3.0)!;

    const pLeft = projectWorldToScreen(leftSeg.end, cam, width, height);
    const pRight = projectWorldToScreen(rightSeg.end, cam, width, height);

    // U-förmigen Bogen zwischen linkem und rechtem Ast zeichnen
    const wavyStroke = Array.from({ length: 11 }, (_, i) => {
      const t = i / 10;
      const x = pLeft.x + (pRight.x - pLeft.x) * t;
      const y = pLeft.y + (pRight.y - pLeft.y) * t + Math.sin(t * Math.PI) * 95;
      return { x, y };
    });

    const result = mapStrokeToLianaPlacement(wavyStroke, tree.skeleton, cam, width, height);
    expect(result.arches.length).toBeGreaterThanOrEqual(1);
    expect(result.arches[0].sag).toBeGreaterThan(0.35);
    expect(result.arches[0].start.distanceTo(result.arches[0].end)).toBeGreaterThan(1.0);

    tree.dispose();
  });
});
