import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { protocol } from 'electron';
import { MEDIA_SCHEME } from '../../shared/media';
import type { MediaSource } from './resolver';

/** Has to run before the app is ready. */
export const allowMediaScheme = (): void =>
  protocol.registerSchemesAsPrivileged([{ scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true } }]);

/** Serves only what the resolver has found, by its id. */
export function serveMedia(find: (id: string) => MediaSource | null): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const media = find(request.url.split('/').at(-1) ?? '');
    if (!media) return new Response(null, { status: 404 });
    const headers = { 'Content-Type': media.type, 'X-Content-Type-Options': 'nosniff' };
    if (!('path' in media)) {
      const data = await media.read().catch(() => null);
      return data ? new Response(new Uint8Array(data), { headers }) : new Response(null, { status: 404 });
    }
    const { path, size } = media;
    if (!size) return new Response(null, { status: 404 });
    // A video can only be moved to another point when parts of it can be asked for.
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('Range') ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = Math.min(range?.[2] ? Number(range[2]) : size - 1, size - 1);
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    return new Response(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, {
      status: range ? 206 : 200,
      headers: {
        ...headers,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(end - start + 1),
        ...(range && { 'Content-Range': `bytes ${start}-${end}/${size}` }),
      },
    });
  });
}
