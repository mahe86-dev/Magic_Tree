import type * as THREE from 'three';

/**
 * Leistungsanzeige zum Testen auf fremden Geräten, einblendbar mit „?fps“ in der Adresse.
 * Zeigt Bildrate, längstes Einzelbild, Auflösung und Grafikchip. Es wird nichts verschickt.
 */
export function createFpsDisplay(renderer: THREE.WebGLRenderer): (frameMs: number) => void {
  const el = document.createElement('div');
  el.className = 'fps-display';
  document.body.appendChild(el);

  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const chip = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  let elapsed = 0;
  let frames = 0;
  let longest = 0;

  return (frameMs) => {
    elapsed += frameMs;
    frames++;
    longest = Math.max(longest, frameMs);
    if (elapsed < 1000) return;

    const { width, height } = renderer.domElement;
    const fps = Math.round((frames * 1000) / elapsed);
    el.textContent = `${fps} Bilder/s · längstes ${Math.round(longest)} ms · ${width}×${height} · ${chip}`;
    elapsed = 0;
    frames = 0;
    longest = 0;
  };
}
