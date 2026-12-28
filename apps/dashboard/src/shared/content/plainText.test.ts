import { describe, expect, it } from 'vitest';
import { stripMarkdownForGoal } from './plainText';

describe('stripMarkdownForGoal', () => {
  it('removes common markdown formatting while preserving readable text', () => {
    const input = [
      '# Fix checkout rounding',
      '> Reported in [ticket 42](https://example.com/42)',
      '',
      '',
      '',
      'Handle **per-order** _discount_ and `round_half_up` with *tests*.',
    ].join('\n');
    expect(stripMarkdownForGoal(input)).toBe(
      [
        'Fix checkout rounding',
        'Reported in ticket 42',
        '',
        'Handle per-order discount and round_half_up with tests.',
      ].join('\n'),
    );
  });
});
