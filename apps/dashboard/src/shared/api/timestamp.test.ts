import { expect, it } from 'vitest';
import { compareServerTimestamps } from './timestamp';

it('orders instants across seconds, zone offsets and variable fractional precision', () => {
  const times = [
    '2026-10-28T10:00:00Z',
    '2026-10-28T10:00:00.000000001Z',
    '2026-10-28T10:00:00.1Z',
    '2026-10-28T10:00:00.100000001Z',
    '2026-10-28T11:00:01+01:00',
  ];
  for (const [index, time] of times.entries()) {
    for (const [otherIndex, other] of times.entries()) {
      expect(Math.sign(compareServerTimestamps(time, other))).toBe(
        Math.sign(index - otherIndex),
      );
    }
  }
  expect(
    compareServerTimestamps(times[2], '2026-10-28T05:00:00.100000-05:00'),
  ).toBe(0);
  expect(compareServerTimestamps(times[0], '2026-10-28T10:00:00.000Z')).toBe(0);
});
