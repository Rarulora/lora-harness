import { motion, slideParts } from './motion';

type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/** Creates an element. `on…` props are listeners, `data` fills dataset, everything else is a property or attribute. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on') && typeof value === 'function') {
      element.addEventListener(name.slice(2).toLowerCase(), value as EventListener);
    } else if (name === 'data') {
      Object.assign(element.dataset, value);
    } else if (name === 'style') {
      element.style.cssText = String(value);
    } else if (name in element && !name.startsWith('aria')) {
      (element as unknown as Props)[name] = value;
    } else {
      element.setAttribute(name, String(value));
    }
  }
  element.append(...children.filter((child): child is Node | string => Boolean(child)));
  return element;
}

/** The same for the parts of a drawing. */
export function svg(tag: string, attributes: Record<string, string | number> = {}, ...children: Node[]): SVGElement {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  element.append(...children);
  return element;
}

/** One child of a list that is drawn again and again. `sign` holds everything its look depends on. */
export interface Part {
  key: string;
  sign: string;
  build: () => HTMLElement;
}

const drawn = new WeakMap<HTMLElement, Map<string, { sign: string; element: HTMLElement }>>();

/**
 * Makes `parts` the children of `parent` and builds only those that changed. The others stay the same elements,
 * so a click, the focus, a tooltip or an animation on them is not cut off by an update somewhere else. In a list that
 * is `sliding` the parts glide to their new places when the order changes.
 */
export function drawParts(parent: HTMLElement, parts: Part[], sliding = false): void {
  const before = drawn.get(parent);
  const after = new Map<string, { sign: string; element: HTMLElement }>();
  const active = parent.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
  for (const { key, sign, build } of parts) {
    const known = before?.get(key);
    if (known?.sign === sign) {
      after.set(key, known);
      continue;
    }
    const element = build();
    // Endless animations count from the start of the page, so one goes on where it was when its element is built again.
    element.style.setProperty('--phase', `-${Math.round(performance.now())}ms`);
    after.set(key, { sign, element });
  }
  const slide = sliding && before && motion() === 'showy' ? slideParts(before, after) : null;
  drawn.set(parent, after);

  for (const [key, { element }] of before ?? []) if (after.get(key)?.element !== element) element.remove();
  let next = parent.firstElementChild;
  for (const { element } of after.values()) {
    if (element === next) next = next.nextElementSibling;
    else parent.insertBefore(element, next);
  }
  slide?.();
  // Moving an element takes the focus away from it. One that was built again gets it from the one it replaced.
  if (!active || active === document.activeElement) return;
  const { focus } = active.dataset;
  const target = active.isConnected ? active : focus && parent.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focus)}"]`);
  if (target) target.focus({ preventScroll: true });
}

/** A part whose look is compared as a whole. For the few elements where building one costs next to nothing. */
export const part = (key: string, element: HTMLElement): Part => ({ key, sign: element.outerHTML, build: () => element });
