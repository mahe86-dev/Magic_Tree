import type { FloatingObstacle, Lodge, SceneWater } from '../environment/GroundClearing';
import { randRange } from '../utils/rng';
import { getStandRadius } from './groundFollow';
import { readScale } from './objectPose';

export interface SwimStyle {
  /** Umkreis um das Zuhause, in dem das Tier bleibt (Meter) */
  range: number;
  /** Mindestabstand zum Ufer und zu Steinen */
  margin: number;
  /** Meter je Sekunde */
  speed: number;
  /** Radiant je Sekunde */
  turnRate: number;
  /** So lange ruht es zwischen zwei Strecken (Sekunden) */
  rest: readonly [number, number];
  /** So nah kommt es anderen seiner Art */
  elbowRoom: number;
  /** Schwimmt unter Wasser und damit auch unter Seerosen hindurch */
  isDiving: boolean;
}

interface Point {
  x: number;
  z: number;
}

/** So schnell nimmt die Strömung ein ruhendes Tier mit (Meter je Sekunde bei voller Stärke) */
const DRIFT_SPEED = 0.16;
/** Wer sein Ziel in dieser Zeit nicht erreicht, sucht sich ein neues */
const MAX_LEG_SECONDS = 14;
const TRIES = 14;
const PATH_STEP = 0.2;

/** Alle Schwimmer je Gewässer, damit sie einander ausweichen können */
const crowds = new WeakMap<SceneWater, Set<Swimmer>>();

/** Halbmesser dessen, was auf dem Wasser treibt, je Seerosen-Stelle bzw. Froschblatt */
const FLOATING_RADIUS: Record<string, number> = { 'water-lily': 0.5, frog: 0.3 };

/** Seerosen und Frösche, um die Enten einen Bogen machen */
export function getFloatingObstacles(
  objects: ReadonlyArray<{ pluginId: string; data: Record<string, unknown> }>
): FloatingObstacle[] {
  return objects.flatMap(({ pluginId, data }) => {
    const radius = FLOATING_RADIUS[pluginId];
    if (radius === undefined) return [];
    const spots = (Array.isArray(data.spots) ? data.spots : [data]) as Point[];
    return spots.map(({ x, z }) => ({ x, z, radius: radius * (readScale(data) ?? 1) }));
  });
}

/** Biberburgen: Um sie schwimmen alle herum, auch die Fische; nur Biber dürfen hinein */
export function getLodges(
  objects: ReadonlyArray<{ pluginId: string; data: Record<string, unknown> }>
): Lodge[] {
  return objects
    .filter(({ pluginId }) => pluginId === 'beaver-lodge')
    .map(({ pluginId, data }) => ({
      x: Number(data.x),
      z: Number(data.z),
      radius: getStandRadius(pluginId, data),
      heading: Number(data.facingY)
    }));
}

const turnTo = (from: number, to: number): number => {
  const diff = (to - from) % (Math.PI * 2);
  if (diff > Math.PI) return diff - Math.PI * 2;
  return diff < -Math.PI ? diff + Math.PI * 2 : diff;
};

/**
 * Lässt ein Tier in Ruhe umherschwimmen: Es sucht sich ein Ziel, zu dem das Wasser frei ist, schwimmt in
 * einem Bogen hin und ruht sich dort aus. Im Fluss treibt es dabei ein Stück und paddelt wieder zurück.
 */
export class Swimmer {
  public x: number;
  public z: number;
  public speed = 0;
  private readonly crowd: Set<Swimmer> | null;
  private target: Point | null = null;
  /** Restzeit der Ruhe bzw. vergangene Zeit auf dem Weg zum Ziel */
  private timer: number;

  constructor(
    private readonly home: Point,
    /** Blickrichtung: 0 = +z, wie `rotation.y` */
    public heading: number,
    private readonly style: SwimStyle,
    private readonly rng: () => number,
    private readonly water?: SceneWater
  ) {
    this.x = home.x;
    this.z = home.z;
    this.timer = randRange(rng, 0.4, style.rest[1]);
    this.crowd = water ? (crowds.get(water) ?? new Set()) : null;
    if (water && this.crowd) {
      crowds.set(water, this.crowd);
      this.crowd.add(this);
    }
  }

  public get isResting(): boolean {
    return this.target === null;
  }

  /** `isFrozen`: auf dem Eis rührt es sich nicht von der Stelle */
  public update(dt: number, isFrozen = false): void {
    const { water, style } = this;
    const step = Math.min(dt, 0.1);
    if (!water?.isWater(this.x, this.z) || isFrozen) {
      this.target = null;
      this.speed = 0;
      return;
    }
    const room = this.getRoom(water, this.x, this.z);

    const flow = water.getFlow(this.x, this.z);
    let wanted = 0;
    if (this.target) {
      this.timer += step;
      const [dx, dz] = [this.target.x - this.x, this.target.z - this.z];
      if (Math.hypot(dx, dz) < 0.25 || this.timer > MAX_LEG_SECONDS) {
        this.rest();
      } else {
        const turn = turnTo(this.heading, Math.atan2(dx, dz));
        this.heading += Math.sign(turn) * Math.min(Math.abs(turn), style.turnRate * step);
        wanted = style.speed * (0.25 + 0.75 * Math.max(0, Math.cos(turn)));
      }
    } else {
      this.timer -= step;
      if (this.timer <= 0) this.chooseTarget(water);
      else if (Math.hypot(flow.x, flow.z) > 0.25) {
        // Wer in der Strömung ruht, dreht sich langsam gegen sie
        this.heading += turnTo(this.heading, Math.atan2(-flow.x, -flow.z)) * (1 - Math.exp(-0.5 * step));
      }
    }
    this.speed += (wanted - this.speed) * (1 - Math.exp(-2.2 * step));

    const isNearHome = Math.hypot(this.x - this.home.x, this.z - this.home.z) < style.range;
    const drift = this.target === null && isNearHome ? DRIFT_SPEED : 0;
    const push = this.getPush();
    const nextX = this.x + (Math.sin(this.heading) * this.speed + flow.x * drift + push.x) * step;
    const nextZ = this.z + (Math.cos(this.heading) * this.speed + flow.z * drift + push.z) * step;
    const nextRoom = this.getRoom(water, nextX, nextZ);
    if (nextRoom >= style.margin || nextRoom >= room) {
      this.x = nextX;
      this.z = nextZ;
    } else if (this.target) {
      // Im Bogen ans Ufer geraten: anhalten und einen anderen Weg suchen
      this.target = null;
      this.timer = 0.3;
      this.speed *= 0.4;
    }
  }

  /** Bricht gleich zu einem neuen Ziel auf, statt sich noch auszuruhen */
  public setOff(): void {
    if (this.water) this.chooseTarget(this.water);
  }

  /** Schwimmt zu einer bestimmten Stelle; false = der Weg dorthin ist nicht frei */
  public headFor(target: Point): boolean {
    if (!this.water || !this.isPathFree(this.water, target)) return false;
    this.target = { ...target };
    this.timer = 0;
    return true;
  }

  /** Nimmt das Tier aus dem Wasser, damit ihm niemand mehr ausweicht */
  public leave(): void {
    this.crowd?.delete(this);
  }

  private getRoom(water: SceneWater, x: number, z: number): number {
    return water.getSwimRoom(x, z, this.style.isDiving);
  }

  private rest(): void {
    this.target = null;
    this.timer = randRange(this.rng, ...this.style.rest);
  }

  private chooseTarget(water: SceneWater): void {
    const { home, style, rng } = this;
    for (let i = 0; i < TRIES; i++) {
      const angle = rng() * Math.PI * 2;
      // Je länger es nichts findet, desto näher sucht es
      const distance = Math.sqrt(rng()) * style.range * (1 - (i / TRIES) * 0.6);
      const target = { x: home.x + Math.sin(angle) * distance, z: home.z + Math.cos(angle) * distance };
      if (Math.hypot(target.x - this.x, target.z - this.z) < 0.5) continue;
      if (!this.isPathFree(water, target) || !this.hasElbowRoom(target)) continue;
      this.target = target;
      this.timer = 0;
      return;
    }
    this.rest();
  }

  private isPathFree(water: SceneWater, target: Point): boolean {
    const length = Math.hypot(target.x - this.x, target.z - this.z);
    const steps = Math.ceil(length / PATH_STEP);
    let before = this.getRoom(water, this.x, this.z);
    for (let i = 1; i <= steps; i++) {
      const x = this.x + ((target.x - this.x) * i) / steps;
      const z = this.z + ((target.z - this.z) * i) / steps;
      const room = this.getRoom(water, x, z);
      // Aus einer Enge heraus (etwa zwischen Seerosen) ist jeder Weg recht, der mehr Platz bringt
      if (room < this.style.margin && room <= before) return false;
      before = room;
    }
    return before >= this.style.margin;
  }

  private hasElbowRoom({ x, z }: Point): boolean {
    for (const other of this.crowd ?? []) {
      if (other !== this && Math.hypot(other.x - x, other.z - z) < this.getDistanceTo(other)) return false;
    }
    return true;
  }

  private getDistanceTo(other: Swimmer): number {
    return (this.style.elbowRoom + other.style.elbowRoom) / 2;
  }

  /** Schiebt Tiere, die sich zu nahe kommen, sanft auseinander */
  private getPush(): Point {
    const push = { x: 0, z: 0 };
    for (const other of this.crowd ?? []) {
      if (other === this) continue;
      const [dx, dz] = [this.x - other.x, this.z - other.z];
      const distance = Math.hypot(dx, dz);
      const overlap = 1 - distance / this.getDistanceTo(other);
      if (overlap <= 0 || distance < 1e-4) continue;
      push.x += (dx / distance) * overlap * this.style.speed;
      push.z += (dz / distance) * overlap * this.style.speed;
    }
    return push;
  }
}

/** Spur eines schwimmenden Tiers, auf der ihm andere in festem Abstand folgen */
export class SwimTrail {
  /** Vom jüngsten zum ältesten Punkt */
  private points: Point[];

  /** `behind`: so weit reicht die Spur zu Beginn hinter das Tier */
  constructor(start: Point, heading: number, private readonly length: number, water?: SceneWater) {
    this.points = [{ x: start.x, z: start.z }];
    // Am Ufer ist hinter dem Tier kein Platz: Dann endet die Spur vorher, und alle rücken auf
    for (let d = PATH_STEP; d <= length; d += PATH_STEP) {
      const point = { x: start.x - Math.sin(heading) * d, z: start.z - Math.cos(heading) * d };
      if (water && water.getShoreDistance(point.x, point.z) < 0.15) break;
      this.points.push(point);
    }
  }

  public follow({ x, z }: Point): void {
    const [head, next] = this.points;
    // Der vorderste Punkt wandert mit, bis er weit genug vom nächsten entfernt ist
    if (next && Math.hypot(head.x - next.x, head.z - next.z) < 0.05) {
      head.x = x;
      head.z = z;
    } else if (Math.hypot(head.x - x, head.z - z) > 1e-4) {
      this.points.unshift({ x, z });
    }
    let total = 0;
    for (let i = 1; i < this.points.length; i++) {
      total += Math.hypot(this.points[i].x - this.points[i - 1].x, this.points[i].z - this.points[i - 1].z);
      if (total > this.length + 0.3) {
        this.points.length = i + 1;
        break;
      }
    }
  }

  /** Stelle auf der Spur, so viele Meter hinter dem Tier, und die Blickrichtung dort */
  public getPointAt(distance: number): Point & { heading: number } {
    let left = distance;
    for (let i = 1; i < this.points.length; i++) {
      const [a, b] = [this.points[i - 1], this.points[i]];
      const length = Math.hypot(a.x - b.x, a.z - b.z);
      if (left <= length && length > 0) {
        const t = left / length;
        return {
          x: a.x + (b.x - a.x) * t,
          z: a.z + (b.z - a.z) * t,
          heading: Math.atan2(a.x - b.x, a.z - b.z)
        };
      }
      left -= length;
    }
    const end = this.points[this.points.length - 1];
    const before = this.points[this.points.length - 2] ?? end;
    return { x: end.x, z: end.z, heading: Math.atan2(before.x - end.x, before.z - end.z) };
  }
}
