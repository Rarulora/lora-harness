import { randomBytes } from 'node:crypto';
import { type IncomingMessage, type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { isRecord } from '../util/fs';

const MAX_BODY = 8 * 1024 * 1024;

export interface HookHandlers {
  onHook(tabId: string, event: Record<string, unknown>): void;
  /** Returns the text to show in the session's status line. */
  onStatusline(tabId: string, payload: Record<string, unknown>, raw: string): Promise<string>;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    length += chunk.length;
    if (length > MAX_BODY) throw new Error('body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Receives hook and statusline calls from the sessions this app started. Loopback only, with a secret in the path. */
export class HookServer {
  private readonly secret = randomBytes(24).toString('hex');
  private server: Server | null = null;

  constructor(private readonly handlers: HookHandlers) {}

  async start(): Promise<void> {
    const server = createServer((request, response) => {
      void this.handle(request)
        .catch(() => ({ status: 400, type: 'text/plain', body: '' }))
        .then(({ status, type, body }) => {
          response.writeHead(status, { 'content-type': type });
          response.end(body);
        });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    this.server = server;
  }

  get baseUrl(): string {
    const { port } = this.server!.address() as AddressInfo;
    return `http://127.0.0.1:${port}/${this.secret}`;
  }

  stop(): void {
    this.server?.close();
    this.server?.closeAllConnections();
  }

  private async handle(request: IncomingMessage): Promise<{ status: number; type: string; body: string }> {
    const [secret, kind, tabId] = (request.url ?? '').split('/').slice(1);
    if (request.method !== 'POST' || secret !== this.secret || !tabId) return { status: 404, type: 'text/plain', body: '' };

    const raw = await readBody(request);
    const payload: unknown = JSON.parse(raw);
    if (!isRecord(payload)) return { status: 400, type: 'text/plain', body: '' };

    if (kind === 'hook') {
      this.handlers.onHook(tabId, payload);
      return { status: 200, type: 'application/json', body: '{}' };
    }
    if (kind === 'statusline') {
      return { status: 200, type: 'text/plain; charset=utf-8', body: await this.handlers.onStatusline(tabId, payload, raw) };
    }
    return { status: 404, type: 'text/plain', body: '' };
  }
}
