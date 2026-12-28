import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PixelIcon } from './pixelIcons';
import type { IconName } from './types';

const allIcons: IconName[] = [
  'computer',
  'runner',
  'disk',
  'folder',
  'document',
  'checklist',
  'clipboard',
  'conversation',
  'room',
  'agent',
  'notes',
  'terminal',
  'trash',
  'settings',
  'appearance',
  'gallery',
  'image',
  'network',
  'info',
  'save',
];

describe('PixelIcon', () => {
  it('renders a 32x32 svg for every IconName', () => {
    for (const name of allIcons) {
      const html = renderToStaticMarkup(createElement(PixelIcon, { name }));
      expect(html).toContain('<svg');
      expect(html).toContain('viewBox="0 0 32 32"');
      expect(html).toContain('aria-hidden="true"');
      expect(html).toContain('shape-rendering="crispEdges"');
    }
  });

  it('uses distinct clipboard glyphs at 16px and 32px', () => {
    const small = renderToStaticMarkup(
      createElement(PixelIcon, { name: 'clipboard', size: 16 }),
    );
    const large = renderToStaticMarkup(
      createElement(PixelIcon, { name: 'clipboard', size: 32 }),
    );
    expect(small).toContain('transform="scale(2)"');
    expect(large).toContain('stroke-width="2"');
  });
});
