import { isRecord } from '../util/fs';

/** The part of a tool call that tells what it is about: its command, file or address. */
export function toolDetail(input: unknown, limit: number): string {
  if (!isRecord(input)) return '';
  const known = ['command', 'file_path', 'notebook_path', 'url', 'pattern', 'path', 'description'].map((name) => input[name]);
  const first = known.find((value): value is string => typeof value === 'string' && value.trim() !== '');
  return (first ?? (Object.keys(input).length ? JSON.stringify(input) : '')).slice(0, limit);
}
