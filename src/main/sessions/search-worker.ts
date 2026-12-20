import { createReadStream } from 'node:fs';
import { appendFile, mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { parentPort, workerData } from 'node:worker_threads';
import type { SearchHit } from '../../shared/types';
import { isRecord, readJson } from '../util/fs';
import { findSnippet, searchableText } from './search-text';
import type { SearchFile, SearchRequest, SearchResponse } from './search';

/**
 * Transcripts can add up to gigabytes, almost none of it conversation. This worker keeps a small text copy of
 * each conversation in the app's own data folder and only reads what was added since the last time.
 */
const { directory } = workerData as { directory: string };
const statePath = join(directory, 'state.json');
const MAX_HITS = 200;

let offsets: Record<string, number> = {};
let files: SearchFile[] = [];
let updating: Promise<void> | null = null;
let again = false;

const textPath = (key: string) => join(directory, `${key.replace(':', '_')}.txt`);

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

async function search(query: string): Promise<SearchHit[]> {
  const hits: SearchHit[] = [];
  for (const { key } of [...files].sort((a, b) => b.modifiedAt - a.modifiedAt)) {
    const messages = await readFile(textPath(key), 'utf8').catch(() => '');
    const snippet = messages && findSnippet(messages, query);
    if (snippet) hits.push({ key, snippet });
    if (hits.length >= MAX_HITS) break;
  }
  return hits;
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
    const response: SearchResponse = { id: request.id, hits: await search(request.query) };
    parentPort!.postMessage(response);
  });
});
