import * as THREE from 'three';
import type { SkyBodyType, SkyMood, SkyStateData } from '../core/AppState';

interface MoodPalette {
  zenith: THREE.Color;
  mid: THREE.Color;
  horizon: THREE.Color;
  fog: THREE.Color;
  fogDensity: number;
  lightColor: THREE.Color;
  lightIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  /** Aufhelllicht gegenüber von Sonne/Mond: hält die Schattenseite des Baums lesbar */
  rimColor: THREE.Color;
  rimIntensity: number;
  starIntensity: number;
  haloColor: THREE.Color;
  /** Wie stark Sonne oder Mond den Himmel um sich herum aufhellen */
  haloStrength: number;
  /** Leuchtkraft über 1: Nur so hebt sich die Scheibe vom hellen Himmel ab */
  sunColor: THREE.Color;
  cloudTint: THREE.Color;
  cloudShadow: THREE.Color;
  bloomStrength: number;
}

const MOOD_PALETTES: Record<SkyMood, MoodPalette> = {
  moonlit: {
    zenith: new THREE.Color(0x060b1c),
    mid: new THREE.Color(0x132042),
    horizon: new THREE.Color(0x233b5c),
    fog: new THREE.Color(0x14223a),
    fogDensity: 0.015,
    lightColor: new THREE.Color(0xb8d4ff),
    lightIntensity: 1.45,
    hemiSky: new THREE.Color(0x4b6fa8),
    hemiGround: new THREE.Color(0x13221d),
    hemiIntensity: 0.68,
    rimColor: new THREE.Color(0x6ad6c8),
    rimIntensity: 0.85,
    starIntensity: 1.0,
    haloColor: new THREE.Color(0xc8e4ff),
    haloStrength: 0.13,
    sunColor: new THREE.Color(0xffe9a0).multiplyScalar(1.9),
    cloudTint: new THREE.Color(0x5a749e),
    cloudShadow: new THREE.Color(0x1a2844),
    bloomStrength: 0.4
  },
  twilight: {
    zenith: new THREE.Color(0x171235),
    mid: new THREE.Color(0x482450),
    horizon: new THREE.Color(0xd06a52),
    fog: new THREE.Color(0x3a2544),
    fogDensity: 0.0135,
    lightColor: new THREE.Color(0xffa970),
    lightIntensity: 2.0,
    hemiSky: new THREE.Color(0x9b6496),
    hemiGround: new THREE.Color(0x211e2b),
    hemiIntensity: 0.72,
    rimColor: new THREE.Color(0xffc978),
    rimIntensity: 1.05,
    starIntensity: 0.45,
    haloColor: new THREE.Color(0xffb86b),
    haloStrength: 0.21,
    sunColor: new THREE.Color(0xffbe74).multiplyScalar(2),
    cloudTint: new THREE.Color(0xe0917a),
    cloudShadow: new THREE.Color(0x442a4d),
    bloomStrength: 0.36
  },
  dawn: {
    zenith: new THREE.Color(0x284b7a),
    mid: new THREE.Color(0x7d8eb5),
    horizon: new THREE.Color(0xffcfa8),
    fog: new THREE.Color(0x8fa1ba),
    fogDensity: 0.011,
    lightColor: new THREE.Color(0xffe1b8),
    lightIntensity: 2.9,
    hemiSky: new THREE.Color(0xb7d0ee),
    hemiGround: new THREE.Color(0x2d4233),
    hemiIntensity: 1.0,
    rimColor: new THREE.Color(0xffe8b0),
    rimIntensity: 1.5,
    starIntensity: 0.08,
    haloColor: new THREE.Color(0xffe5b0),
    haloStrength: 0.2,
    sunColor: new THREE.Color(0xffdf9c).multiplyScalar(1.9),
    cloudTint: new THREE.Color(0xffe4cc),
    cloudShadow: new THREE.Color(0x7c8ead),
    bloomStrength: 0.28
  },
  day: {
    zenith: new THREE.Color(0x2b6cb0),
    mid: new THREE.Color(0x69a7d6),
    horizon: new THREE.Color(0xc5e6e8),
    fog: new THREE.Color(0x9bc9d6),
    fogDensity: 0.0095,
    lightColor: new THREE.Color(0xfff5db),
    lightIntensity: 3.4,
    hemiSky: new THREE.Color(0xb5e1ff),
    hemiGround: new THREE.Color(0x365239),
    hemiIntensity: 1.05,
    rimColor: new THREE.Color(0xd2f7e8),
    rimIntensity: 1.8,
    starIntensity: 0.0,
    haloColor: new THREE.Color(0xfff3c4),
    haloStrength: 0.19,
    sunColor: new THREE.Color(0xffe9a0).multiplyScalar(1.9),
    cloudTint: new THREE.Color(0xf8fbff),
    cloudShadow: new THREE.Color(0x9bb8cf),
    bloomStrength: 0.22
  }
};

export const SKY_RADIUS = 135;

/** Farbe des Himmels in einer Richtung, samt Schein um Sonne oder Mond. Das Wasser spiegelt denselben. */
export const SKY_COLOR_GLSL = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uHaloColor;
  uniform float uHaloStrength;
  uniform vec3 uCelestialDir;

  vec3 getSkyColor(vec3 dir, float innerGlow) {
    float h = clamp(dir.y, 0.0, 1.0);
    vec3 color = mix(uHorizon, uMid, smoothstep(0.0, 0.28, h));
    color = mix(color, uZenith, smoothstep(0.24, 0.85, h));
    float toward = max(dot(dir, uCelestialDir), 0.0);
    float glow = pow(toward, 12.0) * 0.7 + pow(toward, 140.0) * innerGlow;
    return color + uHaloColor * uHaloStrength * glow;
  }
`;

/**
 * Erzeugt die prozedurale Himmelskuppel (GLSL-Shader mit Sternen & Halo),
 * platzierbare Sonne / Mond sowie die vollständig gekoppelte 3D-Beleuchtung.
 */
export class SkySystem {
  public readonly group = new THREE.Group();
  public readonly skyDome: THREE.Mesh;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly rimLight: THREE.DirectionalLight;

  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly celestialGroup = new THREE.Group();
  private readonly moonMesh: THREE.Mesh;
  private readonly sunMesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly haloSprite: THREE.Sprite;

  private body: SkyBodyType = 'sun';
  private mood: SkyMood = 'day';
  private azimuth = -0.45;
  private elevation = 0.56;
  private celestialDir = new THREE.Vector3(0, 0.56, -1).normalize();

  constructor(private readonly scene: THREE.Scene) {
    this.group.name = 'SkySystem';

    // 1. Prozeduraler Himmelsshader (Verlauf + Sterne + Sonnen-/Mond-Halo)
    this.skyMaterial = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: MOOD_PALETTES.day.zenith.clone() },
        uMid: { value: MOOD_PALETTES.day.mid.clone() },
        uHorizon: { value: MOOD_PALETTES.day.horizon.clone() },
        uHaloColor: { value: MOOD_PALETTES.day.haloColor.clone() },
        uHaloStrength: { value: MOOD_PALETTES.day.haloStrength },
        uCelestialDir: { value: this.celestialDir.clone() },
        uStarIntensity: { value: 0.0 },
        uTime: { value: 0 }
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        ${SKY_COLOR_GLSL}
        uniform float uStarIntensity;
        uniform float uTime;
        varying vec3 vWorldDir;

        float hash31(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          vec3 col = getSkyColor(dir, 1.0);

          // Prozeduraler Sternenhimmel bei Nacht/Dämmerung
          if (uStarIntensity > 0.01 && dir.y > 0.03) {
            vec3 grid = floor(dir * 220.0);
            float n = hash31(grid);
            if (n > 0.9945) {
              float twinkle = 0.6 + 0.4 * sin(uTime * (1.8 + fract(n * 73.1) * 3.0) + n * 100.0);
              float starBright = smoothstep(0.9945, 0.9998, n) * twinkle * smoothstep(0.03, 0.25, dir.y);
              col += vec3(0.88, 0.93, 1.0) * starBright * uStarIntensity * 1.4;
            }
          }

          // Unterhalb des Horizonts sanft abdunkeln
          if (dir.y < 0.0) {
            col = mix(uHorizon, uHorizon * 0.42, clamp(-dir.y * 4.0, 0.0, 1.0));
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `
    });

    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 36, 24), this.skyMaterial);
    this.skyDome.renderOrder = -10;
    this.group.add(this.skyDome);

    // 2. Prozeduraler Mond (mit Canvas-Kratern) & leuchtende Sonne
    const moonTexture = this.createMoonCanvasTexture();
    this.moonMesh = new THREE.Mesh(
      new THREE.SphereGeometry(5.6, 28, 28),
      new THREE.MeshBasicMaterial({
        map: moonTexture,
        // Etwas unter Weiß, sonst überstrahlt der Mond seine eigenen Krater
        color: new THREE.Color(0xeef6ff).multiplyScalar(0.88),
        fog: false
      })
    );

    this.sunMesh = new THREE.Mesh(
      new THREE.SphereGeometry(6.2, 28, 28),
      new THREE.MeshBasicMaterial({
        color: MOOD_PALETTES.day.sunColor.clone(),
        fog: false
      })
    );

    this.haloSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.createGlowSpriteTexture(),
        color: new THREE.Color(0xd2e9ff),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false
      })
    );

    this.celestialGroup.add(this.moonMesh, this.sunMesh, this.haloSprite);
    this.group.add(this.celestialGroup);

    // 3. Beleuchtung (gekoppelt an Sonne/Mond)
    this.sunLight = new THREE.DirectionalLight(0xb8d4ff, 1.55);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 70;
    const d = 17;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d + 2;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0003;
    this.sunLight.shadow.normalBias = 0.014;
    this.group.add(this.sunLight);
    this.group.add(this.sunLight.target);
    this.sunLight.target.position.set(0, 3.2, 0);

    this.hemiLight = new THREE.HemisphereLight(0x4b6fa8, 0x13221d, 0.72);
    this.group.add(this.hemiLight);

    // Aufhelllicht ohne eigenen Schatten für die sonnenabgewandte Seite
    this.rimLight = new THREE.DirectionalLight(0x6ad6c8, 0.55);
    this.rimLight.position.set(-10, 8, 12);
    this.group.add(this.rimLight);

    this.scene.add(this.group);
    this.applyState({
      body: this.body,
      mood: this.mood,
      season: 'summer',
      azimuth: this.azimuth,
      elevation: this.elevation,
      clouds: [],
      stormClouds: [],
      mist: [],
      rainbows: [],
      auroras: [],
      weather: 'none'
    });
  }

  public applyState(state: SkyStateData): number {
    this.body = state.body;
    this.mood = state.mood;
    this.azimuth = state.azimuth;
    this.elevation = THREE.MathUtils.clamp(state.elevation, 0.06, 1.5);

    const palette = MOOD_PALETTES[this.mood];

    // Kugelkoordinaten -> 3D-Richtung auf der Himmelskuppel
    const cosEl = Math.cos(this.elevation);
    this.celestialDir.set(
      Math.sin(this.azimuth) * cosEl,
      Math.sin(this.elevation),
      -Math.cos(this.azimuth) * cosEl
    ).normalize();

    const celestialDist = SKY_RADIUS * 0.84;
    this.celestialGroup.position.copy(this.celestialDir).multiplyScalar(celestialDist);

    this.moonMesh.visible = this.body === 'moon';
    this.sunMesh.visible = this.body === 'sun';
    this.sunMesh.material.color.copy(palette.sunColor);
    this.haloSprite.material.color.copy(palette.haloColor);
    this.haloSprite.material.opacity = palette.haloStrength;
    this.haloSprite.scale.setScalar(this.body === 'sun' ? 29 : 24);

    // Shader-Farben & Nebel aktualisieren
    this.skyMaterial.uniforms.uZenith.value.copy(palette.zenith);
    this.skyMaterial.uniforms.uMid.value.copy(palette.mid);
    this.skyMaterial.uniforms.uHorizon.value.copy(palette.horizon);
    this.skyMaterial.uniforms.uHaloColor.value.copy(palette.haloColor);
    this.skyMaterial.uniforms.uHaloStrength.value = palette.haloStrength;
    this.skyMaterial.uniforms.uCelestialDir.value.copy(this.celestialDir);
    this.skyMaterial.uniforms.uStarIntensity.value = palette.starIntensity;

    // Nebel leicht erwärmen, wenn Sonne tief steht
    const lowFactor = 1 - THREE.MathUtils.smoothstep(this.elevation, 0.06, 0.42);
    const fogColor = palette.fog.clone();
    if (this.body === 'sun' && this.mood !== 'moonlit') {
      fogColor.lerp(new THREE.Color(0xd67d5e), lowFactor * 0.35);
    }
    this.scene.fog = new THREE.FogExp2(fogColor.getHex(), palette.fogDensity);

    // Lichtposition exakt zur Sonne / zum Mond ausrichten
    this.sunLight.position.copy(this.celestialDir).multiplyScalar(28);
    this.sunLight.position.y = Math.max(3.5, this.sunLight.position.y);
    this.sunLight.color.copy(palette.lightColor);
    this.sunLight.intensity = palette.lightIntensity;

    this.hemiLight.color.copy(palette.hemiSky);
    this.hemiLight.groundColor.copy(palette.hemiGround);
    this.hemiLight.intensity = palette.hemiIntensity;

    // Aufhelllicht immer auf der sonnenabgewandten Seite
    this.rimLight.position.set(
      -this.celestialDir.x * 16,
      7.5,
      -this.celestialDir.z * 16
    );
    this.rimLight.color.copy(palette.rimColor);
    this.rimLight.intensity = palette.rimIntensity;

    return palette.bloomStrength;
  }

  /** Farben des Himmels, damit er sich im Wasser spiegeln kann; sie folgen jeder Änderung von selbst */
  public get skyUniforms(): Record<string, THREE.IUniform> {
    const { uZenith, uMid, uHorizon, uHaloColor, uHaloStrength, uCelestialDir } = this.skyMaterial.uniforms;
    return { uZenith, uMid, uHorizon, uHaloColor, uHaloStrength, uCelestialDir };
  }

  public getCloudPalette(): { tint: THREE.Color; shadow: THREE.Color; celestialDir: THREE.Vector3 } {
    const palette = MOOD_PALETTES[this.mood];
    return {
      tint: palette.cloudTint.clone(),
      shadow: palette.cloudShadow.clone(),
      celestialDir: this.celestialDir.clone()
    };
  }

  public isNightLike(): boolean {
    return this.mood === 'moonlit' || this.mood === 'twilight';
  }

  public update(elapsed: number): void {
    this.skyMaterial.uniforms.uTime.value = elapsed;
    // Ganz dezentes langsames Drehen des Mondes für Lebendigkeit
    this.moonMesh.rotation.y = elapsed * 0.015;
  }

  private createMoonCanvasTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(size * 0.4, size * 0.38, 12, size * 0.5, size * 0.5, size * 0.65);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.65, '#dce8f8');
      grad.addColorStop(1, '#a9bdd9');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);

      // Sanfte prozedurale Krater
      const craters = [
        [0.32, 0.36, 22, 0.24],
        [0.62, 0.28, 18, 0.2],
        [0.54, 0.58, 28, 0.26],
        [0.25, 0.64, 15, 0.19],
        [0.74, 0.55, 16, 0.21],
        [0.44, 0.22, 11, 0.16],
        [0.68, 0.72, 12, 0.18]
      ];
      for (const [cx, cy, r, a] of craters) {
        ctx.beginPath();
        ctx.arc(cx * size, cy * size, r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(92, 116, 152, ${a})`;
        ctx.fill();
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createGlowSpriteTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
      grad.addColorStop(0.25, 'rgba(255, 255, 255, 0.42)');
      grad.addColorStop(0.6, 'rgba(255, 255, 255, 0.12)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
}
