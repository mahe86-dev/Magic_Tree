import * as THREE from 'three';

export interface WindUniforms {
  uTime: { value: number };
  uWindStrength: { value: number };
  uWindDir: { value: THREE.Vector2 };
  uGust: { value: number };
}

/**
 * Simuliert kontinuierlichen, organischen Märchenwald-Wind mit sanften Böen.
 * Stellt gemeinsame Uniforms für Shader (Blätter, Zweige) und CPU-Animationen (Lianen, Wolken) bereit.
 */
export class WindSystem {
  public strength = 0.55;
  public readonly direction = new THREE.Vector2(1, 0.35).normalize();
  public elapsed = 0;
  public currentGust = 0;

  public readonly uniforms: WindUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: 0.55 },
    uWindDir: { value: new THREE.Vector2(1, 0.35).normalize() },
    uGust: { value: 0 }
  };

  public setStrength(value: number): void {
    this.strength = THREE.MathUtils.clamp(value, 0, 1.5);
    this.uniforms.uWindStrength.value = this.strength;
  }

  public update(dt: number): void {
    this.elapsed += dt;
    const t = this.elapsed;

    // Organische Windböen aus mehreren unharmonischen Sinuswellen
    const slowWave = Math.sin(t * 0.42) * 0.5 + 0.5;
    const medWave = Math.sin(t * 1.13 + 1.4) * 0.35 + 0.35;
    const microWave = Math.sin(t * 2.7 + 0.6) * 0.15;
    this.currentGust = THREE.MathUtils.clamp((slowWave * 0.65 + medWave * 0.35 + microWave) * this.strength, 0, 1.8);

    // Leichte Windrichtungs-Schwankung
    const angle = 0.32 + Math.sin(t * 0.17) * 0.28;
    this.direction.set(Math.cos(angle), Math.sin(angle));

    this.uniforms.uTime.value = t;
    this.uniforms.uWindStrength.value = this.strength;
    this.uniforms.uWindDir.value.copy(this.direction);
    this.uniforms.uGust.value = this.currentGust;
  }

  /**
   * Berechnet einen lokalen Wind-Versatz im 3D-Raum (z. B. für Lianen oder Partikel).
   */
  public sampleDisplacement(position: THREE.Vector3, flexibility = 1): THREE.Vector3 {
    const t = this.elapsed;
    const phase = position.x * 0.45 + position.z * 0.35 + position.y * 0.25;
    const primary = Math.sin(t * 1.8 - phase) * 0.65 + Math.sin(t * 3.1 - phase * 1.6) * 0.35;
    const amp = (0.12 + this.currentGust * 0.24) * this.strength * flexibility;
    return new THREE.Vector3(
      this.direction.x * primary * amp,
      Math.cos(t * 1.3 - phase) * amp * 0.22,
      this.direction.y * primary * amp
    );
  }
}
