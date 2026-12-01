import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { browserFixture } from './browser-fixture.ts';
import { binary, command, dispose, root, scratch, waitFor } from './lib.mjs';

const { port, baseURL } = browserFixture();
// Fail early on an occupied port. Final readiness still requires the Go process
// to announce its own successful bind after the build.
const probe = createServer();
await new Promise((resolve, reject) => {
  probe.once('error', reject);
  probe.listen(port, '127.0.0.1', resolve);
});
await new Promise((resolve, reject) =>
  probe.close((error) => (error ? reject(error) : resolve())),
);
const dir = await scratch();
const buildDir = join(dir, 'build');
const manifestPath = join(dir, 'session.json');
const children = [];
let stopping = false;

async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  await dispose(dir, children);
  process.exit(code);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
try {
  await command(process.execPath, [
    join(root, 'scripts/build.mjs'),
    '--browser-fixture',
    buildDir,
  ]);
  await writeFile(
    manifestPath,
    JSON.stringify({ dataDir: join(dir, 'data') }),
    {
      mode: 0o600,
    },
  );
  if (stopping) throw new Error('Browser test startup was cancelled.');
  const child = spawn(join(buildDir, 'dist', basename(binary)), [], {
    cwd: dir,
    stdio: ['ignore', 'inherit', 'pipe'],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      LANG: 'C.UTF-8',
      ADDR: `127.0.0.1:${port}`,
      DATA_DIR: join(dir, 'data'),
      // A fresh, keyless installation: no inherited model or runtime settings.
    },
  });
  children.push(child);
  child.on('error', (error) => {
    console.error(error);
    void shutdown(1);
  });
  child.on('exit', (code) => {
    if (!stopping) void shutdown(code || 0);
  });
  await waitFor(`${baseURL}/api/health`, child);
  if (!stopping)
    console.log(
      `Camp browser fixture ready ${pathToFileURL(manifestPath).href}`,
    );
} catch (error) {
  if (!stopping) {
    console.error(error);
    await shutdown(1);
  }
}
