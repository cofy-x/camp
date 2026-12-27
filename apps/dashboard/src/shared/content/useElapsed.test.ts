import { describe, expect, it } from 'vitest';
import { formatElapsed } from './useElapsed';

describe('formatElapsed', () => {
  it('clamps negative durations to 0s', () => {
    expect(formatElapsed(-5)).toBe('0s');
  });

  it('formats seconds, minutes and hours cleanly', () => {
    expect(formatElapsed(0)).toBe('0s');
    expect(formatElapsed(9.8)).toBe('9s');
    expect(formatElapsed(59)).toBe('59s');
    expect(formatElapsed(60)).toBe('1m 00s');
    expect(formatElapsed(65)).toBe('1m 05s');
    expect(formatElapsed(3599)).toBe('59m 59s');
    expect(formatElapsed(3600)).toBe('1h 0m');
    expect(formatElapsed(3725)).toBe('1h 2m');
  });
});
