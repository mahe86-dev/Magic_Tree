import type { Point2D, TreeSketchData, TreeSpeciesId } from './types';

export interface SpeciesConfig {
  id: TreeSpeciesId;
  name: string;
  shortDesc: string;
  icon: string;
  growthStyle: 'colonization' | 'willow' | 'conifer';
  trunkRadiusBase: number;
  trunkTaper: number;
  depthFactor: number;
  stepLength: number;
  attractionDist: number;
  killDist: number;
  upwardBias: number;
  gnarliness: number;
  rootCount: number;
  barkBaseColor: string;
  barkDarkColor: string;
  barkAccentColor: string;
  foliageColors: number[];
  foliageScale: [number, number];
  foliageDensity: number;
  windFlexibility: number;
}

export const SPECIES_CONFIGS: Record<TreeSpeciesId, SpeciesConfig> = {
  oak: {
    id: 'oak',
    name: 'Alte Märchen-Eiche',
    shortDesc: 'Knorriger Stamm, ausladende Äste & dichtes Smaragdlaub',
    icon: '🌳',
    growthStyle: 'colonization',
    trunkRadiusBase: 0.62,
    trunkTaper: 0.56,
    depthFactor: 0.85,
    stepLength: 0.42,
    attractionDist: 2.8,
    killDist: 0.62,
    upwardBias: 0.22,
    gnarliness: 0.28,
    rootCount: 6,
    barkBaseColor: '#4c382a',
    barkDarkColor: '#291c15',
    barkAccentColor: '#3a4a30',
    foliageColors: [0x26593a, 0x357344, 0x458b4c, 0x204731, 0x5d994e],
    foliageScale: [0.34, 0.62],
    foliageDensity: 0.72,
    windFlexibility: 0.75
  },
  willow: {
    id: 'willow',
    name: 'Trauerweide',
    shortDesc: 'Bogige Äste & lange, im Wind schwingende Zweigvorhänge',
    icon: '🌿',
    growthStyle: 'willow',
    trunkRadiusBase: 0.52,
    trunkTaper: 0.58,
    depthFactor: 0.82,
    stepLength: 0.44,
    attractionDist: 3.0,
    killDist: 0.66,
    upwardBias: 0.14,
    gnarliness: 0.24,
    rootCount: 5,
    barkBaseColor: '#564b3f',
    barkDarkColor: '#302820',
    barkAccentColor: '#4a5738',
    foliageColors: [0x4c8240, 0x629c49, 0x7cb054, 0x3c6b36, 0x8fbe5c],
    foliageScale: [0.28, 0.5],
    foliageDensity: 0.65,
    windFlexibility: 1.35
  },
  pine: {
    id: 'pine',
    name: 'Kiefer / Tanne',
    shortDesc: 'Hoher Stamm & geschichtete Nadel-Etagen',
    icon: '🌲',
    growthStyle: 'conifer',
    trunkRadiusBase: 0.42,
    trunkTaper: 0.35,
    depthFactor: 0.92,
    stepLength: 0.38,
    attractionDist: 2.2,
    killDist: 0.55,
    upwardBias: 0.5,
    gnarliness: 0.08,
    rootCount: 4,
    barkBaseColor: '#5d382b',
    barkDarkColor: '#331c15',
    barkAccentColor: '#7a4b38',
    foliageColors: [0x1c4a39, 0x245e45, 0x163b2f, 0x2d6d4d, 0x367a53],
    foliageScale: [0.34, 0.62],
    foliageDensity: 0.72,
    windFlexibility: 0.55
  },
  birch: {
    id: 'birch',
    name: 'Birke',
    shortDesc: 'Weiß-schwarze Rinde, zierliche Äste & luftiges Laub',
    icon: '🍃',
    growthStyle: 'colonization',
    trunkRadiusBase: 0.34,
    trunkTaper: 0.48,
    depthFactor: 0.78,
    stepLength: 0.4,
    attractionDist: 2.6,
    killDist: 0.58,
    upwardBias: 0.46,
    gnarliness: 0.14,
    rootCount: 4,
    barkBaseColor: '#e4e0d8',
    barkDarkColor: '#252424',
    barkAccentColor: '#bfb8aa',
    foliageColors: [0x6fa848, 0x87bd53, 0xa8cf5b, 0x568d3e, 0xc4d966],
    foliageScale: [0.24, 0.44],
    foliageDensity: 0.62,
    windFlexibility: 1.05
  }
};

export const SPECIES_LIST: SpeciesConfig[] = [
  SPECIES_CONFIGS.oak,
  SPECIES_CONFIGS.willow,
  SPECIES_CONFIGS.pine,
  SPECIES_CONFIGS.birch
];

function makeEllipseLoop(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  wobble: number,
  steps = 28
): Point2D[] {
  const pts: Point2D[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const mod = 1 + Math.sin(a * 3 + 0.5) * wobble + Math.cos(a * 5 - 0.3) * wobble * 0.5;
    pts.push({
      x: cx + Math.cos(a) * rx * mod,
      y: cy + Math.sin(a) * ry * mod
    });
  }
  return pts;
}

/**
 * Erstellt für jede Baumart eine harmonische Märchen-Beispielskizze in 2D-Baumkoordinaten
 * (y=0 Boden, y≈9 Krone).
 */
export function createPresetSketch(species: TreeSpeciesId): TreeSketchData {
  switch (species) {
    case 'oak':
      return {
        trunkStrokes: [
          [
            { x: -0.15, y: 0.0 },
            { x: -0.05, y: 1.4 },
            { x: 0.15, y: 2.8 },
            { x: 0.05, y: 4.3 }
          ],
          [
            { x: 0.12, y: 2.85 },
            { x: -1.1, y: 3.65 },
            { x: -2.35, y: 4.35 }
          ],
          [
            { x: 0.14, y: 3.15 },
            { x: 1.35, y: 3.85 },
            { x: 2.55, y: 4.55 }
          ]
        ],
        canopyStrokes: [makeEllipseLoop(0.05, 5.7, 3.6, 2.45, 0.1, 32)]
      };
    case 'willow':
      return {
        trunkStrokes: [
          [
            { x: -0.25, y: 0.0 },
            { x: -0.1, y: 1.7 },
            { x: 0.25, y: 3.4 },
            { x: 0.15, y: 4.9 }
          ]
        ],
        canopyStrokes: [
          // Breite gewölbte Trauerweiden-Kuppel
          (() => {
            const pts: Point2D[] = [];
            const steps = 32;
            for (let i = 0; i <= steps; i++) {
              const a = (i / steps) * Math.PI * 2;
              const rx = 3.5;
              const ry = a > Math.PI ? 2.1 : 2.35;
              pts.push({
                x: 0.1 + Math.cos(a) * rx * (1 + Math.sin(a * 3) * 0.06),
                y: 5.45 + Math.sin(a) * ry
              });
            }
            return pts;
          })()
        ]
      };
    case 'pine':
      return {
        trunkStrokes: [
          [
            { x: 0.0, y: 0.0 },
            { x: 0.02, y: 2.8 },
            { x: -0.03, y: 5.8 },
            { x: 0.0, y: 8.6 }
          ]
        ],
        canopyStrokes: [
          // Klassische geschichtete Tannen-/Kiefer-Silhouette
          [
            { x: 0.0, y: 8.9 },
            { x: 0.75, y: 7.4 },
            { x: 1.45, y: 5.8 },
            { x: 2.25, y: 4.1 },
            { x: 2.85, y: 2.3 },
            { x: 1.6, y: 1.9 },
            { x: 0.0, y: 1.8 },
            { x: -1.6, y: 1.9 },
            { x: -2.85, y: 2.3 },
            { x: -2.2, y: 4.1 },
            { x: -1.45, y: 5.8 },
            { x: -0.75, y: 7.4 },
            { x: 0.0, y: 8.9 }
          ]
        ]
      };
    case 'birch':
      return {
        trunkStrokes: [
          [
            { x: -0.1, y: 0.0 },
            { x: 0.12, y: 2.0 },
            { x: -0.06, y: 4.0 },
            { x: 0.08, y: 5.6 }
          ]
        ],
        canopyStrokes: [makeEllipseLoop(0.08, 6.25, 2.35, 2.55, 0.08, 28)]
      };
  }
}
