import type { Point } from './motion';

/** A dot of the ground. It never moves. */
export interface Dot extends Point {
  /** 0-1. It is lit while a foot stands on it and fades afterwards. */
  light: number;
  /** Seconds since a foot has come down on it. */
  age: number;
  /** A foot stands on it or is on its way to it. */
  taken: boolean;
}

interface Bend extends Point {
  speedX: number;
  speedY: number;
}

export interface Leg {
  foot: Point;
  dot: Dot | null;
  /** Where the foot comes from, while it is in the air. */
  from: Point | null;
  /** 0-1, how much of the step is done. */
  progress: number;
  duration: number;
  /** Which way it points, and where its foot would like to stand. */
  angle: number;
  wish: Point;
  /** The two points that pull the leg into its curve. They hang on springs, so it flows after the light. */
  bends: [Bend, Bend];
}

/** The look the user has tuned by hand: size, curve and pace belong together. */
const LEGS = 8;
export const REACH = 78;
const CURVE = 40;
const MAX_SPEED = 120;
const STEP_SECONDS = 0.2;
const LEAD_SECONDS = 0.3 * (REACH / 100);
const SPRING = 80;
const DAMPING = 9;
const FADE_SECONDS = 1.6;

const SPACING = 50;
const JITTER = 15;
/** There are dots beyond the edges too, so the legs find ground there. */
const MARGIN = 160;

/** The same number between -1 and 1 for the same place, so the dots stay where they are when the window changes. */
function scatter(column: number, row: number, seed: number): number {
  const value = Math.sin(column * 127.1 + row * 311.7 + seed * 74.7) * 43758.5453;
  return (value - Math.floor(value)) * 2 - 1;
}

const distance = (first: Point, second: Point) => Math.hypot(first.x - second.x, first.y - second.y);

/** A light that walks over fixed dots on curved legs: it follows a point, and its feet only ever stand on dots. */
export class Walker {
  dots: Dot[] = [];
  readonly body: Point;
  readonly speed: Point = { x: 0, y: 0 };
  readonly legs: Leg[];
  /** Seconds of its own time. The light flickers and the legs sway by it. */
  clock = 0;
  private readonly known = new Map<string, Dot>();

  constructor(start: Point) {
    this.body = { ...start };
    const bend = (): Bend => ({ ...start, speedX: 0, speedY: 0 });
    this.legs = Array.from({ length: LEGS }, (_, index) => ({
      foot: { ...start },
      dot: null,
      from: null,
      progress: 0,
      duration: STEP_SECONDS,
      angle: (Math.PI * 2 * (index + 0.5)) / LEGS - Math.PI / 2 + scatter(index, 3, 5) * 0.12,
      wish: { ...start },
      bends: [bend(), bend()],
    }));
  }

  resize(width: number, height: number): void {
    const dots: Dot[] = [];
    for (let row = Math.floor(-MARGIN / SPACING); row * SPACING < height + MARGIN; row++) {
      for (let column = Math.floor(-MARGIN / SPACING); column * SPACING < width + MARGIN; column++) {
        const key = `${column},${row}`;
        let dot = this.known.get(key);
        if (!dot) {
          const x = (column + 0.5 + (row % 2 ? 0.5 : 0)) * SPACING + scatter(column, row, 1) * JITTER;
          dot = { x, y: (row + 0.5) * SPACING + scatter(column, row, 2) * JITTER, light: 0, age: 9, taken: false };
          this.known.set(key, dot);
        }
        dots.push(dot);
      }
    }
    this.dots = dots;
  }

  get pace(): number {
    return Math.hypot(this.speed.x, this.speed.y);
  }

  /** `awake` is 1 while it is lively and goes down to 0 when it falls asleep, which slows its flicker and sway. */
  step(seconds: number, target: Point, stopAt: number, awake = 1): void {
    this.clock += seconds * awake;
    this.moveBody(seconds, target, stopAt);
    for (const [index, leg] of this.legs.entries()) this.moveFoot(leg, index, seconds);
    this.startSteps();
    for (const [index, leg] of this.legs.entries()) this.bendLeg(leg, index, seconds);
    const standing = new Set(this.legs.map((leg) => (leg.from ? null : leg.dot)));
    for (const dot of this.dots) {
      dot.age += seconds;
      if (standing.has(dot)) dot.light = Math.min(1, dot.light + seconds * 8);
      else if (dot.light) dot.light = Math.max(0, dot.light - seconds / FADE_SECONDS);
    }
  }

  private moveBody(seconds: number, target: Point, stopAt: number): void {
    const { body, speed } = this;
    const away = distance(body, target);
    // It cannot run away from its own feet.
    const strain = Math.max(0, ...this.legs.map((leg) => (leg.from ? 0 : distance(leg.foot, body) - REACH * 1.25)));
    const wanted = Math.min(MAX_SPEED, Math.max(0, away - stopAt) * 2.8) / (1 + strain * 0.1);
    const follow = 1 - Math.exp(-seconds * 4.6);
    speed.x += ((away ? (target.x - body.x) / away : 0) * wanted - speed.x) * follow;
    speed.y += ((away ? (target.y - body.y) / away : 0) * wanted - speed.y) * follow;
    body.x += speed.x * seconds;
    body.y += speed.y * seconds;
  }

  private moveFoot(leg: Leg, index: number, seconds: number): void {
    const { body, speed } = this;
    const out = REACH * (1 + scatter(index, 7, 2) * 0.1);
    leg.wish = { x: body.x + Math.cos(leg.angle) * out + speed.x * LEAD_SECONDS, y: body.y + Math.sin(leg.angle) * out * 0.92 + speed.y * LEAD_SECONDS };
    const { dot, from } = leg;
    if (!dot || !from) return;
    leg.progress = Math.min(1, leg.progress + seconds / leg.duration);
    if (leg.progress < 1) {
      const part = leg.progress * leg.progress * (3 - 2 * leg.progress);
      leg.foot = { x: from.x + (dot.x - from.x) * part, y: from.y + (dot.y - from.y) * part - Math.sin(part * Math.PI) * 13 };
      return;
    }
    leg.foot = { x: dot.x, y: dot.y };
    leg.from = null;
    dot.age = 0;
  }

  private startSteps(): void {
    const waiting = this.legs
      .map((leg, index) => ({ leg, index, off: distance(leg.foot, leg.wish), stretched: leg.dot !== null && distance(leg.foot, this.body) > REACH * 1.36 }))
      .filter(({ leg, off, stretched }) => !leg.from && (!leg.dot || stretched || off > REACH * 0.39))
      .sort((first, second) => second.off - first.off);
    for (const { leg, index, off, stretched } of waiting) {
      const urgent = !leg.dot || stretched;
      // Its neighbours stand while it is in the air, so the light is always carried from all sides.
      const beside = this.legs[(index + 1) % LEGS]!.from || this.legs[(index + LEGS - 1) % LEGS]!.from;
      if (beside && !urgent && off < REACH * 0.75) continue;
      const next = this.nearest(leg.wish);
      if (!next || (!urgent && distance(next, leg.wish) > off - 6)) continue;
      if (leg.dot) leg.dot.taken = false;
      next.taken = true;
      leg.dot = next;
      leg.from = { ...leg.foot };
      leg.progress = 0;
      leg.duration = STEP_SECONDS * (1 - 0.21 * Math.min(1, this.pace / MAX_SPEED));
    }
  }

  private nearest(wish: Point): Dot | null {
    let best: Dot | null = null;
    let least = Number.POSITIVE_INFINITY;
    for (const dot of this.dots) {
      if (dot.taken) continue;
      const off = distance(dot, wish);
      if (off < least && distance(dot, this.body) < REACH * 1.34) {
        best = dot;
        least = off;
      }
    }
    return best;
  }

  /** The leg rises in an arch. The nearer the foot, the higher the arch. */
  private bendLeg(leg: Leg, index: number, seconds: number): void {
    const { body, speed } = this;
    const x = leg.foot.x - body.x;
    const y = leg.foot.y - body.y;
    const length = Math.hypot(x, y) || 1;
    const lift = leg.from ? Math.sin(leg.progress * Math.PI) : 0;
    const curve = CURVE * Math.max(0.35, 1.5 - length / (REACH * 1.15)) * (1 + lift * 0.55);
    const sway = Math.sin(this.clock * 1.5 + index * 1.9) * 3;
    for (const [place, bend] of leg.bends.entries()) {
      const along = place ? 0.72 : 0.34;
      const swing = sway * (place ? 1 : 0.4);
      const toX = body.x + x * along + Math.cos(leg.angle) * curve * 0.22 - (y / length) * swing;
      const toY = body.y + y * along - curve * (place ? 0.75 : 1.05) + (x / length) * swing;
      bend.speedX += ((toX - bend.x) * SPRING - bend.speedX * DAMPING) * seconds;
      bend.speedY += ((toY - bend.y) * SPRING - bend.speedY * DAMPING) * seconds;
      // The part near the light is carried along, the end comes after it.
      const carried = place ? 0.2 : 0.62;
      bend.x += (bend.speedX + speed.x * carried) * seconds;
      bend.y += (bend.speedY + speed.y * carried) * seconds;
    }
  }

  /** The point of a leg at `part`, from 0 at the light to 1 at the foot. */
  pointOf({ bends: [first, second], foot }: Leg, part: number): Point {
    const rest = 1 - part;
    const [a, b, c, d] = [rest ** 3, 3 * rest * rest * part, 3 * rest * part * part, part ** 3] as const;
    return { x: a * this.body.x + b * first.x + c * second.x + d * foot.x, y: a * this.body.y + b * first.y + c * second.y + d * foot.y };
  }
}
