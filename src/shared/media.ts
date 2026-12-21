/** Pictures and videos that the terminal mentions: which formats there are and how to find them in text. */

export type MediaKind = 'image' | 'video';

export interface MediaRef {
  /** Which of the candidates it was. */
  candidate: number;
  id: string;
  /** Address the window can show. It names no path, so the page can only load what was found for it. */
  url: string;
  kind: MediaKind;
  name: string;
  /** Null for a picture that exists only inside the conversation. */
  path: string | null;
  size: number;
}

export const MEDIA_SCHEME = 'lora-media';

const TYPES: Record<string, string> = {
  png: 'image/png',
  apng: 'image/apng',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  ogv: 'video/ogg',
  avi: 'video/x-msvideo',
};

export const MEDIA_EXTENSIONS = Object.keys(TYPES).join('|');

export const mediaType = (path: string): string | null => TYPES[/\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''] ?? null;

/** "[Image #2]", which Claude Code writes in the place of a pasted picture. */
export const PASTED = /^\[Image #(\d+)\]$/;

/** A part of a line that may name a picture or a video. Only the disk can tell where a name with spaces begins. */
export interface Mention {
  end: number;
  /** The longest first. */
  candidates: { start: number; text: string }[];
}

const MENTION = new RegExp(String.raw`\[Image #\d+\]|\.(?:${MEDIA_EXTENSIONS})(?!\w|\.\w)`, 'gi');
/** Characters that no Windows file name has, and the lines of tables and frames. */
const NEVER_IN_PATH = /[<>"|?*`─-╿]/g;
const DRIVE = /(?:file:\/{2,3})?(?<![a-z])[a-z]:[\\/]/gi;
const MAX_LENGTH = 400;
const MAX_CANDIDATES = 8;

export function findMentions(text: string): Mention[] {
  const mentions: Mention[] = [];
  let from = 0;
  for (const match of text.matchAll(MENTION)) {
    const end = match.index + match[0].length;
    const before = Math.max(from, end - MAX_LENGTH);
    from = end;
    if (match[0].startsWith('[')) {
      mentions.push({ end, candidates: [{ start: match.index, text: match[0] }] });
      continue;
    }
    const cut = [...text.slice(before, end).matchAll(NEVER_IN_PATH)].at(-1);
    const low = cut ? before + cut.index + 1 : before;
    const segment = text.slice(low, end);
    // A web address opens in the browser. Loading it for a preview would tell its server about it.
    if (/https?:\/\/\S*$/i.test(segment)) continue;
    const words = [0, ...[...segment.matchAll(/[\s([{'=,:;]+/g)].map(({ index, 0: gap }) => index + gap.length)];
    const starts = new Set(words.slice(-MAX_CANDIDATES));
    const drive = [...segment.matchAll(DRIVE)].at(-1);
    if (drive) starts.add(drive.index);
    const candidates = [...starts]
      .sort((a, b) => a - b)
      .map((start) => ({ start: low + start, text: segment.slice(start) }))
      .filter((candidate) => !/^\s|^\.\w+$/.test(candidate.text));
    if (candidates.length) mentions.push({ end, candidates });
  }
  return mentions;
}
