import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/**
 * Verleiht leuchtenden Elementen (Glühwürmchen, Mond-Halo, magische Pilze, Eulen-Augen)
 * einen weichen märchenhaften Schein, ohne die Szene zu überstrahlen.
 */
export class PostProcessing {
  public readonly composer: EffectComposer;
  public readonly bloomPass: UnrealBloomPass;
  private enabled = true;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number
  ) {
    this.composer = new EffectComposer(renderer);
    // Das `antialias` des Renderers wirkt nur direkt auf dem Canvas, nicht in den Zwischenbildern der
    // Effekte. Auf hochauflösenden Displays (Handy) genügt die halbe Stufe und spart Leistung.
    const samples = renderer.getPixelRatio() >= 2 ? 2 : 4;
    this.composer.renderTarget1.samples = samples;
    this.composer.renderTarget2.samples = samples;
    const renderPass = new RenderPass(scene, camera);
    this.composer.addPass(renderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, width), Math.max(1, height)),
      0.42, // Stärke
      0.55, // Radius
      0.78  // Schwelle: nur wirklich helle/emissive Elemente leuchten
    );
    this.composer.addPass(this.bloomPass);

    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);
  }

  public setBloomStrength(strength: number): void {
    this.bloomPass.strength = strength;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public resize(width: number, height: number): void {
    this.composer.setSize(Math.max(1, width), Math.max(1, height));
    this.bloomPass.setSize(Math.max(1, width), Math.max(1, height));
  }

  public render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    if (this.enabled) {
      this.composer.render();
    } else {
      renderer.render(scene, camera);
    }
  }
}
