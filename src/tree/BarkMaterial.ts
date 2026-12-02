import * as THREE from 'three';
import { applyTopSnowShader, type SnowUniform } from '../environment/snowShader';
import { createRng, randRange } from '../utils/rng';
import { SPECIES_CONFIGS } from './species';
import type { TreeSpeciesId } from './types';

/**
 * Erzeugt rein aus Code prozedurale Rindenmaterialien per Offscreen-Canvas
 * (inkl. ikonischer weiß-schwarzer Birkenrinde, knorriger Eichenrinde usw.).
 * Funktioniert auch in Headless-/Unit-Test-Umgebungen ohne DOM-Canvas per Fallback.
 */
export function createBarkMaterial(
  species: TreeSpeciesId,
  snowUniform?: SnowUniform
): THREE.MeshStandardMaterial {
  const cfg = SPECIES_CONFIGS[species];

  if (typeof document === 'undefined') {
    const fallback = new THREE.MeshStandardMaterial({
      color: cfg.barkBaseColor,
      roughness: 0.92,
      metalness: 0.02
    });
    applyTopSnowShader(fallback, snowUniform, {
      maxCover: 0.85,
      minSlopeY: 0.34,
      maxSlopeY: 0.82,
      cacheTag: `bark_snow_${species}`
    });
    return fallback;
  }

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (ctx && bCtx) {
    const rng = createRng(species.charCodeAt(0) * 997 + species.charCodeAt(1) * 131);

    ctx.fillStyle = cfg.barkBaseColor;
    ctx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);

    if (species === 'birch') {
      // Helle cremefarbene Papier-Rinde mit markanten waagerechten dunklen Streifen (Lentizellen)
      for (let i = 0; i < 65; i++) {
        const y = rng() * size;
        const h = randRange(rng, 2, 10);
        ctx.fillStyle = rng() > 0.5 ? 'rgba(205, 198, 185, 0.35)' : 'rgba(255, 252, 245, 0.4)';
        ctx.fillRect(0, y, size, h);
      }
      for (let i = 0; i < 110; i++) {
        const x = rng() * size;
        const y = rng() * size;
        const w = randRange(rng, 10, 46);
        const h = randRange(rng, 1.5, 4.5);
        ctx.fillStyle = rng() > 0.25 ? '#262426' : '#4a433d';
        ctx.fillRect(x, y, w, h);
        bCtx.fillStyle = '#303030';
        bCtx.fillRect(x, y, w, h);
      }
      // Einzelne dunklere Rindenflecken
      for (let i = 0; i < 14; i++) {
        const x = rng() * size;
        const y = rng() * size;
        ctx.fillStyle = 'rgba(38, 35, 34, 0.72)';
        ctx.beginPath();
        ctx.ellipse(x, y, randRange(rng, 6, 16), randRange(rng, 3, 7), 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (species === 'pine') {
      // Rötlich-braune schuppige Kiefernrinde
      for (let i = 0; i < 95; i++) {
        const x = rng() * size;
        const y = rng() * size;
        const w = randRange(rng, 12, 28);
        const h = randRange(rng, 22, 54);
        ctx.fillStyle = rng() > 0.45 ? cfg.barkAccentColor : cfg.barkDarkColor;
        ctx.globalAlpha = randRange(rng, 0.35, 0.7);
        ctx.fillRect(x, y, w, h);
        bCtx.fillStyle = rng() > 0.5 ? '#b8b8b8' : '#444444';
        bCtx.fillRect(x, y, w, h);
      }
      ctx.globalAlpha = 1;
    } else {
      // Knorrige vertikale Furchen für Eiche & Trauerweide
      const ridgeCount = species === 'oak' ? 90 : 120;
      for (let i = 0; i < ridgeCount; i++) {
        const x = rng() * size;
        const w = species === 'oak' ? randRange(rng, 2.5, 7) : randRange(rng, 1.5, 4.5);
        ctx.strokeStyle = rng() > 0.3 ? cfg.barkDarkColor : cfg.barkAccentColor;
        ctx.globalAlpha = randRange(rng, 0.35, 0.8);
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        for (let y = 24; y <= size; y += 24) {
          ctx.lineTo(x + randRange(rng, -5, 5), y);
        }
        ctx.stroke();

        bCtx.strokeStyle = rng() > 0.5 ? '#c6c6c6' : '#323232';
        bCtx.lineWidth = w;
        bCtx.beginPath();
        bCtx.moveTo(x, 0);
        bCtx.lineTo(x + randRange(rng, -4, 4), size);
        bCtx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 4);
  map.colorSpace = THREE.SRGBColorSpace;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 4);

  const mat = new THREE.MeshStandardMaterial({
    map,
    bumpMap,
    bumpScale: species === 'birch' ? 0.03 : 0.08,
    roughness: species === 'birch' ? 0.78 : 0.92,
    metalness: 0.02
  });
  applyTopSnowShader(mat, snowUniform, {
    maxCover: 0.86,
    minSlopeY: 0.34,
    maxSlopeY: 0.82,
    cacheTag: `bark_snow_${species}`
  });
  return mat;
}
