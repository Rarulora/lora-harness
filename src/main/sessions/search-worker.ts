import { createReadStream } from 'node:fs';
import { appendFile, mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { parentPort, workerData } from 'node:worker_threads';
import { fold } from '../../shared/text';
import type { SearchHit } from '../../shared/types';
import { eachLimited, isRecord, readJson } from '../util/fs';
import { locate, queryWords, searchableText, snippetAt } from './search-text';
import type { SearchFile, SearchRequest, SearchResponse } from './search';

/**
 * Transcripts can add up to gigabytes, almost none of it conversation. This worker keeps a small text copy of
 * each conversation in the app's own data folder and only reads what was added since the last time.
 */
const { directory } = workerData as { directory: string };
const statePath = join(directory, 'state.json');
const MAX_HITS = 200;
/** Characters. Conversations beyond this are read from the disk for every search. */
const MAX_CACHED = 48 * 1024 * 1024;
const FORGET_AFTER_MS = 3 * 60_000;
const BATCH = 24;

let offsets: Record<string, number> = {};
let files: SearchFile[] = [];
let updating: Promise<void> | null = null;
let again = false;
/** The search asked for last. Earlier ones stop, because nobody waits for them any more. */
let newest = 0;
/** Folded conversations, kept while somebody searches so that a new letter does not read every file again. */
const cache = new Map<string, string>();
let cachedLength = 0;
let forgetTimer: NodeJS.Timeout | null = null;

const textPath = (key: string) => join(directory, `${key.replace(':', '_')}.txt`);

function uncache(key: string): void {
  cachedLength -= cache.get(key)?.length ?? 0;
  cache.delete(key);
}

async function foldedText(key: string): Promise<string> {
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const size = offsets[key];
  const folded = fold(await readFile(textPath(key), 'utf8').catch(() => ''));
  // It may have grown during the read.
  if (size === offsets[key] && !cache.has(key) && cachedLength + folded.length <= MAX_CACHED) {
    cache.set(key, folded);
    cachedLength += folded.length;
  }
  return folded;
}

/** False while Claude Code is in the middle of writing the last line. */
async function endsWithNewline(path: string, size: number): Promise<boolean> {
  const file = await open(path, 'r');
  try {
    const last = Buffer.alloc(1);
    await file.read(last, 0, 1, size - 1);
    return last[0] === 0x0a;
  } finally {
    await file.close();
  }
}

async function updateFile({ key, path, size, modifiedAt }: SearchFile): Promise<boolean> {
  const known = offsets[key] ?? 0;
  if (known === size || size === 0) return false;
  if (Date.now() - modifiedAt < 10_000 && !(await endsWithNewline(path, size))) return false;
  const start = known < size ? known : 0;
  const output = textPath(key);
  if (start === 0) await writeFile(output, '');

  let batch: string[] = [];
  let length = 0;
  const flush = async () => {
    if (batch.length) await appendFile(output, `${batch.join('\n')}\n`);
    batch = [];
    length = 0;
  };
  const input = createReadStream(path, { start, end: size - 1, highWaterMark: 1024 * 1024 });
  for await (const raw of createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })) {
    const text = searchableText(raw);
    if (!text) continue;
    batch.push(text);
    length += text.length;
    if (length > 1024 * 1024) await flush();
  }
  await flush();
  offsets[key] = size;
  uncache(key);
  return true;
}

async function update(): Promise<void> {
  let dirty = 0;
  // Newest first, so recent sessions become searchable right away.
  for (const file of [...files].sort((a, b) => b.modifiedAt - a.modifiedAt)) {
    if (await updateFile(file).catch(() => false)) dirty++;
    if (dirty >= 25) {
      await writeFile(statePath, JSON.stringify(offsets));
      dirty = 0;
    }
  }
  const known = new Set(files.map((file) => file.key));
  for (const key of Object.keys(offsets)) {
    if (known.has(key)) continue;
    delete offsets[key];
    uncache(key);
    await rm(textPath(key), { force: true });
    dirty++;
  }
  if (dirty) await writeFile(statePath, JSON.stringify(offsets));
}

function scheduleUpdate(): void {
  if (updating) {
    again = true;
    return;
  }
  updating = update()
    .catch(() => undefined)
    .then(() => {
      updating = null;
      if (again) {
        again = false;
        scheduleUpdate();
      }
    });
}

async function search(id: number, query: string): Promise<SearchHit[]> {
  newest = id;
  if (forgetTimer) clearTimeout(forgetTimer);
  forgetTimer = setTimeout(() => {
    cache.clear();
    cachedLength = 0;
  }, FORGET_AFTER_MS);

  const words = queryWords(query);
  const hits: SearchHit[] = [];
  const newestFirst = [...files].sort((a, b) => b.modifiedAt - a.modifiedAt);
  for (let start = 0; start < newestFirst.length && hits.length < MAX_HITS; start += BATCH) {
    if (id !== newest) return [];
    const batch = newestFirst.slice(start, start + BATCH);
    const snippets = new Map<string, string>();
    await eachLimited(batch, BATCH, async ({ key }) => {
      const match = locate(await foldedText(key), words);
      if (!match) return;
      const snippet = snippetAt(await readFile(textPath(key), 'utf8').catch(() => ''), match);
      if (snippet) snippets.set(key, snippet);
    });
    for (const { key } of batch) if (snippets.has(key)) hits.push({ key, snippet: snippets.get(key)! });
  }
  return hits.slice(0, MAX_HITS);
}

const ready = mkdir(dirname(statePath), { recursive: true })
  .then(() => readJson(statePath))
  .then((saved) => {
    if (isRecord(saved)) offsets = saved as Record<string, number>;
  });

parentPort!.on('message', (request: SearchRequest) => {
  void ready.then(async () => {
    if (request.type === 'files') {
      files = request.files;
      scheduleUpdate();
      return;
    }
    const response: SearchResponse = { id: request.id, hits: await search(request.id, request.query) };
    parentPort!.postMessage(response);
  });
});