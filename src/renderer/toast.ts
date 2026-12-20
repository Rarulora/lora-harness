import { h } from './dom';

export function toast(message: string): void {
  const toasts = document.getElementById('toasts')!;
  // Resuming many tabs can fail many times for the same reason.
  if ([...toasts.children].some(({ textContent }) => textContent === message)) return;
  const element = h('div', { className: 'toast' }, message);
  toasts.append(element);
  setTimeout(() => element.remove(), 6_000);
}
