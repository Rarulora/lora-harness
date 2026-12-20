import { Worker } from 'node:worker_threads';
import type { SearchHit } from '../../shared/types';

export interface SearchFile {
  key: string;
  path: string;
  size: number;
  modifiedAt: number;
}

export type SearchRequest = { type: 'files'; files: SearchFile[] } | { type: 'query'; id: number; query: string };
export interface SearchResponse {
  id: number;
  hits: SearchHit[];
}

/** Searches inside conversations on a worker thread. A crash there ends one search, not the search box. */
export class SessionSearch {
  private worker: Worker | null;
  private files: SearchFile[] = [];
  private stopped = false;
  private readonly waiting = new Map<number, (hits: SearchHit[]) => void>();
  private nextId = 1;

  constructor(
    private readonly workerPath: string,
    private readonly directory: string,
  ) {
    this.worker = this.start();
  }

  private start(): Worker {
    const worker = new Worker(this.workerPath, { workerData: { directory: this.directory } });
    worker.on('message', ({ id, hits }: SearchResponse) => {
      this.waiting.get(id)?.(hits);
      this.waiting.delete(id);
    });
    // Without a listener the error would end the app. The exit event follows it.
    worker.on('error', () => undefined);
    worker.on('exit', () => {
      this.worker = null;
      for (const resolve of this.waiting.values()) resolve([]);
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
  query(query: string): Promise<SearchHit[]> {
    if (this.stopped) return Promise.resolve([]);
    return new Promise((resolve) => {
      const id = this.nextId++;
      this.waiting.set(id, resolve);
      this.post({ type: 'query', id, query });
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
