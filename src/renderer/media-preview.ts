import type { MediaRef } from '../shared/media';
import { h } from './dom';
import { fileSize } from './format';
import { store, t } from './store';

type MediaElement = HTMLImageElement | HTMLVideoElement;

const GAP = 14;
const EDGE = 8;
/** With less room than this above the pointer, the larger side is used. */
const MIN_ABOVE = 160;
/** A terminal draws its rows again while Claude Code works, which ends and starts the hover without a mouse move. */
const LINGER_MS = 180;

let shown: { id: string; element: HTMLElement; media: MediaElement } | null = null;
let timer = 0;

/** The picture or the playing video. A message takes its place when the format cannot be shown. */
export function mediaElement(ref: MediaRef, controls: boolean, onReady: (width: number, height: number) => void): MediaElement {
  let element: MediaElement;
  if (ref.kind === 'image') {
    const image = h('img', { alt: ref.name });
    image.addEventListener('load', () => onReady(image.naturalWidth, image.naturalHeight));
    element = image;
  } else {
    const video = h('video', { muted: !controls, loop: !controls, autoplay: true, controls });
    video.addEventListener('loadedmetadata', () => onReady(video.videoWidth, video.videoHeight));
    element = video;
  }
  element.addEventListener('error', () => {
    if (!element.isConnected) return;
    element.replaceWith(h('p', { className: 'media-failed' }, t('media.cannotShow')));
    onReady(0, 0);
  });
  element.src = ref.url;
  return element;
}

/** Stops a video, which would go on playing after it was taken off the page. */
export function releaseMedia(element: MediaElement): void {
  if (!(element instanceof HTMLVideoElement)) return;
  element.pause();
  element.removeAttribute('src');
  element.load();
}

export const mediaDetails = (ref: MediaRef, width: number, height: number): string =>
  [width && height ? `${width} × ${height}` : '', fileSize(ref.size, store.app.settings.language)].filter(Boolean).join(' · ');

/** Shows a file next to the pointer, growing upwards from it. */
export function showPreview(ref: MediaRef, x: number, y: number): void {
  clearTimeout(timer);
  if (shown?.id === ref.id) return;
  close();
  const element = h('div', { className: 'media-preview' });
  const details = h('span', { className: 'media-details' });
  const media = mediaElement(ref, false, (width, height) => {
    details.textContent = mediaDetails(ref, width, height);
    element.classList.add('ready');
    const box = element.getBoundingClientRect();
    element.style.left = `${Math.max(EDGE, Math.min(x - box.width / 2, innerWidth - box.width - EDGE))}px`;
  });
  element.append(media, h('div', { className: 'media-caption' }, h('span', { className: 'media-name' }, ref.name), details));
  const above = y - GAP - EDGE;
  const below = innerHeight - y - GAP - EDGE;
  const up = above >= MIN_ABOVE || above >= below;
  element.style.setProperty('--room', `${up ? above : below}px`);
  if (up) element.style.bottom = `${innerHeight - y + GAP}px`;
  else element.style.top = `${y + GAP}px`;
  document.body.append(element);
  shown = { id: ref.id, element, media };
}

export function hidePreview(): void {
  clearTimeout(timer);
  timer = window.setTimeout(close, LINGER_MS);
}

function close(): void {
  clearTimeout(timer);
  if (!shown) return;
  releaseMedia(shown.media);
  shown.element.remove();
  shown = null;
}

// The terminal does not say that the pointer left when a key, a click or another window takes over.
for (const type of ['keydown', 'pointerdown', 'wheel']) addEventListener(type, close, { capture: true, passive: true });
addEventListener('blur', close);
