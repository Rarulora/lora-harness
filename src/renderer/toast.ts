import { h } from './dom';

export function toast(message: string): void {
  const element = h('div', { className: 'toast' }, message);
  document.getElementById('toasts')!.append(element);
  setTimeout(() => element.remove(), 6_000);
}
