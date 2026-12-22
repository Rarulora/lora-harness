import { h } from './dom';
import { leave } from './motion';

const SHOWN_MS = 6_000;

/** A short message in the corner. The action, such as "Undo", is there for as long as the message. */
export function toast(message: string, action?: { label: string; run: () => void }): void {
  const toasts = document.getElementById('toasts')!;
  // Resuming many tabs can fail many times for the same reason.
  if (!action && [...toasts.children].some(({ textContent }) => textContent === message)) return;
  const element = h(
    'div',
    { className: 'toast' },
    h('span', {}, message),
    action &&
      h(
        'button',
        {
          onClick: () => {
            element.remove();
            action.run();
          },
        },
        action.label,
      ),
  );
  toasts.append(element);
  setTimeout(() => leave(element), SHOWN_MS);
}
