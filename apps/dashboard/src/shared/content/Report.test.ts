import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Report } from './Report';

describe('Report disclosure and previews', () => {
  it('renders short and medium replies inline without hiding them', () => {
    const medium = Array.from(
      { length: 14 },
      (_, index) => `Line ${index + 1}: rounding difference check complete.`,
    ).join('\n');
    expect(medium.length).toBeLessThan(1200);
    const html = renderToStaticMarkup(
      createElement(Report, {
        content: medium,
        kind: 'reply',
        stateKey: 'medium-reply',
      }),
    );
    expect(html).toContain('Line 14: rounding difference check complete.');
    expect(html).not.toContain('<details');
  });

  it('keeps a first-paragraph preview when a long reply is collapsed', () => {
    const long = [
      'Both pricing methods differ by one cent on this order.',
      ...Array.from(
        { length: 10 },
        (_, index) =>
          `Section ${index + 1}: ${'Detailed analysis sentence for verification. '.repeat(4)}`,
      ),
      'Final tail sentence stays inside the disclosure.',
    ].join('\n\n');
    const html = renderToStaticMarkup(
      createElement(Report, {
        content: long,
        kind: 'reply',
        stateKey: 'long-reply',
      }),
    );
    expect(html).toContain('<details');
    expect(html).toContain('Full reply');
    expect(html).toContain(
      'Both pricing methods differ by one cent on this order.',
    );
  });

  it('skips markdown headings when selecting a preview paragraph', () => {
    const long = [
      '# Analysis',
      'Summary paragraph shown before expanding.',
      ...Array.from({ length: 10 }, () => 'Extra details. '.repeat(12)),
    ].join('\n\n');
    const html = renderToStaticMarkup(
      createElement(Report, {
        content: long,
        kind: 'reply',
        stateKey: 'heading-reply',
      }),
    );
    expect(html).toContain('Summary paragraph shown before expanding.');
  });

  it('skips multiple headings and fenced code blocks for preview selection', () => {
    const long = [
      '# Title',
      '## Overview',
      '```ts\nconst previewSkip = true;\n```',
      'Actual lead sentence shown while collapsed.',
      ...Array.from({ length: 10 }, () => 'Extra details. '.repeat(12)),
    ].join('\n\n');
    const html = renderToStaticMarkup(
      createElement(Report, {
        content: long,
        kind: 'reply',
        stateKey: 'fenced-reply',
      }),
    );
    expect(html).toContain('Actual lead sentence shown while collapsed.');
    expect(html).not.toMatch(/<summary[\s\S]*previewSkip/);
  });
});
