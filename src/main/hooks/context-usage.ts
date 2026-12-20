import type { ContextUsage } from '../../shared/types';
import { isRecord } from '../util/fs';

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);

/**
 * The documented `context_window` object that Claude Code passes to a statusline command. Null before the
 * first response of a conversation and after /compact, when Claude Code does not know the new size yet.
 */
export function parseContextUsage(payload: unknown): ContextUsage | null {
  if (!isRecord(payload) || !isRecord(payload.context_window)) return null;
  const { current_usage: usage, context_window_size: size, used_percentage: used } = payload.context_window;
  if (!isRecord(usage)) return null;
  // Not total_input_tokens: older versions of Claude Code add up the whole session there.
  const tokens = count(usage.input_tokens) + count(usage.cache_creation_input_tokens) + count(usage.cache_read_input_tokens);
  if (!tokens) return null;
  const windowSize = count(size) || null;
  // Claude Code measures this against the point where it compacts by itself, so it can be more than tokens / windowSize.
  const percent = typeof used === 'number' && Number.isFinite(used) ? used : windowSize && (tokens / windowSize) * 100;
  return percent === null ? null : { usedPercent: Math.min(100, Math.max(0, percent)), tokens, windowSize };
}
