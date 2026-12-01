import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import platinum from '../packages/platinum/package.json' with { type: 'json' };
import { frontendDependencies } from './frontend-dependencies.mjs';

const graph = frontendDependencies();
const runtimeOwners = frontendDependencies({ owners: true, runtime: true });
const dashboard = 'apps/dashboard/src/';

function privatePlatinumImports() {
  const entries = new Set(
    Object.keys(platinum.exports).map((key) => platinum.name + key.slice(1)),
  );
  const violations = [];
  frontendDependencies({
    onImport(from, specifier, target) {
      if (!from.startsWith(dashboard)) return;
      const [path] = specifier.split(/[?#]/);
      const inPackage =
        path === platinum.name || path.startsWith(platinum.name + '/');
      if (
        (inPackage || target?.startsWith('packages/platinum/')) &&
        !entries.has(path)
      )
        violations.push(`${from} -> ${specifier}`);
    },
  });
  return violations;
}

test('Dashboard imports Platinum through its declared package exports', () => {
  assert.deepEqual(privatePlatinumImports(), []);
});

test('the Platinum boundary reports direct files and private package subpaths', (t) => {
  const file = dashboard + 'main.tsx';
  const privateImports = [
    '../../../packages/platinum/src/controls',
    '../../../packages/platinum/src/index',
    '../../../packages/platinum/src/typography.css?inline',
    '@cofy-x/camp-platinum/src/types',
  ];
  const source = [
    "import type { AppDefinition as App } from '@cofy-x/camp-platinum';",
    "import '@cofy-x/camp-platinum/styles.css';",
    `export { Button } from '${privateImports[0]}';`,
    `import('${privateImports[1]}');`,
    `import '${privateImports[2]}';`,
    `import type { AppDefinition } from '${privateImports[3]}';`,
  ].join('\n');
  const readFile = ts.sys.readFile;
  t.mock.method(ts.sys, 'readFile', (path, encoding) =>
    path.endsWith('/' + file) ? source : readFile(path, encoding),
  );
  assert.deepEqual(
    privatePlatinumImports().sort(),
    privateImports.map((specifier) => `${file} -> ${specifier}`).sort(),
  );
});

test('the runtime owner map preserves lazy views and excludes type-only edges', () => {
  const source = frontendDependencies({ owners: true });
  assert.ok(!runtimeOwners.get('team').includes('features/workspace'));
  // The registry's development gallery has only a literal lazy import.
  assert.ok(runtimeOwners.get('app').includes('features/gallery'));
  for (const [owner, imports] of runtimeOwners) {
    assert.ok(!imports.includes(owner));
    for (const imported of imports)
      assert.ok(source.get(owner).includes(imported));
  }
});

test('only reviewed runtime dependencies may participate in an owner cycle', () => {
  const reviewed = {
    automation: ['collaboration', 'github', 'workitems'],
    collaboration: ['automation', 'runners', 'workspace'],
    github: ['collaboration'],
    runners: ['workspace'],
    workitems: ['automation', 'collaboration', 'workspace'],
    workspace: ['automation', 'collaboration', 'runners'],
  };
  const remaining = new Set(
    Object.entries(reviewed).flatMap(([from, targets]) =>
      targets.map((to) => `features/${from} -> features/${to}`),
    ),
  );

  // Compute one return path per reachable owner so an unreviewed edge
  // reports the cycle it closes, including cycles within a reviewed group.
  for (const [start] of runtimeOwners) {
    const paths = new Map([[start, [start]]]);
    for (const [from, path] of paths) {
      for (const next of runtimeOwners.get(from)) {
        if (!paths.has(next)) paths.set(next, [...path, next]);
      }
    }
    for (const [from, path] of paths) {
      if (runtimeOwners.get(from).includes(start)) {
        assert.ok(
          remaining.delete(`${from} -> ${start}`),
          [from, ...path].join(' -> '),
        );
      }
    }
  }
  assert.deepEqual([...remaining], [], 'Remove retired cycle exceptions.');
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
      if (file.startsWith(dashboard + 'features/source-events/'))
        assert.ok(
          !target.startsWith(dashboard + 'features/') ||
            target.startsWith(dashboard + 'features/source-events/'),
          edge,
        );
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
