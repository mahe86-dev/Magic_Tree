import * as THREE from 'three';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

const BLUR_X = new THREE.Vector2(1, 0);
const BLUR_Y = new THREE.Vector2(0, 1);

/**
 * UnrealBloomPass, der seinen Schein als eigene Textur liefert, statt ihn in das Szenenbild
 * zurückzuschreiben. Das Zurückschreiben in ein kantengeglättetes Bild kostet auf Handys besonders viel,
 * weil dort alle Teilbilder ein zweites Mal geladen und zusammengerechnet werden.
 */
class BloomTexturePass extends UnrealBloomPass {
  constructor(size: THREE.Vector2, strength: number, radius: number, threshold: number) {
    super(size, strength, radius, threshold);
    // Reine Bildfilter brauchen keinen Tiefenpuffer
    for (const target of [
      this.renderTargetBright,
      ...this.renderTargetsHorizontal,
      ...this.renderTargetsVertical
    ]) {
      target.depthBuffer = false;
    }
  }

  public renderTexture(renderer: THREE.WebGLRenderer, scene: THREE.Texture): THREE.Texture {
    const draw = (
      material: THREE.ShaderMaterial,
      uniforms: Record<string, unknown>,
      target: THREE.WebGLRenderTarget
    ): THREE.Texture => {
      for (const [name, value] of Object.entries(uniforms)) material.uniforms[name].value = value;
      this.fsQuad.material = material;
      renderer.setRenderTarget(target);
      this.fsQuad.render(renderer);
      return target.texture;
    };

    let source = draw(
      this.materialHighPassFilter,
      { tDiffuse: scene, luminosityThreshold: this.threshold },
      this.renderTargetBright
    );
    this.separableBlurMaterials.forEach((blur, i) => {
      const horizontal = draw(
        blur,
        { colorTexture: source, direction: BLUR_X },
        this.renderTargetsHorizontal[i]
      );
      source = draw(
        blur,
        { colorTexture: horizontal, direction: BLUR_Y },
        this.renderTargetsVertical[i]
      );
    });
    return draw(
      this.compositeMaterial,
      { bloomStrength: this.strength, bloomRadius: this.radius },
      this.renderTargetsHorizontal[0]
    );
  }
}

/**
 * Verleiht leuchtenden Elementen (Glühwürmchen, Mond-Halo, magische Pilze, Eulen-Augen)
 * einen weichen märchenhaften Schein, ohne die Szene zu überstrahlen.
 *
 * Ablauf: Szene mit Kantenglättung zeichnen → Schein berechnen → beides in einem Schritt ausgeben.
 */
export class PostProcessing {
  private readonly sceneTarget: THREE.WebGLRenderTarget;
  private readonly bloomPass: BloomTexturePass;
  private readonly outputPass = new OutputPass();

  constructor(renderer: THREE.WebGLRenderer, width: number, height: number) {
    // Auf hochauflösenden Displays (Handy) genügt die halbe Glättungsstufe
    this.sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: renderer.getPixelRatio() >= 2 ? 2 : 4,
      resolveDepthBuffer: false
    });

    this.bloomPass = new BloomTexturePass(
      new THREE.Vector2(1, 1),
      0.42, // Stärke
      0.55, // Radius
      0.78 // Schwelle: nur wirklich helle/emissive Elemente leuchten
    );

    this.outputPass.renderToScreen = true;
    const { material } = this.outputPass;
    const readScene = 'gl_FragColor = texture2D( tDiffuse, vUv );';
    if (!material.fragmentShader.includes(readScene)) {
      throw new Error('OutputPass hat sich geändert: Schein kann nicht eingefügt werden.');
    }
    material.uniforms.tBloom = { value: null };
    material.fragmentShader = material.fragmentShader
      .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse;\nuniform sampler2D tBloom;')
      .replace(
        readScene,
        `${readScene}
         vec4 bloom = texture2D( tBloom, vUv );
         gl_FragColor.rgb += bloom.rgb * bloom.a;`
      );

    this.resize(width, height, renderer.getPixelRatio());
  }

  public setBloomStrength(strength: number): void {
    this.bloomPass.strength = strength;
  }

  public resize(width: number, height: number, pixelRatio: number): void {
    this.sceneTarget.setSize(
      Math.max(1, Math.floor(width * pixelRatio)),
      Math.max(1, Math.floor(height * pixelRatio))
    );
    // Der weiche Schein braucht keine Display-Auflösung und sieht so auf jedem Gerät gleich aus
    this.bloomPass.setSize(Math.max(1, width), Math.max(1, height));
  }

  public render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    renderer.setRenderTarget(this.sceneTarget);
    renderer.render(scene, camera);

    const bloom = this.bloomPass.renderTexture(renderer, this.sceneTarget.texture);
    this.outputPass.material.uniforms.tBloom.value = bloom;
    this.outputPass.render(renderer, this.sceneTarget, this.sceneTarget, 0, false);
  }
}
