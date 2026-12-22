import { join } from 'node:path';
import { Menu, Tray, nativeImage } from 'electron';
import { translate } from '../i18n';
import type { Language } from '../shared/types';

export interface TrayActions {
  show(): void;
  quit(): void;
}

/** The icon in the notification area. It is there while the window can be closed without stopping the sessions. */
export class TrayIcon {
  private tray: Tray | null = null;
  private drawn = '';

  constructor(private readonly actions: TrayActions) {}

  update(wanted: boolean, language: Language, running: number, waiting: number): void {
    if (!wanted) {
      this.tray?.destroy();
      this.tray = null;
      this.drawn = '';
      return;
    }
    const sign = JSON.stringify([language, running, waiting]);
    if (this.tray && sign === this.drawn) return;
    this.drawn = sign;
    if (!this.tray) {
      this.tray = new Tray(nativeImage.createFromPath(join(__dirname, 'icon.png')).resize({ width: 32, height: 32, quality: 'best' }));
      this.tray.on('click', () => this.actions.show());
    }
    const summary = translate(language, 'tray.summary', { running, waiting });
    this.tray.setToolTip(`Lora Harness\n${summary}`);
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: summary, enabled: false },
        { type: 'separator' },
        { label: translate(language, 'tray.show'), click: () => this.actions.show() },
        { label: translate(language, 'tray.quit'), click: () => this.actions.quit() },
      ]),
    );
  }
}
