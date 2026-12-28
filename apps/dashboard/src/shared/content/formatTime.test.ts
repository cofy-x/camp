import { describe, expect, it } from 'vitest';
import { formatDueDate, formatShortStamp, formatTimestamp } from './formatTime';

describe('formatTime helpers', () => {
  it('returns fallback for empty or invalid timestamps', () => {
    expect(formatTimestamp(undefined, 'Not reported')).toBe('Not reported');
    expect(formatTimestamp('', 'Not reported')).toBe('Not reported');
    expect(formatTimestamp('not-a-date', 'Not reported')).toBe('Not reported');
    expect(formatTimestamp('2026-12-28T08:00:00Z')).not.toBe('');
  });

  it('formats same-day timestamps as 24h clock and earlier dates as month/day', () => {
    const now = new Date(2026, 11, 28, 15, 30);
    const sameDay = new Date(2026, 11, 28, 9, 5).toISOString();
    const otherDay = new Date(2026, 11, 20, 9, 5).toISOString();
    expect(formatShortStamp(sameDay, now)).toBe('09:05');
    expect(formatShortStamp(otherDay, now)).toBe('Dec 20');
  });

  it('formats date-only and timestamp due dates', () => {
    expect(formatDueDate('')).toBe('');
    expect(formatDueDate('2026-12-31')).toBe('Due 2026-12-31');
    expect(formatDueDate('2026-12-31T12:00:00Z')).toMatch(/^Due /);
  });
});
