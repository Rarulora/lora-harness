import { Worker } from 'node:worker_threads';
import type { SearchHit } from '../../shared/types';

export interface SearchFile {
  key: string;
  path: string;
  size: number;
  modifiedAt: number;
}

export type SearchRequest = { type: 'files'; files: SearchFile[] } | { type: 'query'; id: number; query: string } | { type: 'activity'; id: number };
export interface SearchResponse {
  id: number;
  hits?: SearchHit[];
  /** When the user wrote, by session key, and how many conversations are still to be read. */
  activity?: { times: Record<string, number[]>; pending: number };
}

/** Searches inside conversations on a worker thread. A crash there ends one search, not the search box. */
export class SessionSearch {
  private worker: Worker | null;
  private files: SearchFile[] = [];
  private stopped = false;
  private readonly waiting = new Map<number, (response: Partial<SearchResponse>) => void>();
  private nextId = 1;

  constructor(
    private readonly workerPath: string,
    private readonly directory: string,
  ) {
    this.worker = this.start();
  }

  private start(): Worker {
    const worker = new Worker(this.workerPath, { workerData: { directory: this.directory } });
    worker.on('message', (response: SearchResponse) => {
      this.waiting.get(response.id)?.(response);
      this.waiting.delete(response.id);
    });
    // Without a listener the error would end the app. The exit event follows it.
    worker.on('error', () => undefined);
    worker.on('exit', () => {
      this.worker = null;
      for (const resolve of this.waiting.values()) resolve({});
      this.waiting.clear();
    });
    worker.unref();
    return worker;
  }

  setFiles(files: SearchFile[]): void {
    this.files = files;
    this.post({ type: 'files', files });
  }

  /** Only the last query gets its hits. One that is still running when the next arrives ends without any. */
  async query(query: string): Promise<SearchHit[]> {
    return (await this.ask((id) => ({ type: 'query', id, query }))).hits ?? [];
  }

  /** When the user wrote in each conversation. The worker answers at once and goes on reading. */
  async activity(): Promise<NonNullable<SearchResponse['activity']>> {
    return (await this.ask((id) => ({ type: 'activity', id }))).activity ?? { times: {}, pending: 0 };
  }

  private ask(request: (id: number) => SearchRequest): Promise<Partial<SearchResponse>> {
    if (this.stopped) return Promise.resolve({});
    return new Promise((resolve) => {
      const id = this.nextId++;
      this.waiting.set(id, resolve);
      this.post(request(id));
    });
  }

  stop(): void {
    this.stopped = true;
    void this.worker?.terminate();
  }

  private post(request: SearchRequest): void {
    if (this.stopped) return;
    if (!this.worker) {
      this.worker = this.start();
      if (request.type !== 'files') this.worker.postMessage({ type: 'files', files: this.files } satisfies SearchRequest);
    }
    this.worker.postMessage(request);
  }
}
