import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  mapScreenToSkySpherical,
  mapStrokeToBranchAnchors,
  mapStrokeToLianaPlacement,
  mapStrokeToStoneShape,
  mapStrokeToSurfaceHits,
  mapStrokeToVolumeZone,
  mapTapToPerchPoint,
  projectWorldToScreen,
  screenToTree2D
} from '../src/editor/ProjectionMapper';
import { WindSystem } from '../src/core/WindSystem';
import { SceneObjectManager } from '../src/objects/ObjectRegistry';
import { createDefaultObjectRegistry } from '../src/objects/plugins';
import { createDefaultClearingStonePayloads } from '../src/objects/plugins/StonePlugins';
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

  it('leitet aus einer 2D-Steinform am Boden Größe, Proportionen und 8-Sektor-Profil ab', () => {
    const cam = makeEditCamera();
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial()
    );
    ground.updateMatrixWorld();

    // Breiter flacher Stein auf dem Boden im Vordergrund
    const leftBase = projectWorldToScreen(new THREE.Vector3(-4.2, 0, 2.0), cam, width, height);
    const rightBase = projectWorldToScreen(new THREE.Vector3(-1.4, 0, 2.0), cam, width, height);
    const topMid = projectWorldToScreen(new THREE.Vector3(-2.8, 0.9, 2.0), cam, width, height);

    const stroke = [
      { x: leftBase.x, y: leftBase.y },
      { x: leftBase.x + 12, y: topMid.y },
      { x: topMid.x, y: topMid.y },
      { x: rightBase.x - 12, y: topMid.y },
      { x: rightBase.x, y: rightBase.y },
      { x: topMid.x, y: leftBase.y }
    ];

    const shape = mapStrokeToStoneShape(stroke, ground, cam, width, height, 0, () => 0);
    expect(shape).not.toBeNull();
    expect(shape!.radiusX).toBeGreaterThan(shape!.radiusY);
    expect(shape!.profile).toHaveLength(8);
    expect(Math.abs(shape!.position.y)).toBeLessThan(0.15);

    ground.geometry.dispose();
    (ground.material as THREE.Material).dispose();
  });

  it('trifft Standard-Steine per Raycast im Edit-Mode sauber für Efeu & Moos', () => {
    const cam = makeEditCamera();
    const scene = new THREE.Scene();
    const registry = createDefaultObjectRegistry();
    const manager = new SceneObjectManager(scene, registry, {
      getSkeleton: () => null,
      wind: new WindSystem(),
      isNight: () => false
    });

    const defaults = createDefaultClearingStonePayloads(() => 0);
    for (const d of defaults) {
      manager.spawnFromPlacement(d.pluginId, d.payload, d.seed);
    }
    scene.updateMatrixWorld(true);

    const stones = manager.getObjectsByCategory('stones');
    expect(stones.length).toBe(11);

    // Jeden im Bild sichtbaren Stein anprojizieren und per mapStrokeToSurfaceHits + IvyPlugin treffen!
    let visibleCount = 0;
    let hitCount = 0;
    let ivyCount = 0;
    const tree = generateTreeFromSketch('oak', createPresetSketch('oak'), 42);
    const managerWithTree = new SceneObjectManager(scene, registry, {
      getSkeleton: () => tree.skeleton,
      wind: new WindSystem(),
      isNight: () => false
    });
    for (const stone of stones) {
      const targetPt = stone.position.clone().add(new THREE.Vector3(0, 0.25, 0));
      const sp = projectWorldToScreen(targetPt, cam, width, height);
      if (sp.x >= 20 && sp.x <= width - 20 && sp.y >= 20 && sp.y <= height - 20) {
        visibleCount++;
        const hits = mapStrokeToSurfaceHits([sp], [tree.barkMesh, ...stones], cam, width, height);
        if (hits.length > 0) {
          hitCount++;
          const created = managerWithTree.spawnFromPlacement('ivy', { surfaceHits: hits }, 123);
          if (created) ivyCount++;
        }
      }
    }
    expect(visibleCount).toBeGreaterThan(3);
    expect(hitCount).toBe(visibleCount);
    expect(ivyCount).toBe(visibleCount);
    tree.dispose();
    managerWithTree.clear();
    manager.clear();
  });

  it('setzt Tiere nur bei einem Tipp auf oder nahe am Baum', () => {
    const cam = makeEditCamera();
    const { skeleton } = generateTreeFromSketch('oak', createPresetSketch('oak'), 1337);
    const tap = (x: number, y: number) => mapTapToPerchPoint({ x, y }, skeleton, cam, width, height);

    for (const [x, y] of [[5, 5], [width - 5, 5], [5, height - 5], [width - 5, height - 5]]) {
      expect(tap(x, y)).toBeNull();
    }

    const target = skeleton.perchPoints[4];
    const onScreen = projectWorldToScreen(target.position, cam, width, height);
    expect(tap(onScreen.x + 25, onScreen.y - 20)).not.toBeNull();

    // Sind die getroffenen Plätze belegt, weicht das Tier auf den nächsten freien aus
    for (const p of skeleton.perchPoints) p.occupiedBy = 'jemand';
    skeleton.perchPoints[0].occupiedBy = null;
    expect(tap(onScreen.x, onScreen.y)).toBe(skeleton.perchPoints[0]);
    expect(tap(5, 5)).toBeNull();
  });

  it('liefert für denselben Strich aus jeder Blickrichtung dieselbe Glühwürmchen-Zone', () => {
    const stroke = [
      { x: 250, y: 300 },
      { x: 850, y: 480 }
    ];
    const zoneAt = (deg: number) => {
      const rad = THREE.MathUtils.degToRad(deg);
      const cam = new THREE.PerspectiveCamera(24, width / height, 0.1, 300);
      cam.position.set(Math.sin(rad) * 29, 4.35, Math.cos(rad) * 29);
      cam.lookAt(0, 4.35, 0);
      cam.updateMatrixWorld();
      const zone = mapStrokeToVolumeZone(stroke, cam, width, height, rad);
      return { zone, screen: projectWorldToScreen(zone.center, cam, width, height) };
    };

    const front = zoneAt(0);
    expect(front.zone.radiusX).toBeGreaterThan(2);
    for (const deg of [45, 90, 180, 300]) {
      const { zone, screen } = zoneAt(deg);
      expect(zone.radiusX).toBeCloseTo(front.zone.radiusX, 4);
      expect(zone.radiusZ).toBeCloseTo(front.zone.radiusZ, 4);
      expect(screen.x).toBeCloseTo(front.screen.x, 1);
      expect(zone.rotY).toBeCloseTo(THREE.MathUtils.degToRad(deg), 6);
    }

    // Der Schwarm breitet sich bei 90° entlang der Z-Achse aus statt entlang X
    const manager = new SceneObjectManager(new THREE.Scene(), createDefaultObjectRegistry(), {
      getSkeleton: () => null,
      wind: new WindSystem(),
      isNight: () => true
    });
    const swarm = manager.spawnFromPlacement('firefly', { volumeZone: zoneAt(90).zone }, 5)!;
    const size = new THREE.Box3()
      .setFromPoints(swarm.object3D.children.map((c) => c.position))
      .getSize(new THREE.Vector3());
    expect(size.z).toBeGreaterThan(size.x);
  });
});
