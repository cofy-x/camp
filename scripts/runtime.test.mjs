import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { createServer as createHTTPServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { browserFixture, readBrowserManifest } from './browser-fixture.ts';
import { command, root, stop, waitFor } from './lib.mjs';

test('browser fixture canonicalizes decimal ports for listener and navigation', () => {
  const defaults = browserFixture('');
  assert.equal(defaults.port, 13009);
  assert.deepEqual(browserFixture('013009'), defaults);
  const fixture = browserFixture('00080');
  assert.deepEqual(fixture, {
    port: 80,
    baseURL: 'http://127.0.0.1:80',
  });
  assert.equal(browserFixture('65535').port, 65535);
  for (const port of ['0', '65536', '-2', '0x33', '1e2', ' 80', '1.5'])
    assert.throws(() => browserFixture(port), /E2E_PORT/);
});

test('browser tests refuse an occupied listener without terminating its owner', async () => {
  const listener = createServer();
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const { port } = listener.address();
  let child;
  try {
    child = spawn(process.execPath, ['scripts/e2e-server.mjs'], {
      cwd: root,
      env: { ...process.env, E2E_PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    const [code] = await once(child, 'exit');
    assert.equal(code, 1);
    assert.match(output, /EADDRINUSE/);
    assert.equal(listener.listening, true);
  } finally {
    if (child && child.exitCode === null && child.signalCode === null)
      child.kill('SIGKILL');
    await new Promise((resolve) => listener.close(resolve));
  }
});

test(
  'a losing browser startup cannot remove the listening Server session',
  { skip: process.platform === 'win32', timeout: 10000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'camp browser race-'));
    const launchers = [];
    t.after(async () => {
      await Promise.all(launchers.map(stop));
      await rm(dir, { recursive: true, force: true });
    });
    await mkdir(join(dir, 'scripts'));
    for (const file of [
      'package.json',
      'scripts/e2e-server.mjs',
      'scripts/browser-fixture.ts',
      'scripts/lib.mjs',
    ])
      await copyFile(join(root, file), join(dir, file));
    await writeFile(
      join(dir, 'scripts/build.mjs'),
      `
      import { mkdirSync, copyFileSync } from 'node:fs';
      import { join } from 'node:path';
      const dist = join(process.argv[3], 'dist');
      mkdirSync(dist, { recursive: true });
      copyFileSync('scripts/fake-server', join(dist, 'camp'));
      console.log('build ready');
      process.stdin.once('data', () => process.exit(0));
    `,
    );
    await writeFile(
      join(dir, 'scripts/fake-server'),
      `#!/usr/bin/env node
      import { createServer } from 'node:http';
      const [host, port] = process.env.ADDR.split(':');
      createServer((_, reply) => reply.end(process.argv[1])).listen(+port, host, () => {
        console.error('msg="desktop listening" url=http://' + process.env.ADDR + ' data=fixture');
      });
    `,
      { mode: 0o700 },
    );
    const probe = createServer();
    await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const { port } = probe.address();
    await new Promise((resolve) => probe.close(resolve));

    async function start() {
      const proc = spawn(process.execPath, ['scripts/e2e-server.mjs'], {
        cwd: dir,
        env: { ...process.env, E2E_PORT: String(port), TMPDIR: dir },
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      launchers.push(proc);
      const lines = createInterface({
        input: proc.stdout,
        signal: AbortSignal.timeout(5000),
      })[Symbol.asyncIterator]();
      const exited = once(proc, 'exit');
      assert.equal((await lines.next()).value, 'build ready');
      return { proc, lines, exited };
    }

    const winner = await start();
    const loser = await start();
    winner.proc.stdin.end('go');
    const ready = (await winner.lines.next()).value;
    assert.match(ready, /^Camp browser fixture ready file:/);
    const manifest = new URL(ready.slice('Camp browser fixture ready '.length));
    const original = await readFile(manifest, 'utf8');
    const { manifest: session } = await readBrowserManifest(manifest.href);
    const response = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(session.binary, await response.text());
    loser.proc.stdin.end('go');
    assert.equal((await loser.exited)[0], 1);
    assert.equal((await loser.lines.next()).done, true);
    assert.equal(await readFile(manifest, 'utf8'), original);
    assert.equal(winner.proc.exitCode, null);
    winner.proc.kill('SIGTERM');
    assert.equal((await winner.exited)[0], 0);
    await assert.rejects(access(manifest), { code: 'ENOENT' });
    await assert.rejects(access(session.binary), { code: 'ENOENT' });
  },
);

test(
  'cancelling during a nested build stops its processes before removing scratch data',
  { skip: process.platform === 'win32', timeout: 10000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'desktop-build-cancel-'));
    const library = new URL('./lib.mjs', import.meta.url).href;
    const leaf = `
      process.on('SIGTERM', () => {});
      console.log(JSON.stringify({ leaf: process.pid }));
      setInterval(() => {}, 1000);
    `;
    const middle = `
      import { command } from ${JSON.stringify(library)};
      process.on('SIGTERM', () => process.exit(0));
      console.log(JSON.stringify({ middle: process.pid }));
      await command(process.execPath, ['-e', ${JSON.stringify(leaf)}]);
    `;
    const program = `
      import { command, dispose } from ${JSON.stringify(library)};
      let stopping = false;
      process.on('SIGTERM', async () => {
        stopping = true;
        await dispose(${JSON.stringify(dir)}, []);
        process.exit(0);
      });
      try {
        await command(process.execPath, ['--input-type=module', '-e', ${JSON.stringify(middle)}]);
        console.log(JSON.stringify({ continued: true }));
      } catch (error) {
        if (!stopping) throw error;
      }
    `;
    const runner = spawn(
      process.execPath,
      ['--input-type=module', '-e', program],
      { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const exited = once(runner, 'exit');
    const pids = [];
    const livePids = new Set();
    let continued = false;
    let stderr = '';
    runner.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    try {
      await new Promise((resolve, reject) => {
        let buffered = '';
        const timer = setTimeout(
          () => reject(new Error(`Build fixture did not start: ${stderr}`)),
          4000,
        );
        runner.once('error', reject);
        runner.stdout.on('data', (chunk) => {
          buffered += chunk;
          let newline;
          while ((newline = buffered.indexOf('\n')) >= 0) {
            const record = JSON.parse(buffered.slice(0, newline));
            buffered = buffered.slice(newline + 1);
            if (record.continued) {
              continued = true;
              continue;
            }
            const pid = record.middle ?? record.leaf;
            pids.push(pid);
            livePids.add(pid);
            if (record.leaf) {
              clearTimeout(timer);
              resolve();
            }
          }
        });
      });
      runner.kill('SIGTERM');
      const [code] = await exited;
      assert.equal(code, 0, stderr);
      assert.equal(continued, false, 'Cancelled build continued startup');
      await assert.rejects(access(dir), { code: 'ENOENT' });
      for (const pid of pids) {
        // Allow the OS to reap descendants after the group terminates.
        for (let attempt = 0; attempt < 40; attempt++) {
          try {
            process.kill(pid, 0);
          } catch (error) {
            if (error.code === 'ESRCH') {
              livePids.delete(pid);
              break;
            }
            throw error;
          }
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
      }
    } finally {
      if (runner.exitCode === null && runner.signalCode === null)
        runner.kill('SIGKILL');
      livePids.forEach((pid) => {
        try {
          process.kill(pid, 'SIGKILL');
        } catch (error) {
          if (error.code !== 'ESRCH') throw error;
        }
      });
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test('failed spawns reject and cleanup does not wait for an exit event', async () => {
  const missing = join(tmpdir(), 'missing-desktop-command', 'executable');
  await assert.rejects(command(missing), { code: 'ENOENT' });
  const child = spawn(missing);
  await once(child, 'error');
  await stop(child);
});

test('health checks never reuse a healthy listener before the child announces its bind', async () => {
  let requests = 0;
  const listener = createHTTPServer((_request, response) => {
    requests++;
    response.end('healthy');
  });
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const { port } = listener.address();
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  try {
    await assert.rejects(
      waitFor(`http://127.0.0.1:${port}/api/health`, child, 250),
      /Timed out waiting/,
    );
    assert.equal(
      requests,
      0,
      'An unrelated listener received a readiness request.',
    );
    assert.equal(listener.listening, true);
  } finally {
    await stop(child);
    await new Promise((resolve) => listener.close(resolve));
  }
});

test('readiness compares canonical origins for the default HTTP port', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({ ok: true }));
  const child = spawn(
    process.execPath,
    [
      '-e',
      'console.error(\'level=INFO msg="desktop listening" url=http://127.0.0.1:80 data=fixture\'); setInterval(() => {}, 1000);',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  try {
    await waitFor('http://127.0.0.1:80/api/health', child, 1000);
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(
      fetch.mock.calls[0].arguments[0],
      'http://127.0.0.1:80/api/health',
    );
  } finally {
    await stop(child);
  }
});
