import { autoUpdater } from 'electron-updater';
import type { UpdateFeed } from './updates';

/** Reads the releases of this project on GitHub. The download is checked against the SHA-512 in latest.yml. */
export function releaseFeed(): UpdateFeed {
  autoUpdater.logger = null;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  // Every failure also rejects the call that caused it. Without a listener Node would treat the event as a crash.
  autoUpdater.on('error', () => undefined);
  return {
    async check() {
      const result = await autoUpdater.checkForUpdates();
      return result?.isUpdateAvailable ? result.updateInfo.version : null;
    },
    async download(onProgress) {
      const listener = ({ percent }: { percent: number }) => onProgress(percent);
      autoUpdater.on('download-progress', listener);
      try {
        await autoUpdater.downloadUpdate();
      } finally {
        autoUpdater.off('download-progress', listener);
      }
    },
    install: () => autoUpdater.quitAndInstall(true, true),
  };
}
