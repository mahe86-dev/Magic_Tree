import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { WindSystem } from '../src/core/WindSystem';
import {
  generateForkedLightningSegments,
  StormCloudSystem
} from '../src/environment/StormCloudSystem';

describe('StormCloudSystem & gegabelte Blitze', () => {
  it('erzeugt ein realistisch gegabeltes Blitz-Skelett mit Hauptkanal & Seitenästen', () => {
    const origin = new THREE.Vector3(0, 32, -75);
    const target = new THREE.Vector3(4, -5.5, -78);
    const segs = generateForkedLightningSegments(origin, target, 4242);

    // Hauptkanal hat 16 Segmente; mit 3-5 Haupt- & Sekundär-Gabelungen deutlich mehr als 25 Segmente
    expect(segs.length).toBeGreaterThan(25);
    // Startpunkt entspricht dem Wolken-Ursprung
    expect(segs[0].start.distanceTo(origin)).toBeLessThan(0.01);
    // Endpunkt des Hauptkanals (Segment 15) erreicht das Hintergrund-Einschlagsziel
    expect(segs[15].end.distanceTo(target)).toBeLessThan(0.01);
  });

  it('spawnt Gewitterwolken und zündet Blitze inkl. Donner-Callback im Zeitverlauf', () => {
    const scene = new THREE.Scene();
    const wind = new WindSystem();
    let strikeCount = 0;
    const storm = new StormCloudSystem(scene, () => {
      strikeCount++;
    });

    storm.syncStormClouds(
      [
        {
          id: 'storm-1',
          seed: 777,
          points: [
            { azimuth: -0.25, elevation: 0.38 },
            { azimuth: 0.0, elevation: 0.42 },
            { azimuth: 0.25, elevation: 0.38 }
          ]
        }
      ],
      {
        tint: new THREE.Color(0xf8fbff),
        shadow: new THREE.Color(0x9bb8cf),
        celestialDir: new THREE.Vector3(0, 0.5, -1).normalize()
      }
    );

    expect(storm.getStormCloudCount()).toBe(1);

    // 7 Sekunden simulieren -> erster Blitz (3..6 s) muss sicher ausgelöst haben
    for (let i = 0; i < 70; i++) {
      storm.update(0.1, wind);
    }
    expect(strikeCount).toBeGreaterThanOrEqual(1);

    // Prüfen: dezenter Zweifarben-Kontrast und lokales Wetterleuchten (globaler Material-Emissive bleibt unverändert)
    const cloudPivot = storm.group.children[0] as THREE.Group;
    const mats = new Set<THREE.MeshStandardMaterial>();
    cloudPivot.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
        mats.add(obj.material);
      }
    });
    expect(mats.size).toBe(2);
    const [matA, matB] = Array.from(mats);
    const lumA = matA.color.r + matA.color.g + matA.color.b;
    const lumB = matB.color.r + matB.color.g + matB.color.b;
    const ratio = Math.min(lumA, lumB) / Math.max(lumA, lumB);
    expect(ratio).toBeGreaterThan(0.75);
    expect(ratio).toBeLessThan(0.95);

    const emissiveBefore = matA.emissive.clone();
    // Weitere 21 Sekunden simulieren -> zweiter Blitz (10..20 s Zufallsintervall) muss folgen
    const prevStrikes = strikeCount;
    for (let i = 0; i < 210; i++) {
      storm.update(0.1, wind);
    }
    expect(strikeCount).toBeGreaterThan(prevStrikes);
    // Globaler Material-Emissive wird durch Blitze nicht mehr aufgehellt (nur lokal per Shader)
    expect(matA.emissive.equals(emissiveBefore)).toBe(true);

    storm.clear();
    expect(storm.getStormCloudCount()).toBe(0);
    expect(storm.getActiveBoltCount()).toBe(0);
  });
});
