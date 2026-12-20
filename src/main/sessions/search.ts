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

/** Searches inside conversations on a worker thread. */
export class SessionSearch {
  private readonly worker: Worker;
  private readonly waiting = new Map<number, (hits: SearchHit[]) => void>();
  private nextId = 1;

  constructor(workerPath: string, directory: string) {
    this.worker = new Worker(workerPath, { workerData: { directory } });
    this.worker.on('message', ({ id, hits }: SearchResponse) => {
      this.waiting.get(id)?.(hits);
      this.waiting.delete(id);
    });
    this.worker.on('error', () => {
      for (const resolve of this.waiting.values()) resolve([]);
      this.waiting.clear();
    });
    this.worker.unref();
  }

  setFiles(files: SearchFile[]): void {
    this.post({ type: 'files', files });
  }

  query(query: string): Promise<SearchHit[]> {
    return new Promise((resolve) => {
      const id = this.nextId++;
      this.waiting.set(id, resolve);
      this.post({ type: 'query', id, query });
    });
  }

  stop(): void {
    void this.worker.terminate();
  }

  private post(request: SearchRequest): void {
    this.worker.postMessage(request);
  }
}
