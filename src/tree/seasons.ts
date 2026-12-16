import { SPECIES_CONFIGS } from './species';
import type { Season, TreeSpeciesId } from './types';

export const SEASONS: readonly Season[] = ['spring', 'summer', 'autumn', 'winter'];

type Rgb = readonly [number, number, number];
const NO_GLOW: Rgb = [0, 0, 0];

/** Wie sich eine Baumart übers Jahr verändert. Der Sommer steht als Grundzustand in `SPECIES_CONFIGS`. */
interface SpeciesSeasons {
  /** Genauso viele Farben wie im Sommer: jedes Büschel behält seinen Platz in der Palette */
  springLeaves: number[];
  /** Wirken auf dem Baum deutlich grüner, weil Blatttextur und Himmelslicht sie abkühlen */
  autumnLeaves: number[];
  /** Anteil der Büschel, der im Herbst noch am Baum hängt */
  autumnShare: number;
  /** Warmes Durchscheinen des Herbstlaubs; ohne wirkt es im Schatten und nachts grünlich */
  autumnGlow: Rgb;
  /** Nur immergrüne Bäume haben im Winter Laub */
  winterLeaves: number[] | null;
  blossom: {
    shape: 'flower' | 'catkin' | 'bud';
    colors: number[];
    /** Anteil der Büschel, die blühen */
    share: number;
  };
  /** Was im Frühling vom Baum rieselt; null = nichts */
  petals: number[] | null;
  /** Feine kahle Zweige im Winter */
  twigColor: number;
}

const SPECIES_SEASONS: Record<TreeSpeciesId, SpeciesSeasons> = {
  oak: {
    springLeaves: [0x5e9c3f, 0x77b34a, 0x8fc656, 0x4f8a3a, 0xa6d466],
    autumnLeaves: [0xd84e1a, 0xf07018, 0xff9420, 0xbc3818, 0xffa82c],
    autumnShare: 0.86,
    autumnGlow: [0.045, 0.012, 0],
    winterLeaves: null,
    blossom: { shape: 'flower', colors: [0xff9cc2, 0xffb9d4, 0xffdbe8, 0xff86b3], share: 0.75 },
    petals: [0xff9cc2, 0xffb9d4, 0xffdbe8],
    twigColor: 0x5a4433
  },
  willow: {
    springLeaves: [0x86b84a, 0x9dcb58, 0xb5da68, 0x73a642, 0xc9e57c],
    autumnLeaves: [0xf59418, 0xffa620, 0xffb42a, 0xe08018, 0xffc03a],
    autumnShare: 0.84,
    autumnGlow: [0.05, 0.023, 0],
    winterLeaves: null,
    blossom: { shape: 'catkin', colors: [0xffe36b, 0xfff0a0, 0xf7d34a], share: 0.6 },
    petals: [0xffe98a, 0xfff3b8],
    twigColor: 0xa07c3c
  },
  pine: {
    springLeaves: [0x245a42, 0x2f7350, 0x1d4a37, 0x3c8a5a, 0x5aa566],
    autumnLeaves: [0x24503a, 0x2f6343, 0x1d4231, 0x3a7049, 0x4b7d4c],
    autumnShare: 1,
    autumnGlow: NO_GLOW,
    winterLeaves: [0x1a4337, 0x215541, 0x15362d, 0x296249, 0x326f4f],
    blossom: { shape: 'bud', colors: [0xb9e46c, 0xcdf086, 0xa4d65a], share: 0.7 },
    petals: null,
    twigColor: 0x5d382b
  },
  birch: {
    springLeaves: [0x8cc653, 0xa3d760, 0xbde574, 0x78b548, 0xd2ee8c],
    autumnLeaves: [0xff8a10, 0xff9a14, 0xffaa1c, 0xf57c10, 0xffb62a],
    autumnShare: 0.9,
    autumnGlow: [0.06, 0.024, 0],
    winterLeaves: null,
    blossom: { shape: 'flower', colors: [0xffffff, 0xfffbe8, 0xfff3d6], share: 0.55 },
    petals: [0xffffff, 0xfffbe8],
    twigColor: 0x5b3f35
  }
};

export interface LeafLook {
  colors: number[];
  /** Anteil der Büschel, der am Baum hängt (0 = kahl) */
  share: number;
  glow: Rgb;
}

export function getLeafLook(species: TreeSpeciesId, season: Season): LeafLook {
  const s = SPECIES_SEASONS[species];
  switch (season) {
    case 'spring':
      return { colors: s.springLeaves, share: 1, glow: NO_GLOW };
    case 'summer':
      return { colors: SPECIES_CONFIGS[species].foliageColors, share: 1, glow: NO_GLOW };
    case 'autumn':
      return { colors: s.autumnLeaves, share: s.autumnShare, glow: s.autumnGlow };
    case 'winter':
      // Wer kahl wird, verfärbt sich dabei noch: Das letzte Laub fällt herbstlich bunt
      return s.winterLeaves
        ? { colors: s.winterLeaves, share: 1, glow: NO_GLOW }
        : { colors: s.autumnLeaves, share: 0, glow: NO_GLOW };
  }
}

export const getBlossomLook = (species: TreeSpeciesId): SpeciesSeasons['blossom'] =>
  SPECIES_SEASONS[species].blossom;

export const getTwigColor = (species: TreeSpeciesId): number => SPECIES_SEASONS[species].twigColor;

/** Was der Baum verliert: fallende Blätter bzw. Blütenblätter und das, was davon am Boden liegt */
export interface ShedLook {
  kind: 'leaf' | 'petal';
  colors: number[];
  falling: number;
  onGround: number;
}

/** Herbstlaub vom umliegenden Wald; unter Nadelbäumen liegt sonst nichts */
const FOREST_LITTER = [0x9c6b35, 0xb5823c, 0x7d4f2a, 0xc49a4a];

export function getShedLook(species: TreeSpeciesId, season: Season): ShedLook | null {
  const s = SPECIES_SEASONS[species];
  if (season === 'spring' && s.petals) {
    return { kind: 'petal', colors: s.petals, falling: 22, onGround: 130 };
  }
  if (season === 'autumn') {
    return s.winterLeaves
      ? { kind: 'leaf', colors: FOREST_LITTER, falling: 0, onGround: 150 }
      : { kind: 'leaf', colors: s.autumnLeaves, falling: 40, onGround: 420 };
  }
  return null;
}
