import { h } from './dom';

export interface MenuItem {
  label: string;
  run: () => void;
  danger?: boolean;
  disabled?: boolean;
}

let close: (() => void) | null = null;

/** A small menu at a point of the window, or ending there when it goes `above`. Null draws a separator. */
export function openMenu(x: number, y: number, items: (MenuItem | null)[], { head, above = false }: { head?: HTMLElement; above?: boolean } = {}): void {
  close?.();
  const before = document.activeElement as HTMLElement | null;
  const buttons: HTMLButtonElement[] = [];
  const menu = h('div', { className: 'menu', role: 'menu' }, head);
  for (const item of items) {
    if (!item) {
      menu.append(h('hr'));
      continue;
    }
    const button = h(
      'button',
      {
        role: 'menuitem',
        className: item.danger ? 'danger' : '',
        disabled: item.disabled,
        onClick: () => {
          close?.();
          item.run();
        },
      },
      item.label,
    );
    if (!item.disabled) buttons.push(button);
    menu.append(button);
  }

  const onPointer = (event: Event) => {
    if (!menu.contains(event.target as Node)) close?.();
  };
  const onKey = (event: KeyboardEvent) => {
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape' || event.key === 'Tab') close?.();
    else if (event.key === 'ArrowDown') buttons[(index + 1) % buttons.length]?.focus();
    else if (event.key === 'ArrowUp') buttons[(index - 1 + buttons.length) % buttons.length]?.focus();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  close = () => {
    close = null;
    menu.remove();
    document.removeEventListener('pointerdown', onPointer, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('blur', onBlur);
    if (before?.isConnected) before.focus();
  };
  const onBlur = () => close?.();
  document.addEventListener('pointerdown', onPointer, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('blur', onBlur);

  document.body.append(menu);
  // Not the box on the screen, which is smaller while the menu grows.
  const { offsetWidth: width, offsetHeight: height } = menu;
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(above ? y - height : y, innerHeight - height - 4))}px`;
  buttons[0]?.focus();
}
