import { createHash } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { MEDIA_SCHEME, type MediaRef, PASTED, mediaType } from '../../shared/media';
import { isDirectory } from '../util/fs';
import { TranscriptMedia } from './transcript-media';

/** The session whose terminal mentions a file. */
export interface MediaContext {
  cwd: string;
  sessionId: string | null;
  configDir: string;
  transcript: string | null;
}

export type MediaSource = { type: string } & ({ path: string; size: number } | { read: () => Promise<Buffer | null> });
type Found = Omit<MediaRef, 'candidate' | 'url' | 'id'> & { key: string; source: MediaSource };
type FoundFile = Found & { modifiedAt: number };

const MAX_KNOWN = 300;
const MAX_TRANSCRIPTS = 20;
const MAX_SAME_NAME = 50;
const SEARCH_MS = 700;
const SEARCH_AGAIN_MS = 15_000;
const SKIPPED = new Set(['.git', 'node_modules']);
/** Folder levels between Claude Code's folder for temporary files and that of a session. It changes between versions. */
const TEMP_LEVELS = 3;

/** Forward slashes and no network paths: opening \\server\file would send the user's Windows login to that server. */
function plainPath(text: string, home: string): string | null {
  let path = text.trim().replace(/\\/g, '/');
  if (/^file:/i.test(path)) {
    path = path.replace(/^file:\/{2,3}(?=[a-z]:)/i, '');
    try {
      path = decodeURIComponent(path);
    } catch {
      // A name with a real percent sign.
    }
  }
  path = path.replace(/^~(?=\/)/, () => home.replace(/\\/g, '/')).replace(/^\/([a-z])\//i, '$1:/');
  return !path || path.startsWith('//') || /^file:/i.test(path) || path.includes('\0') ? null : path;
}

/** True when `end` is the last part of `path`, from the start of a name on. A leading "…" stands for what was cut off. */
function endsWith(path: string, end: string): boolean {
  const clean = (text: string) => `/${text.replace(/\\/g, '/').replace(/^(?:…|\.{1,3}(?=\/))\/?/, '').toLowerCase()}`;
  return clean(path).endsWith(clean(end));
}

const newest = (files: (FoundFile | null)[]): FoundFile | null =>
  files.filter((file) => file !== null).sort((a, b) => b.modifiedAt - a.modifiedAt)[0] ?? null;

/**
 * Finds the picture or video behind a piece of terminal text. Projects and versions of Claude Code keep their files in
 * different places, so nothing here depends on one folder: the text, the conversation and the project are asked in turn.
 */
export class MediaResolver {
  private readonly known = new Map<string, MediaSource>();
  private readonly transcripts = new Map<string, TranscriptMedia>();
  private readonly pictureFolders = new Map<string, string>();
  private readonly projects = new Map<string, { at: number; files: Promise<Map<string, string[]>> }>();

  constructor(private readonly home: string) {}

  source(id: string): MediaSource | null {
    return this.known.get(id) ?? null;
  }

  async resolve(context: MediaContext, candidates: string[]): Promise<MediaRef | null> {
    const pasteId = PASTED.exec(candidates[0] ?? '')?.[1];
    if (pasteId) return this.remember(await this.pasted(context, Number(pasteId)), 0);

    const paths = candidates.map((text) => plainPath(text, this.home));
    const first = async (find: (path: string) => Promise<Found | null>): Promise<MediaRef | null> => {
      for (const [index, path] of paths.entries()) {
        const found = path && (await find(path));
        if (found) return this.remember(found, index);
      }
      return null;
    };
    const exact = await first((path) => this.fileAt(resolve(context.cwd, path)));
    if (exact) return exact;
    const transcript = await this.transcript(context);
    const mentioned = transcript && (await first((path) => this.fromTranscript(context, transcript, path)));
    if (mentioned) return mentioned;
    const files = await this.filesIn(context.cwd);
    return first(async (path) => {
      if (isAbsolute(path)) return null;
      const matches = (files.get(basename(path).toLowerCase()) ?? []).filter((file) => endsWith(file, path));
      return newest(await Promise.all(matches.slice(0, MAX_SAME_NAME).map((file) => this.fileAt(file))));
    });
  }

  private remember(found: Found | null, candidate: number): MediaRef | null {
    if (!found) return null;
    const { key, source, kind, name, path, size } = found;
    const id = createHash('sha256').update(key).digest('hex').slice(0, 32);
    this.known.delete(id);
    this.known.set(id, source);
    if (this.known.size > MAX_KNOWN) this.known.delete(this.known.keys().next().value!);
    return { candidate, id, url: `${MEDIA_SCHEME}://media/${id}`, kind, name, path, size };
  }

  private async fileAt(path: string): Promise<FoundFile | null> {
    const type = mediaType(path);
    const info = type && (await stat(path).catch(() => null));
    if (!info || !info.isFile()) return null;
    return {
      key: `${path}|${info.mtimeMs}|${info.size}`,
      source: { type, path, size: info.size },
      kind: type.startsWith('video/') ? 'video' : 'image',
      name: basename(path),
      path,
      size: info.size,
      modifiedAt: info.mtimeMs,
    };
  }

  private async transcript({ transcript: path }: MediaContext): Promise<TranscriptMedia | null> {
    if (!path) return null;
    const media = this.transcripts.get(path) ?? new TranscriptMedia(path);
    this.transcripts.delete(path);
    this.transcripts.set(path, media);
    if (this.transcripts.size > MAX_TRANSCRIPTS) this.transcripts.delete(this.transcripts.keys().next().value!);
    await media.update();
    return media;
  }

  /** The terminal may show only the end of a path that the conversation has in full. */
  private async fromTranscript({ cwd }: MediaContext, transcript: TranscriptMedia, path: string): Promise<Found | null> {
    for (const mentioned of transcript.pathsOf(basename(path)).slice(0, MAX_SAME_NAME)) {
      const full = plainPath(mentioned, this.home);
      if (!full || (!endsWith(full, path) && !endsWith(path, full))) continue;
      // The same name may have been written relative to any folder the conversation was in.
      for (const folder of isAbsolute(full) ? [cwd] : [cwd, ...transcript.folders]) {
        for (const relative of new Set([full, path])) {
          const found = await this.fileAt(resolve(folder, relative));
          if (found) return found;
        }
      }
    }
    return null;
  }

  /** Every picture and video in the project by file name, as far as it can be read in a short time. */
  private filesIn(cwd: string): Promise<Map<string, string[]>> {
    const known = this.projects.get(cwd);
    if (known && Date.now() - known.at < SEARCH_AGAIN_MS) return known.files;
    const files = (async () => {
      const found = new Map<string, string[]>();
      const until = Date.now() + SEARCH_MS;
      const folders = [cwd];
      // Nearest folders first, because the list grows at its end.
      for (let next = 0; next < folders.length && Date.now() < until; next++) {
        const folder = folders[next]!;
        for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
          const path = join(folder, entry.name);
          if (entry.isDirectory()) {
            if (!SKIPPED.has(entry.name)) folders.push(path);
          } else if (mediaType(entry.name)) {
            const name = entry.name.toLowerCase();
            const same = found.get(name);
            if (same) same.push(path);
            else found.set(name, [path]);
          }
        }
      }
      return found;
    })();
    this.projects.set(cwd, { at: Date.now(), files });
    return files;
  }

  private async pasted(context: MediaContext, pasteId: number): Promise<Found | null> {
    const name = `Image #${pasteId}`;
    // The file is there from the moment of pasting. The conversation has the picture only once it was sent.
    const folder = await this.pictureFolder(context);
    const files = folder ? await readdir(folder).catch(() => []) : [];
    const copies = files.filter((file) => file.replace(/\.\w+$/, '') === String(pasteId));
    const copy = newest(await Promise.all(copies.map((file) => this.fileAt(join(folder!, file)))));
    if (copy) return { ...copy, name };

    const transcript = await this.transcript(context);
    const picture = await transcript?.picture(pasteId).catch(() => null);
    if (!transcript || !picture?.type.startsWith('image/')) return null;
    const hash = createHash('sha256').update(picture.data).digest('hex');
    return {
      key: `${context.transcript}|${pasteId}|${hash}`,
      source: { type: picture.type, read: async () => (await transcript.picture(pasteId))?.data ?? null },
      kind: 'image',
      name,
      path: null,
      size: picture.data.length,
    };
  }

  /** Where Claude Code puts the pictures pasted into a session. Only the session's own id in the path is certain. */
  private async pictureFolder({ sessionId, configDir }: MediaContext): Promise<string | null> {
    if (!sessionId) return null;
    const known = this.pictureFolders.get(sessionId);
    if (known && (await isDirectory(known))) return known;
    let folders = [join(configDir, 'image-cache'), join(process.env.CLAUDE_CODE_TMPDIR ?? tmpdir(), 'claude')];
    for (let level = 0; level < TEMP_LEVELS; level++) {
      const paths = folders.flatMap((folder) => [join(folder, sessionId, 'images'), ...(level ? [] : [join(folder, sessionId)])]);
      const exists = await Promise.all(paths.map(isDirectory));
      const path = paths.find((_, index) => exists[index]);
      if (path) {
        this.pictureFolders.set(sessionId, path);
        return path;
      }
      const inside = folders.map(async (folder) =>
        (await readdir(folder, { withFileTypes: true }).catch(() => []))
          .filter((entry) => entry.isDirectory())
          .map((entry) => join(folder, entry.name)),
      );
      folders = (await Promise.all(inside)).flat();
    }
    return null;
  }
}
