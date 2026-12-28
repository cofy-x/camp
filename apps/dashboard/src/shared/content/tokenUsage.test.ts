import { describe, expect, it } from 'vitest';
import { formatTokenCount, formatTokenUsage } from './tokenUsage';

describe('tokenUsage formatting', () => {
  it('formats small, thousand and million counts cleanly', () => {
    expect(formatTokenCount(-10)).toBe('0');
    expect(formatTokenCount(0)).toBe('0');
    expect(formatTokenCount(620)).toBe('620');
    expect(formatTokenCount(1000)).toBe('1k');
    expect(formatTokenCount(3420)).toBe('3.4k');
    expect(formatTokenCount(999_949)).toBe('999.9k');
    expect(formatTokenCount(999_950)).toBe('1M');
    expect(formatTokenCount(999_999)).toBe('1M');
    expect(formatTokenCount(1_250_000)).toBe('1.3M');
    expect(formatTokenCount(2_000_000)).toBe('2M');
  });

  it('returns empty string for absent or zero usage', () => {
    expect(formatTokenUsage(undefined)).toBe('');
    expect(formatTokenUsage(null)).toBe('');
    expect(formatTokenUsage({})).toBe('');
    expect(formatTokenUsage({ inputTokens: 0, outputTokens: 0 })).toBe('');
  });

  it('formats input, output and optional cached tokens', () => {
    expect(formatTokenUsage({ inputTokens: 3420, outputTokens: 620 })).toBe(
      '3.4k in · 620 out',
    );
    expect(
      formatTokenUsage({
        inputTokens: 1200,
        outputTokens: 350,
        cacheReadTokens: 1800,
      }),
    ).toBe('1.2k in · 350 out · 1.8k cached');
  });
});
