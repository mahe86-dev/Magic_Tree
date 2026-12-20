import { getGridPoint, GRID_SIZE } from './TerrainMap';

const SIZE = GRID_SIZE;
const COUNT = SIZE * SIZE;
export const NEIGHBORS = [-SIZE - 1, -SIZE, -SIZE + 1, -1, 1, SIZE - 1, SIZE, SIZE + 1];

/** So viele Punkte muss stehendes Wasser rundum von sich selbst umgeben sein, um als See zu gelten */
const MIN_LAKE_CORE = 3;
/** Der Ufersaum eines Sees ist höchstens so breit (Rasterpunkte) */
const LAKE_RIM = 3;
/** Länge eines Flussabschnitts in Rasterpunkten */
const SECTION_LENGTH = 3;
/** Kürzere Seitenarme sind meist nur Ausbuchtungen: Sie entscheiden nicht mit, wohin der Fluss fließt */
const MAX_SPUR_SECTIONS = 3;
const MIN_SPUR_CELLS = 8;
/** Am Rand eines Flusses, wo niemand gemalt hat, strömt das Wasser langsamer */
const EDGE_SPEED = 0.6;

interface Point {
  x: number;
  z: number;
}

/** Ein See oder ein kurzes Stück Fluss. Zusammen bilden sie das Netz, in dem das Wasser fließt. */
interface Section extends Point {
  isLake: boolean;
  cells: number[];
  /** Summe der gemalten Richtungen: zeigt, wohin der Fluss hier nach dem Willen des Malers fließt */
  painted: Point;
  /** Benachbarte Abschnitte und die Stelle, an der es zu ihnen weitergeht */
  links: Map<number, Point>;
}

/** Für jeden Abschnitt, in welche Nachbarn sein Wasser weiterfließt */
type Course = Array<Set<number>>;

const dot = (a: Point, b: Point): number => a.x * b.x + a.z * b.z;
const toUnit = ({ x, z }: Point): Point => {
  const length = Math.hypot(x, z);
  return length < 1e-6 ? { x: 0, z: 0 } : { x: x / length, z: z / length };
};

/**
 * Legt fest, wohin das Wasser strömt. Gemalte Richtungen passen nicht immer zusammen, etwa wenn ein
 * Fluss aus mehreren Strichen besteht. Deshalb gilt für jedes zusammenhängende Gewässer:
 * - Gibt es einen See, fließt alles dorthin.
 * - Bei mehreren Seen fließt alles durch sie hindurch zu einem davon am Ende der Kette.
 * - Ohne See fließt jeder Arm durchgehend in eine Richtung, möglichst so wie gemalt.
 *
 * `getPainted` liefert die gemalte Richtung eines Punkts oder null, wo das Wasser still steht.
 * Das Ergebnis enthält je Rasterpunkt die Richtung als (x, z), in Seen (0, 0).
 */
export function directRivers(
  wet: Uint8Array,
  wetIndices: readonly number[],
  getPainted: (index: number) => Point | null
): Float32Array {
  const flows = new Float32Array(COUNT * 2);
  const lakes = findLakes(wet, wetIndices, getPainted);
  const seen = new Uint8Array(COUNT);
  for (const start of wetIndices) {
    if (seen[start]) continue;
    const cells = collect(start, (i) => wet[i] === 1, seen);
    if (!cells.some(getPainted)) continue;
    const sections = createSections(cells, lakes, wet, getPainted);
    const spurs = removeSpurs(sections);
    applyCourse(sections, chooseCourse(sections), spurs, getPainted, flows);
  }
  return flows;
}

/** Sammelt alle verbundenen Punkte, die zu `isInside` gehören */
function collect(start: number, isInside: (index: number) => boolean, seen: Uint8Array): number[] {
  const cells = [start];
  seen[start] = 1;
  // Die Liste wächst, während sie durchlaufen wird
  for (const i of cells) {
    for (const step of NEIGHBORS) {
      const next = i + step;
      if (seen[next] || !isInside(next)) continue;
      seen[next] = 1;
      cells.push(next);
    }
  }
  return cells;
}

/** Nummeriert die Seen; 0 = kein See */
function findLakes(
  wet: Uint8Array,
  wetIndices: readonly number[],
  getPainted: (index: number) => Point | null
): Uint16Array {
  const lakes = new Uint16Array(COUNT);
  const still = new Uint8Array(COUNT);
  for (const i of wetIndices) if (!getPainted(i)) still[i] = 1;
  const isCore = (i: number): boolean => still[i] === 1 && NEIGHBORS.every((step) => still[i + step] === 1);

  const isInLake = new Uint8Array(COUNT);
  const seen = new Uint8Array(COUNT);
  let rim: number[] = [];
  for (const i of wetIndices) {
    if (seen[i] || !isCore(i)) continue;
    const core = collect(i, isCore, seen);
    if (core.length < MIN_LAKE_CORE) continue;
    for (const cell of core) isInLake[cell] = 1;
    rim.push(...core);
  }
  for (let k = 0; k < LAKE_RIM; k++) {
    const next: number[] = [];
    for (const i of rim) {
      for (const step of NEIGHBORS) {
        if (!still[i + step] || isInLake[i + step]) continue;
        isInLake[i + step] = 1;
        next.push(i + step);
      }
    }
    rim = next;
  }

  seen.fill(0);
  let id = 0;
  for (const i of wetIndices) {
    if (!isInLake[i] || seen[i] || !wet[i]) continue;
    id++;
    for (const cell of collect(i, (c) => isInLake[c] === 1, seen)) lakes[cell] = id;
  }
  return lakes;
}

/** Teilt ein Gewässer der Länge nach in Abschnitte. Wo es sich verzweigt, verzweigen sich auch sie. */
function createSections(
  cells: readonly number[],
  lakes: Uint16Array,
  wet: Uint8Array,
  getPainted: (index: number) => Point | null
): Section[] {
  // Von einem Ende aus gemessen, entstehen die Abschnitte quer zum Fluss
  const start = cells.find((i) => lakes[i] > 0) ?? measureFrom(cells[0], cells, lakes, wet).last;
  const { distances } = measureFrom(start, cells, lakes, wet);
  const getKey = (i: number): number =>
    lakes[i] > 0 ? -lakes[i] : Math.floor(distances[i] / SECTION_LENGTH);

  const sections: Section[] = [];
  const owner = new Int16Array(COUNT).fill(-1);
  const seen = new Uint8Array(COUNT);
  for (const first of cells) {
    if (seen[first]) continue;
    const key = getKey(first);
    const section: Section = {
      x: 0,
      z: 0,
      isLake: lakes[first] > 0,
      cells: collect(first, (i) => wet[i] === 1 && getKey(i) === key, seen),
      painted: { x: 0, z: 0 },
      links: new Map()
    };
    for (const i of section.cells) {
      const { x, z } = getGridPoint(i);
      section.x += x / section.cells.length;
      section.z += z / section.cells.length;
      const painted = getPainted(i);
      section.painted.x += painted?.x ?? 0;
      section.painted.z += painted?.z ?? 0;
      owner[i] = sections.length;
    }
    sections.push(section);
  }

  // Zu einem See geht es am Ufer weiter, nicht in seiner weit entfernten Mitte
  const contacts = new Map<string, Point & { count: number }>();
  for (const i of cells) {
    for (const step of NEIGHBORS) {
      const [from, to] = [owner[i], owner[i + step]];
      if (to < 0 || from === to) continue;
      sections[from].links.set(to, sections[to]);
      if (!sections[to].isLake) continue;
      const key = `${from},${to}`;
      const contact = contacts.get(key) ?? { x: 0, z: 0, count: 0 };
      const { x, z } = getGridPoint(i + step);
      contacts.set(key, { x: contact.x + x, z: contact.z + z, count: contact.count + 1 });
    }
  }
  for (const [key, { x, z, count }] of contacts) {
    const [from, to] = key.split(',').map(Number);
    sections[from].links.set(to, { x: x / count, z: z / count });
  }
  return sections;
}

/** Abstand aller Punkte vom Start, durchs Wasser gemessen. Ein See zählt als eine einzige Stelle. */
function measureFrom(
  start: number,
  cells: readonly number[],
  lakes: Uint16Array,
  wet: Uint8Array
): { distances: Int32Array; last: number } {
  const distances = new Int32Array(COUNT).fill(-1);
  const queue: number[] = [];
  const reach = (i: number, distance: number): void => {
    if (distances[i] >= 0) return;
    const reached = lakes[i] > 0 ? cells.filter((c) => lakes[c] === lakes[i]) : [i];
    for (const c of reached) {
      distances[c] = distance;
      queue.push(c);
    }
  };
  reach(start, 0);
  for (const i of queue) {
    for (const step of NEIGHBORS) if (wet[i + step]) reach(i + step, distances[i] + 1);
  }
  return { distances, last: queue[queue.length - 1] };
}

/** Nimmt kurze Ausbuchtungen aus dem Netz und merkt sich, an welchem Abschnitt sie hängen */
function removeSpurs(sections: readonly Section[]): Map<number, number> {
  const spurs = new Map<number, number>();
  const findSpur = (): number[] | null => {
    let best: number[] | null = null;
    sections.forEach((section, tip) => {
      if (section.links.size !== 1 || section.isLake) return;
      const chain = [tip];
      let [next] = section.links.keys();
      while (sections[next].links.size === 2 && !sections[next].isLake && chain.length < MAX_SPUR_SECTIONS) {
        const before = chain[chain.length - 1];
        chain.push(next);
        next = [...sections[next].links.keys()].find((n) => n !== before)!;
      }
      if (sections[next].links.size < 3 || sections[next].isLake) return;
      if (!best || chain.length < best.length) best = [...chain, next];
    });
    return best;
  };
  for (let chain = findSpur(); chain; chain = findSpur()) {
    for (let k = 0; k + 1 < chain.length; k++) {
      spurs.set(chain[k], chain[k + 1]);
      sections[chain[k]].links.delete(chain[k + 1]);
      sections[chain[k + 1]].links.delete(chain[k]);
    }
  }
  return spurs;
}

function chooseCourse(sections: readonly Section[]): Course {
  const all = sections.map((_, i) => i).filter((i) => sections[i].links.size > 0);
  const lakes = all.filter((i) => sections[i].isLake);
  const tips = all.filter((i) => !sections[i].isLake && sections[i].links.size === 1);

  let options: number[][];
  if (lakes.length === 1) {
    options = [lakes];
  } else if (lakes.length > 1) {
    // Ein See mitten in der Kette kann nicht das Ziel sein, sonst käme das Wasser von beiden Seiten
    const last = lakes.filter((lake) => !isBetween(sections, lake));
    options = [last, tips, lakes].find((list) => list.length > 0)!.map((mouth) => [mouth]);
  } else if (tips.length < 2) {
    options = [tips.length > 0 ? tips : all.slice(0, 1)];
  } else {
    const isMouth = (tip: number): boolean => {
      const [inland] = sections[tip].links.values();
      return dot(sections[tip].painted, { x: sections[tip].x - inland.x, z: sections[tip].z - inland.z }) > 0;
    };
    const mouths = tips.filter(isMouth);
    // Irgendwo muss das Wasser herkommen und irgendwo hinfließen
    if (mouths.length === 0) options = tips.map((tip) => [tip]);
    else if (mouths.length === tips.length) options = tips.map((source) => tips.filter((t) => t !== source));
    else options = [mouths];
  }
  const courses = options.map((mouths) => findCourse(sections, mouths));
  const scores = courses.map((course) => getAgreement(sections, course));
  return courses[scores.indexOf(Math.max(...scores))];
}

/** Zerfällt das Netz ohne diesen Abschnitt in mehrere Teile? */
function isBetween(sections: readonly Section[], index: number): boolean {
  const [first, ...others] = sections[index].links.keys();
  if (others.length === 0) return false;
  const reached = new Set([first]);
  for (const i of reached) {
    for (const next of sections[i].links.keys()) if (next !== index) reached.add(next);
  }
  return others.some((other) => !reached.has(other));
}

/** Lässt alles Wasser zu den Mündungen fließen, ohne dass ein Flussarm mittendrin die Richtung wechselt */
function findCourse(sections: readonly Section[], mouths: readonly number[]): Course {
  const course: Course = sections.map(() => new Set());
  // Je höher, desto weiter flussaufwärts
  const heights = new Map<number, number>(mouths.map((mouth) => [mouth, 0]));
  const isOpen = (a: number, b: number): boolean => !course[a].has(b) && !course[b].has(a);

  // 1. Von jeder Quelle und jedem anderen See auf kürzestem Weg zur Mündung
  const distances = new Map<number, number>(heights);
  const towardMouth = new Map<number, number>();
  for (const [i, distance] of distances) {
    for (const next of sections[i].links.keys()) {
      if (distances.has(next)) continue;
      distances.set(next, distance + 1);
      towardMouth.set(next, i);
    }
  }
  const sources = [...distances.keys()]
    .filter((i) => sections[i].isLake || sections[i].links.size === 1)
    .sort((a, b) => distances.get(b)! - distances.get(a)!);
  for (const source of sources) {
    for (let i = source; !heights.has(i); i = towardMouth.get(i)!) {
      heights.set(i, distances.get(i)!);
      course[i].add(towardMouth.get(i)!);
    }
  }

  // 2. Übrig sind Arme zwischen bereits festgelegten Stellen und Ringe. `heights` wächst dabei weiter.
  for (const from of heights.keys()) {
    for (const first of sections[from].links.keys()) {
      if (!isOpen(from, first)) continue;
      const arm = findArm(sections, heights, from, first);
      if (!arm) {
        // Dahinter liegt nur noch ein Ring: Sein Wasser fließt hierher ab
        course[first].add(from);
        heights.set(first, heights.get(from)! + 1);
        continue;
      }
      const end = arm[arm.length - 1];
      const drop = heights.get(from)! - heights.get(end)!;
      const isDownhill = drop === 0 ? getArmAgreement(sections, arm) >= 0 : drop > 0;
      if (!isDownhill) arm.reverse();
      const [top, bottom] = [heights.get(arm[0])!, heights.get(arm[arm.length - 1])!];
      for (let k = 0; k + 1 < arm.length; k++) {
        course[arm[k]].add(arm[k + 1]);
        if (k === 0) continue;
        const share = k / (arm.length - 1);
        heights.set(arm[k], top === bottom ? top + (1 - share) * 0.5 : top + (bottom - top) * share);
      }
    }
  }
  return course;
}

/** Kürzester Weg von `from` über `first` zu einer anderen festgelegten Stelle, ersatzweise im Ring zurück */
function findArm(
  sections: readonly Section[],
  heights: ReadonlyMap<number, number>,
  from: number,
  first: number
): number[] | null {
  if (heights.has(first)) return [from, first];
  const before = new Map<number, number>([[first, from]]);
  const trace = (end: number, last: number): number[] => {
    const path = [end, last];
    while (path[path.length - 1] !== from) path.push(before.get(path[path.length - 1])!);
    return path.reverse();
  };
  let ring: number[] | null = null;
  for (const i of before.keys()) {
    for (const next of sections[i].links.keys()) {
      if (next === from) {
        if (i !== first) ring ??= trace(from, i);
      } else if (heights.has(next)) {
        return trace(next, i);
      } else if (!before.has(next)) {
        before.set(next, i);
      }
    }
  }
  return ring;
}

/** Positiv, wenn der Arm in dieser Reihenfolge so fließt, wie er gemalt wurde */
function getArmAgreement(sections: readonly Section[], arm: readonly number[]): number {
  let sum = 0;
  for (let k = 1; k + 1 < arm.length; k++) {
    const { links, painted } = sections[arm[k]];
    const [from, to] = [links.get(arm[k - 1])!, links.get(arm[k + 1])!];
    sum += dot(painted, toUnit({ x: to.x - from.x, z: to.z - from.z }));
  }
  return sum;
}

function getAgreement(sections: readonly Section[], course: Course): number {
  return sections.reduce(
    (sum, section, i) => sum + dot(section.painted, getCurrentAt(section, i, course, section)),
    0
  );
}

/** Strömung an einer Stelle: weg von den Abschnitten flussaufwärts, hin zu denen flussabwärts */
function getCurrentAt(section: Section, index: number, course: Course, at: Point): Point {
  const sum = { x: 0, z: 0 };
  for (const [next, target] of section.links) {
    const [dx, dz] = [target.x - at.x, target.z - at.z];
    const weight = (course[index].has(next) ? 1 : -1) / (dx * dx + dz * dz + 0.3);
    sum.x += dx * weight;
    sum.z += dz * weight;
  }
  return toUnit(sum);
}

function applyCourse(
  sections: readonly Section[],
  course: Course,
  spurs: ReadonlyMap<number, number>,
  getPainted: (index: number) => Point | null,
  flows: Float32Array
): void {
  sections.forEach((section, index) => {
    if (section.isLake) return;
    const parent = spurs.get(index);
    const getCurrent = (at: Point): Point => {
      if (parent === undefined) return getCurrentAt(section, index, course, at);
      const target = sections[parent];
      // Winzige Buchten strömen einfach mit, aus längeren fließt das Wasser dem Fluss zu
      return section.cells.length < MIN_SPUR_CELLS
        ? getCurrentAt(target, parent, course, target)
        : toUnit({ x: target.x - section.x, z: target.z - section.z });
    };
    for (const i of section.cells) {
      const current = getCurrent(getGridPoint(i));
      const painted = getPainted(i);
      let flow = { x: current.x * EDGE_SPEED, z: current.z * EDGE_SPEED };
      if (painted) {
        // Das Gemalte folgt jeder Biegung genauer, nur sein Vorzeichen muss stimmen
        const along = sections.length === 1 ? 1 : dot(painted, current);
        const sign = Math.sign(along);
        flow = Math.abs(along) > 0.35 ? { x: painted.x * sign, z: painted.z * sign } : current;
      }
      flows[i * 2] = flow.x;
      flows[i * 2 + 1] = flow.z;
    }
  });
}
