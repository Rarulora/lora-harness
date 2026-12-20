import type { UpdateView } from '../shared/types';

/** Where new versions come from. The packaged app uses electron-updater, tests use their own. */
export interface UpdateFeed {
  /** The newer version, or null when this one is the newest. */
  check(): Promise<string | null>;
  download(onProgress: (percent: number) => void): Promise<void>;
  /** Closes the app, installs the downloaded version and starts it. */
  install(): void;
}

const CHECK_EVERY_MS = 4 * 60 * 60_000;
const idle: UpdateView = { status: 'idle', version: null, percent: 0, error: null };
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error)).split('\n')[0]!.slice(0, 160);

/** Looks for new versions and downloads one when the user asks for it. Nothing is installed without a click. */
export class Updates {
  private state = idle;
  private timer: NodeJS.Timeout | null = null;

  /** `feed` is null when the app runs from its source folder. */
  constructor(
    private readonly feed: UpdateFeed | null,
    private readonly automatic: () => boolean,
    private readonly onChange: () => void,
  ) {}

  get view(): UpdateView {
    return this.state;
  }

  start(): void {
    const run = () => {
      if (this.feed && this.automatic()) void this.check(false);
    };
    run();
    this.timer = setInterval(run, CHECK_EVERY_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** A check that the user did not ask for fails silently, for example without a connection. */
  async check(asked: boolean): Promise<UpdateView> {
    if (['checking', 'downloading', 'installing'].includes(this.state.status)) return this.state;
    if (!this.feed) return this.set({ ...idle, status: 'unsupported' });
    const before = this.state;
    this.set({ ...idle, status: 'checking' });
    try {
      const version = await this.feed.check();
      return this.set({ ...idle, status: version ? 'available' : 'current', version });
    } catch (error) {
      return this.set(asked ? { ...idle, status: 'failed', error: reason(error) } : before);
    }
  }

  /** Resolves with true when the new version can be installed. */
  async download(): Promise<boolean> {
    const { status, version } = this.state;
    if (!this.feed || !version || !['available', 'failed'].includes(status)) return false;
    this.set({ ...idle, status: 'downloading', version });
    try {
      await this.feed.download((percent) => {
        const whole = Math.floor(percent);
        if (this.state.status === 'downloading' && whole !== this.state.percent) this.set({ ...this.state, percent: whole });
      });
      return true;
    } catch (error) {
      this.set({ ...idle, status: 'failed', version, error: reason(error) });
      return false;
    }
  }

  install(): void {
    this.set({ ...this.state, status: 'installing', percent: 100 });
    try {
      this.feed?.install();
    } catch (error) {
      this.set({ ...idle, status: 'failed', version: this.state.version, error: reason(error) });
    }
  }

  /** The user decided to keep working. The download is kept for the next click. */
  postpone(): void {
    this.set({ ...idle, status: 'available', version: this.state.version });
  }

  private set(state: UpdateView): UpdateView {
    this.state = state;
    this.onChange();
    return state;
  }
}
