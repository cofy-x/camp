import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { classifyChanges } from './change-policy.mjs';

function checkInputs(files, group) {
  const missed = [...files].filter(
    (file) => !classifyChanges([{ status: 'M', paths: [file] }]).checks[group],
  );
  assert.deepEqual(
    missed,
    [],
    `These inputs skip their ${group} qualification`,
  );
}

test('Darwin Runner and sandbox helper dependencies select native qualification', () => {
  const prefix = 'github.com/cofy-x/camp/';
  const output = execFileSync(
    process.env.GO || 'go',
    [
      'list',
      '-deps',
      '-f',
      '{{.ImportPath}} {{join .GoFiles " "}} {{join .CgoFiles " "}}',
      './apps/server/internal/daemon',
      './apps/server/cmd/camp-sandbox',
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        GOOS: 'darwin',
        GOARCH: 'arm64',
        CGO_ENABLED: '1',
      },
    },
  );
  const files = [];
  for (const line of output
    .split('\n')
    .filter((line) => line.startsWith(prefix))) {
    const [directory, ...sources] = line
      .slice(prefix.length)
      .trim()
      .split(/\s+/);
    for (const source of sources) files.push(`${directory}/${source}`);
  }
  assert.ok(files.length > 0);
  // The packaged Runner starts at the same main function as the Server.
  checkInputs(['apps/server/cmd/server/main.go', ...files], 'native');
});

for (const [group, workflow] of [
  ['native', 'native-mac'],
  ['checkpoint', 'checkpoint-proof'],
]) {
  test(`${group} qualification covers its scripts and their local imports`, async () => {
    const source = await readFile(`.github/workflows/${workflow}.yml`, 'utf8');
    const files = new Set(
      [...source.matchAll(/\bnode ((?:scripts|tools)\/[\w./-]+\.mjs)\b/g)].map(
        (match) => match[1],
      ),
    );
    assert.ok(files.size > 0);
    if (group === 'native') {
      // make build invokes the production script. The package checker starts
      // the smoke harness in a child Node process.
      const manifest = JSON.parse(await readFile('package.json', 'utf8'));
      const build = /^node (scripts\/[\w./-]+\.mjs)$/.exec(
        manifest.scripts['build:production'],
      );
      assert.ok(
        build,
        'Resolve the production build entry before classifying it.',
      );
      files.add(build[1]);
      files.add('scripts/smoke-bundle.mjs');
    }
    for (const file of files) {
      if (!file.endsWith('.mjs')) continue;
      const script = await readFile(file, 'utf8');
      for (const { fileName } of ts.preProcessFile(script, true, true)
        .importedFiles) {
        if (fileName.startsWith('.'))
          files.add(path.posix.join(path.posix.dirname(file), fileName));
      }
    }
    checkInputs(files, group);
  });
}
