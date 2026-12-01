import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

const internal = 'github.com/cofy-x/camp/apps/server/internal/';
const boundaries = {
  daemon: ['storage'],
  nativeexecutor: ['storage'],
  orchestration: ['storage', 'nativeexecutor', 'execution'],
  eventflow: ['storage', 'nativeexecutor', 'execution'],
};

for (const [GOOS, GOARCH] of [
  ['linux', 'amd64'],
  ['darwin', 'arm64'],
]) {
  test(`the ${GOOS} Server and Runner respect storage and execution boundaries`, () => {
    const output = execFileSync(
      process.env.GO || 'go',
      [
        'list',
        '-f',
        '{{.ImportPath}} {{join .Deps " "}}',
        ...Object.keys(boundaries).map((name) => internal + name),
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, GOOS, GOARCH, CGO_ENABLED: '1' },
      },
    );
    for (const line of output.trim().split('\n')) {
      const [root, ...dependencies] = line.split(' ');
      const owner = root.slice(internal.length);
      for (const blocked of boundaries[owner])
        assert.ok(
          !dependencies.includes(internal + blocked),
          `${owner} depends on ${blocked} on ${GOOS}/${GOARCH}`,
        );
    }
  });
}
