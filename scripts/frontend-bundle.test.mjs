import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { build, normalizePath } from 'vite';

const dashboard = resolve(import.meta.dirname, '../apps/dashboard');
const html = normalizePath(resolve(dashboard, 'index.html'));
const shell = normalizePath(resolve(dashboard, 'src/app/App.tsx'));
const work = normalizePath(resolve(dashboard, 'src/features/workitems')) + '/';
const markdown = normalizePath(
  resolve(dashboard, 'src/shared/content/MarkdownContent.tsx'),
);

function staticImports(chunk, byName) {
  const imports = new Set(chunk.imports);
  for (const file of imports) {
    for (const next of byName.get(file)?.imports ?? []) imports.add(next);
  }
  return imports;
}

async function buildRelease(plugins = []) {
  const { output } = await build({
    root: dashboard,
    logLevel: 'silent',
    build: { write: false },
    plugins,
  });
  const chunks = output.filter((asset) => asset.type === 'chunk');
  const entry = chunks.find(
    (chunk) => chunk.isEntry && chunk.facadeModuleId === html,
  );
  const renderer = chunks.find((chunk) => chunk.moduleIds.includes(markdown));
  assert.ok(entry, 'The production build must have the Dashboard HTML entry');
  assert.ok(renderer, 'The Dashboard build must include MarkdownContent');
  assert.notEqual(
    renderer.fileName,
    entry.fileName,
    'Markdown must have an independent cache entry',
  );

  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const startup = staticImports(entry, byName);
  startup.add(entry.fileName);
  for (const chunk of chunks) {
    if (!startup.has(chunk.fileName)) continue;
    for (const id of chunk.moduleIds) {
      if (id.startsWith(work))
        assert.ok(
          id !== work + 'Work.tsx' && !id.endsWith('.css'),
          `The initial Room must keep the Work view and its styles on demand: ${id}`,
        );
    }
  }
  assert.ok(
    startup.has(renderer.fileName),
    'The initial Room must have a synchronous Markdown renderer',
  );
  const rendererImports = staticImports(renderer, byName);
  assert.ok(
    !rendererImports.has(renderer.fileName),
    'Markdown bundles must have acyclic static imports',
  );
  return {
    entry: entry.fileName,
    markdownAssets: [renderer.fileName, ...rendererImports].sort(),
  };
}

test('a shell update reuses Markdown and keeps the Work view and styles on demand', async () => {
  const before = await buildRelease();
  const after = await buildRelease([
    {
      name: 'change-shell-title',
      transform(source, id) {
        if (id === shell) return source + '\ndocument.title += " (updated)";';
      },
    },
  ]);
  assert.notEqual(after.entry, before.entry);
  assert.deepEqual(after.markdownAssets, before.markdownAssets);
});
