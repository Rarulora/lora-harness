import { h } from './dom';
import { motion } from './motion';
import { store } from './store';

/** How much text each terminal gets, as a small moving line. */
const TICK_MS = 100;
const SAMPLES = 60;
const WIDTH = 120;
const HEIGHT = 28;
/** Bytes in one tick that fill the line. Beyond it the line grows ever more slowly. */
const FULL = 4_000;

const flows = new Map<string, number[]>();
const arrived = new Map<string, number>();
let timer = 0;

const shown = () => motion() === 'showy' && store.app.settings.workLight;

/** Text has reached a terminal. */
export function feel(tabId: string, length: number): void {
  if (!shown()) return;
  arrived.set(tabId, (arrived.get(tabId) ?? 0) + length);
  timer ||= window.setInterval(tick, TICK_MS);
}

function tick(): void {
  for (const id of arrived.keys()) if (!flows.has(id)) flows.set(id, Array<number>(SAMPLES).fill(0));
  for (const [id, flow] of flows) {
    flow.push(Math.min(1, Math.log1p(arrived.get(id) ?? 0) / Math.log1p(FULL)));
    flow.shift();
    if (!store.tabs.has(id) || flow.every((value) => value === 0)) flows.delete(id);
  }
  arrived.clear();
  for (const canvas of document.querySelectorAll<HTMLCanvasElement>('canvas.pulse')) drawPulse(canvas);
  if (flows.size && shown()) return;
  clearInterval(timer);
  timer = 0;
  flows.clear();
}

function drawPulse(canvas: HTMLCanvasElement): void {
  const context = canvas.getContext('2d')!;
  const { tab } = canvas.dataset;
  const own = tab ? [flows.get(tab)] : [...flows.values()];
  context.clearRect(0, 0, WIDTH, HEIGHT);
  context.beginPath();
  for (let index = 0; index < SAMPLES; index++) {
    const value = Math.max(0, ...own.map((flow) => flow?.[index] ?? 0));
    context.lineTo((index * WIDTH) / (SAMPLES - 1), HEIGHT - 2 - value * (HEIGHT - 5));
  }
  context.lineWidth = 2;
  context.lineJoin = 'round';
  context.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent');
  context.stroke();
}

/** The line of one terminal, or of all of them together. */
export function pulseLine(tabId = ''): HTMLElement | false {
  if (!shown()) return false;
  const canvas = h('canvas', { className: 'pulse', width: WIDTH, height: HEIGHT, 'aria-hidden': 'true', data: { tab: tabId } });
  drawPulse(canvas);
  return canvas;
}
