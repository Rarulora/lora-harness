import { h } from './dom';
import { type Point, motion } from './motion';
import { onRender, store } from './store';
import { type Dot, REACH, Walker } from './walker';

type Color = [red: number, green: number, blue: number];

/** Without the mouse it looks around on its own for this long, then it rests and costs nothing. */
const AWAKE_MS = 20_000;
/** The last part of that time, in which it falls asleep. */
const DROWSY_MS = 2_500;
const WANDER_MS = 5_500;
const STOP_AT = 10;
const LINK = 84;
/** 0-1, how strong the light in the middle is. */
const LIGHT = 0.3;
/** On a light ground dark legs would hide a light that weak. */
const LIGHT_BY_DAY = 1.1;
const LEG_WIDTH = 7.5;
const LEG_PARTS = 22;
/** A fast screen asks for far more pictures than the eye needs here, and each one has a price. */
const FRAME_MS = 11;
const TURN = Math.PI * 2;
/** What stands on the home screen. A dot between its words would look like a full stop. */
const WORDS = 'h1, h2, .button, .home-card, .home-project, .home-account, .home-problem, footer span';
const SETTLED_MS = 1_300;

/** The dots alone. They never change, so they have a layer of their own that is drawn once. */
const ground = h('canvas');
const canvas = h('canvas');
const context = canvas.getContext('2d')!;
const scene = h('div', { className: 'home-scene', hidden: true, 'aria-hidden': 'true' }, ground, canvas);

let host: HTMLElement;
let content: Element | null = null;
let settled = 0;
let walker: Walker | null = null;
let width = 0;
let height = 0;
let colors = { accent: [124, 199, 181] as Color, hot: [255, 255, 255] as Color, leg: [3, 5, 5] as Color, dot: '#888', dark: true };
let visible = false;
let frame = 0;
let last = 0;
let pointer: Point | null = null;
let movedAt = 0;
let goal: Point = { x: 0, y: 0 };
let goalAt = 0;

const walks = () => visible && motion() === 'showy' && width > 0;

const mix = (from: Color, to: Color, part: number) => from.map((value, index) => value + (to[index]! - value) * part) as Color;
const rgba = ([red, green, blue]: Color, strength: number) => `rgba(${red | 0}, ${green | 0}, ${blue | 0}, ${strength})`;

function readColors(): void {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string): Color => {
    // The canvas turns every way to write a color into #rrggbb.
    context.fillStyle = style.getPropertyValue(name).trim();
    const value = Number.parseInt(String(context.fillStyle).slice(1), 16);
    return [value >> 16, (value >> 8) & 255, value & 255];
  };
  const dark = document.documentElement.dataset.tone !== 'light';
  const accent = read('--accent');
  colors = {
    accent,
    hot: dark ? mix(accent, [255, 255, 255], 0.88) : [255, 255, 255],
    leg: dark ? mix(read('--ground'), [0, 0, 0], 0.72) : read('--text'),
    dot: rgba(read('--scroll-hover'), 1),
    dark,
  };
}

function drawGround(): void {
  const scale = devicePixelRatio;
  ground.width = canvas.width;
  ground.height = canvas.height;
  const paint = ground.getContext('2d')!;
  paint.scale(scale, scale);
  paint.fillStyle = colors.dot;
  const { left, top } = host.getBoundingClientRect();
  const covered = [...(content?.querySelectorAll(WORDS) ?? [])].map((element) => element.getBoundingClientRect());
  for (const { x, y } of walker?.dots ?? []) {
    if (covered.some((box) => x + left > box.left - 5 && x + left < box.right + 5 && y + top > box.top - 3 && y + top < box.bottom + 3)) continue;
    paint.beginPath();
    paint.arc(x, y, 1.4, 0, TURN);
    paint.fill();
  }
}

type Stop = [at: number, color: string];

function radial(x: number, y: number, radius: number, stops: Stop[]): CanvasGradient {
  const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  return gradient;
}

function glow(x: number, y: number, radius: number, stops: Stop[]): void {
  context.fillStyle = radial(x, y, radius, stops);
  context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

/** The dots that a foot stands on or has just left, with faint lines between them. */
function drawLights(dots: Dot[]): void {
  const { accent } = colors;
  const lit = dots.filter((dot) => dot.light > 0.02);
  context.lineWidth = 1;
  for (const [index, first] of lit.entries()) {
    for (const second of lit.slice(index + 1)) {
      const apart = Math.hypot(first.x - second.x, first.y - second.y);
      if (apart > LINK) continue;
      context.strokeStyle = rgba(accent, Math.min(first.light, second.light) * 0.34 * (1 - apart / LINK));
      context.beginPath();
      context.moveTo(first.x, first.y);
      context.lineTo(second.x, second.y);
      context.stroke();
    }
  }
  context.lineWidth = 1.4;
  for (const { x, y, light, age } of lit) {
    glow(x, y, 20, [[0, rgba(accent, 0.75 * light)], [0.4, rgba(accent, 0.22 * light)], [1, rgba(accent, 0)]]);
    // The foot sends a ring out when it comes down.
    const part = age / 0.6;
    if (part >= 1) continue;
    context.strokeStyle = rgba(accent, (1 - part) * 0.65);
    context.beginPath();
    context.arc(x, y, 3 + part * 20, 0, TURN);
    context.stroke();
  }
}

/** Dark legs that get thinner towards the foot. At the light they melt into it, and their edges catch some of it. */
function drawLegs(walker: Walker): void {
  const { x, y } = walker.body;
  const { accent, hot, leg: dark } = colors;
  const fill = radial(x, y, REACH * 1.5, [[0, rgba(mix(accent, hot, 0.5), 1)], [0.1, rgba(mix(accent, dark, 0.35), 1)], [0.24, rgba(dark, 1)], [1, rgba(dark, 1)]]);
  const edge = radial(x, y, REACH * 1.55, [[0, rgba(hot, 0.95)], [0.25, rgba(accent, 0.6)], [0.6, rgba(accent, 0.22)], [1, rgba(accent, 0.07)]]);
  context.lineWidth = 0.8;
  for (const leg of walker.legs) {
    const points = Array.from({ length: LEG_PARTS + 1 }, (_, index) => walker.pointOf(leg, index / LEG_PARTS));
    const sides: [Point[], Point[]] = [[], []];
    for (const [index, point] of points.entries()) {
      const before = points[Math.max(0, index - 1)]!;
      const after = points[Math.min(LEG_PARTS, index + 1)]!;
      const length = Math.hypot(after.x - before.x, after.y - before.y) || 1;
      const half = (LEG_WIDTH * (0.85 - (0.5 * index) / LEG_PARTS)) / 2 / length;
      sides[0].push({ x: point.x - (after.y - before.y) * half, y: point.y + (after.x - before.x) * half });
      sides[1].unshift({ x: point.x + (after.y - before.y) * half, y: point.y - (after.x - before.x) * half });
    }
    context.beginPath();
    for (const side of sides.flat()) context.lineTo(side.x, side.y);
    context.closePath();
    context.fillStyle = fill;
    context.fill();
    context.strokeStyle = edge;
    context.stroke();
    context.beginPath();
    context.arc(leg.foot.x, leg.foot.y, LEG_WIDTH * 0.175 + 0.5, 0, TURN);
    context.fill();
  }
}

/** Not one light but a cluster of soft ones that drift around each other, a little longer in the direction it walks. */
function drawCore({ body, speed, pace, clock }: Walker, beat: number): void {
  const { accent, hot, dark } = colors;
  const light = dark ? LIGHT : LIGHT_BY_DAY;
  const stretch = Math.min(0.32, pace / 1_300);
  context.save();
  context.translate(body.x, body.y);
  context.rotate(Math.atan2(speed.y, speed.x));
  context.scale(1 + stretch, 1 - stretch * 0.55);
  for (let index = 0; index < 7; index++) {
    const angle = index * 2.4 + clock * (0.5 + index * 0.07);
    const out = 9 + 6 * Math.sin(clock * 0.9 + index * 1.7);
    const stops: Stop[] = [[0, rgba(hot, 0.34 * light)], [0.25, rgba(mix(accent, hot, 0.3), 0.2 * light)], [0.6, rgba(accent, 0.08 * light)], [1, rgba(accent, 0)]];
    glow(Math.cos(angle) * out, Math.sin(angle * 1.2) * out, 24 * beat, stops);
  }
  context.restore();
}

function draw(): void {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (!walker || !walks()) return;
  context.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
  const { accent, dark } = colors;
  const { body, clock } = walker;
  const beat = 1 + 0.035 * Math.sin(clock * 2.3) + 0.02 * Math.sin(clock * 5.1);
  const halo = LIGHT * (dark ? 0.5 : 0.42);
  context.lineJoin = context.lineCap = 'round';
  // Light adds up on a dark ground. On a light one it would only turn white.
  context.globalCompositeOperation = dark ? 'lighter' : 'source-over';
  glow(body.x, body.y, REACH * 2.15 * beat, [[0, rgba(accent, halo)], [0.22, rgba(accent, halo * 0.62)], [0.5, rgba(accent, halo * 0.24)], [1, rgba(accent, 0)]]);
  drawLights(walker.dots);
  context.globalCompositeOperation = 'source-over';
  drawLegs(walker);
  context.globalCompositeOperation = dark ? 'lighter' : 'source-over';
  drawCore(walker, beat);
  context.globalCompositeOperation = 'source-over';
}

function chooseGoal(now: number): void {
  if (pointer) goal = pointer;
  // It stands still before it falls asleep.
  else if (walker && now - movedAt > AWAKE_MS - DROWSY_MS) goal = { ...walker.body };
  else if (now - goalAt > WANDER_MS) {
    goalAt = now;
    goal = { x: width * (0.1 + Math.random() * 0.8), y: height * (0.12 + Math.random() * 0.76) };
  }
}

function tick(now: number): void {
  frame = 0;
  if (!walker || !walks()) return;
  if (now - last < FRAME_MS) {
    frame = requestAnimationFrame(tick);
    return;
  }
  const seconds = Math.min(0.05, (now - last) / 1_000);
  last = now;
  chooseGoal(now);
  const left = AWAKE_MS - (now - movedAt);
  // Small steps keep the springs steady when a frame comes late.
  const parts = Math.ceil(seconds / 0.012);
  for (let part = 0; part < parts; part++) walker.step(seconds / parts, goal, pointer ? STOP_AT : 4, Math.min(1, Math.max(0, left / DROWSY_MS)));
  draw();
  if (left > 0) frame = requestAnimationFrame(tick);
}

function wake(): void {
  movedAt = performance.now();
  if (frame || !walks()) return;
  last = movedAt;
  frame = requestAnimationFrame(tick);
}

function fitCanvas(): void {
  const { clientWidth, clientHeight } = host;
  if (!clientWidth || !clientHeight) return;
  width = clientWidth;
  height = clientHeight;
  canvas.width = Math.round(width * devicePixelRatio);
  canvas.height = Math.round(height * devicePixelRatio);
  if (!walker) {
    walker = new Walker({ x: width * 0.6, y: height * 0.78 });
    goal = { x: width * 0.5, y: height * 0.7 };
    goalAt = performance.now();
  }
  walker.resize(width, height);
  drawGround();
  draw();
}

const redraw = () => {
  if (!visible) return;
  drawGround();
  draw();
};

/** Shows or hides what is behind the home screen, which is in `parent`. */
export function showHomeScene(on: boolean, parent: HTMLElement): void {
  const next = on && store.app.settings.homeScene;
  if (content !== parent.firstElementChild) {
    content = parent.firstElementChild;
    redraw();
    // Its cards may still be on their way in.
    clearTimeout(settled);
    settled = window.setTimeout(redraw, SETTLED_MS);
  }
  if (next === visible) return;
  visible = next;
  scene.hidden = !next;
  if (!next) return;
  readColors();
  fitCanvas();
  wake();
}

export function mountHomeScene(parent: HTMLElement): void {
  host = parent;
  host.append(scene);
  host.addEventListener('pointermove', (event) => {
    if (!visible) return;
    const { left, top } = host.getBoundingClientRect();
    pointer = { x: event.clientX - left, y: event.clientY - top };
    wake();
  });
  host.addEventListener('scroll', redraw, true);
  host.addEventListener('pointerleave', () => {
    pointer = null;
    goalAt = performance.now();
  });
  new ResizeObserver(() => {
    if (!visible) return;
    fitCanvas();
    wake();
  }).observe(host);
  // A theme can be tried on without being chosen, so the page itself says when its colors change.
  new MutationObserver(() => {
    if (!visible) return;
    readColors();
    redraw();
    wake();
  }).observe(document.documentElement, { attributeFilter: ['data-theme', 'data-accent', 'data-motion'] });
  onRender(() => {
    if (walks() || !frame) return;
    cancelAnimationFrame(frame);
    frame = 0;
  });
}
