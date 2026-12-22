import type { Settings } from '../shared/types';
import { render, store } from './store';

/** "none" is for people who have turned animations off in Windows. */
export type Motion = Settings['motion'] | 'none';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
reduced.addEventListener('change', render);

export const motion = (): Motion => (reduced.matches ? 'none' : store.app.settings.motion);

const SPRING = 'cubic-bezier(.3, 1.4, .5, 1)';
const GLIDE = 'cubic-bezier(.2, .9, .3, 1)';
/** With more new parts than this the list shows something else, such as the hits of a search. */
const MAX_ENTERING = 3;
const MAX_SLIDING = 120;

interface Placed {
  element: HTMLElement;
}

/** Takes down where the parts of a list are. The returned function lets them glide from there to where they are then. */
export function slideParts(before: Map<string, Placed>, after: Map<string, Placed>): (() => void) | null {
  const order = [...after.keys()];
  if (!before.size || before.size > MAX_SLIDING || (order.length === before.size && [...before.keys()].every((key, index) => key === order[index]))) return null;
  const places = new Map([...before].map(([key, { element }]) => [key, element.getBoundingClientRect()]));
  return () => {
    const moves: [HTMLElement, Keyframe][] = [];
    const entering = order.filter((key) => !places.has(key)).length;
    for (const [key, { element }] of after) {
      const from = places.get(key);
      const to = element.getBoundingClientRect();
      if (!to.width) continue;
      if (!from) {
        if (entering <= MAX_ENTERING) moves.push([element, { opacity: 0, transform: 'translateX(-18px)' }]);
      } else if (from.width && Math.abs(from.left - to.left) + Math.abs(from.top - to.top) > 1) {
        moves.push([element, { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }]);
      }
    }
    for (const [element, from] of moves) element.animate([from, {}], { duration: 380, easing: SPRING });
  };
}

/** What a tab shows glides in from the side the tab is on. */
export function enterPane(element: HTMLElement, side: -1 | 0 | 1): void {
  if (motion() === 'none') return;
  if (motion() === 'calm') element.animate([{ opacity: 0.35 }, {}], { duration: 140, easing: 'ease-out' });
  else element.animate([{ opacity: 0, transform: side ? `translateX(${side * 36}px)` : 'scale(.97)' }, {}], { duration: 260, easing: GLIDE });
}

/** Cards that appear together come in one after the other. */
export function enterCards(cards: Iterable<Element>, step = 45): void {
  if (motion() === 'none') return;
  const showy = motion() === 'showy';
  for (const [index, card] of [...cards].entries()) {
    if (showy) card.animate([{ opacity: 0, transform: 'translateY(26px) scale(.93)' }, {}], { duration: 420, delay: Math.min(index, 12) * step, easing: SPRING, fill: 'backwards' });
    else card.animate([{ opacity: 0 }, {}], { duration: 140, easing: 'ease-out' });
  }
}

/** Plays the end of a message or a panel, then takes it away. */
export function leave(element: HTMLElement): void {
  if (motion() === 'none' || !element.isConnected) return element.remove();
  element.style.pointerEvents = 'none';
  const showy = motion() === 'showy';
  const animation = element.animate([{}, { opacity: 0, transform: showy ? 'translateX(30px)' : 'none' }], { duration: showy ? 220 : 120, easing: 'ease-in', fill: 'forwards' });
  animation.finished.then(
    () => element.remove(),
    () => element.remove(),
  );
}

/** Counts up to a number. */
export function countUp(element: HTMLElement, value: number, show: (value: number) => string, from = 0): void {
  element.textContent = show(value);
  if (motion() !== 'showy' || value === from) return;
  const start = performance.now();
  const step = (now: number) => {
    const part = Math.min(1, Math.max(0, (now - start) / 900));
    element.textContent = show(Math.round(from + (value - from) * (1 - (1 - part) ** 3)));
    if (part < 1 && element.isConnected) requestAnimationFrame(step);
    else element.textContent = show(value);
  };
  requestAnimationFrame(step);
}

export interface Point {
  x: number;
  y: number;
}

/** Where the user clicked, or the middle of the button after a key press. */
export function pointOf(event: MouseEvent): Point {
  if (event.clientX || event.clientY) return { x: event.clientX, y: event.clientY };
  const { left, top, width, height } = (event.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
}

/** During a wave the browser gives every click to the page as a whole. This ends the wave and passes the click on. */
function passClicks(transition: ViewTransition): () => void {
  const pass = (event: MouseEvent) => {
    if (event.target !== document.documentElement) return;
    event.stopPropagation();
    transition.skipTransition();
    void transition.finished.then(() => {
      const target = document.elementFromPoint(event.clientX, event.clientY);
      if (!(target instanceof HTMLElement)) return;
      target.closest<HTMLElement>('button, input, select, a, [tabindex]')?.focus();
      target.click();
    });
  };
  addEventListener('click', pass, true);
  return () => removeEventListener('click', pass, true);
}

/** Changes how the whole window looks, spreading in a circle from a point. */
export async function wave(change: () => void, from: Point = { x: innerWidth / 2, y: innerHeight / 2 }): Promise<void> {
  if (motion() !== 'showy') return change();
  let changed = false;
  const once = () => {
    if (!changed) change();
    changed = true;
  };
  let stop = () => {};
  try {
    const transition = document.startViewTransition(once);
    stop = passClicks(transition);
    await transition.ready;
    const { x, y } = from;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.documentElement.animate(
      { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: 650, easing: 'cubic-bezier(.5, 0, .2, 1)', pseudoElement: '::view-transition-new(root)' },
    );
    await transition.finished;
  } catch {
    // The window is hidden, or another wave has begun. The change itself always happens.
    once();
  } finally {
    stop();
  }
}
