import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

for (const [GOOS, GOARCH] of [
  ['linux', 'amd64'],
  ['darwin', 'arm64'],
]) {
  test(`the ${GOOS} Runner and event processor have no dependency on team storage`, () => {
    const dependencies = execFileSync(
      process.env.GO || 'go',
      [
        'list',
        '-deps',
        './apps/server/internal/daemon',
        './apps/server/internal/nativeexecutor',
        './apps/server/internal/eventflow',
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, GOOS, GOARCH, CGO_ENABLED: '1' },
      },
    )
      .trim()
      .split('\n');
    assert.ok(
      !dependencies.includes(
        'github.com/cofy-x/camp/apps/server/internal/storage',
      ),
    );
  });
}
