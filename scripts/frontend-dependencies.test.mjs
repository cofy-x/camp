import assert from 'node:assert/strict';
import test from 'node:test';
import { frontendDependencies } from './frontend-dependencies.mjs';

const graph = frontendDependencies();
const dashboard = 'apps/dashboard/src/';

test('the runtime owner map preserves lazy views and excludes type-only edges', () => {
  const source = frontendDependencies({ owners: true });
  const runtime = frontendDependencies({ owners: true, runtime: true });
  assert.ok(!runtime.get('team').includes('features/workspace'));
  // The registry's development gallery has only a literal lazy import.
  assert.ok(runtime.get('app').includes('features/gallery'));
  for (const [owner, imports] of runtime) {
    assert.ok(!imports.includes(owner));
    for (const imported of imports)
      assert.ok(source.get(owner).includes(imported));
  }
});

test('the production browser source graph has no import cycles', () => {
  const visited = new Set();
  const active = new Set();
  const chain = [];

  function visit(file) {
    if (active.has(file))
      assert.fail([...chain.slice(chain.indexOf(file)), file].join(' -> '));
    if (visited.has(file)) return;
    active.add(file);
    chain.push(file);
    for (const target of graph.get(file)) visit(target);
    chain.pop();
    active.delete(file);
    visited.add(file);
  }

  for (const file of graph.keys()) visit(file);
});

test('shared Dashboard modules, the desktop package and feature startup dependencies follow their owners', () => {
  // Check both the host registry (including its lazy imports) and workspace package resolution.
  const registry = graph.get(dashboard + 'app/registry.ts');
  assert.ok(registry.some((path) => path.startsWith(dashboard + 'features/')));
  assert.ok(registry.includes('packages/platinum/src/index.ts'));
  for (const [file, imports] of graph) {
    for (const target of imports) {
      const edge = `${file} -> ${target}`;
      if (file.startsWith('packages/platinum/'))
        assert.ok(!target.startsWith(dashboard), edge);
      if (file.startsWith(dashboard + 'features/reviews/'))
        assert.ok(!target.startsWith(dashboard + 'features/workspace/'), edge);
      if (file === dashboard + 'team/AuthGate.tsx')
        assert.ok(!target.startsWith(dashboard + 'features/'), edge);
      if (file.startsWith(dashboard + 'features/')) {
        assert.ok(
          !/apps\/dashboard\/src\/(main\.tsx|app\/(registry|App|useBootstrap)\.tsx?)$/.test(
            target,
          ),
          edge,
        );
      }
      if (
        file ===
        dashboard + 'features/github-delivery/GitHubDeliveryStatus.tsx'
      )
        assert.ok(!target.startsWith(dashboard + 'features/workitems/'), edge);
      if (
        file.startsWith(dashboard + 'shared/') &&
        target.startsWith(dashboard)
      )
        assert.ok(target.startsWith(dashboard + 'shared/'), edge);
    }
  }
});
