import { describe, expect, it } from 'vitest';
import { parseContextUsage } from '../src/main/hooks/context-usage';

const usage = { input_tokens: 2_000, output_tokens: 900, cache_creation_input_tokens: 10_000, cache_read_input_tokens: 72_000 };
const payload = (context: object) => ({ context_window: { context_window_size: 200_000, used_percentage: 42, current_usage: usage, ...context } });

describe('reading the context window', () => {
  it('counts what was sent, cached or not, and keeps the percentage Claude Code reports', () => {
    expect(parseContextUsage(payload({}))).toEqual({ usedPercent: 42, tokens: 84_000, windowSize: 200_000 });
    // Measured against the auto-compact point, which comes before the end of the window.
    expect(parseContextUsage(payload({ used_percentage: 51 }))?.usedPercent).toBe(51);
  });

  it('works the percentage out only when it is missing', () => {
    expect(parseContextUsage(payload({ used_percentage: null }))?.usedPercent).toBe(42);
    expect(parseContextUsage(payload({ used_percentage: null, context_window_size: null }))).toBeNull();
  });

  it('is unknown before the first response and after /compact', () => {
    expect(parseContextUsage({ session_id: 'x' })).toBeNull();
    expect(parseContextUsage(payload({ current_usage: null }))).toBeNull();
    expect(parseContextUsage(payload({ used_percentage: 0, current_usage: { input_tokens: 0, cache_read_input_tokens: 0 } }))).toBeNull();
  });
});
