import { h } from './dom';
import { store, t } from './store';

/** The strip above the footer: a new version, its download, or what went wrong. Empty when there is nothing to say. */
export function updateBar(): HTMLElement[] {
  const { status, version, percent, error } = store.app.update;
  if (!version) return [];
  const install = (label: string) => h('button', { className: 'update-install', onClick: () => void window.lora.installUpdate() }, label);
  if (status === 'available') return [h('span', {}, t('update.available', { version })), install(t('update.install'))];
  if (status === 'failed') return [h('span', { title: error ?? '' }, t('update.failed', { reason: error ?? '' })), install(t('update.retry'))];
  if (status === 'installing') return [h('span', {}, t('update.installing', { version }))];
  if (status !== 'downloading') return [];
  return [
    h('span', {}, t('update.downloading', { version, percent })),
    h('span', { className: 'limit-track', role: 'progressbar', 'aria-valuenow': percent }, h('span', { className: 'limit-fill', style: `width:${percent}%` })),
  ];
}
