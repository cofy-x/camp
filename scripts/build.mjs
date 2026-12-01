import { execFileSync } from 'node:child_process';
import { cp, mkdir, rm } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { binary, command, go, root } from './lib.mjs';
import { releaseIdentity, serverBuildFlags } from './release.mjs';
import { compressDashboardAssets } from './webui-assets.mjs';

const identity = await releaseIdentity();
const args = process.argv.slice(2);
const skipDashboard = args.length === 1 && args[0] === '--skip-dashboard';
const fixture = args.length === 2 && args[0] === '--browser-fixture';
if (args.length && !skipDashboard && !fixture)
  throw new Error(
    'Usage: node scripts/build.mjs [--skip-dashboard | --browser-fixture NEW_DIRECTORY]',
  );
const flags = await serverBuildFlags(identity);
const buildRoot = fixture ? resolve(args[1]) : root;
if (fixture) {
  // Mirror the Go build stage in the Dockerfile, including working edits and
  // new source. Keep previous asset builds and private runtime files out.
  await mkdir(buildRoot);
  const names = execFileSync(
    'git',
    [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      'go.mod',
      'go.sum',
      'apps/server',
    ],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 << 20,
    },
  )
    .split('\0')
    .filter(Boolean);
  for (const name of names) {
    try {
      await cp(join(root, name), join(buildRoot, name), {
        verbatimSymlinks: true,
      });
    } catch (error) {
      // Git also lists tracked files deleted in the working tree.
      if (error.code !== 'ENOENT') throw error;
    }
  }
}
const destination = join(buildRoot, 'apps/server/internal/webui/dist');
if (!skipDashboard)
  await command(
    process.execPath,
    [
      join(root, 'node_modules/vite/bin/vite.js'),
      'build',
      ...(fixture ? ['--outDir', destination, '--emptyOutDir'] : []),
    ],
    { cwd: join(root, 'apps/dashboard') },
  );
if (!fixture) {
  await rm(destination, { recursive: true, force: true });
  await cp(join(root, 'apps/dashboard/dist'), destination, { recursive: true });
}
await compressDashboardAssets(destination);
const output = join(buildRoot, 'dist', basename(binary));
await mkdir(join(buildRoot, 'dist'), { recursive: true });
await command(
  go,
  [
    'build',
    '-trimpath',
    '-tags',
    'production',
    ...(fixture ? ['-buildvcs=false'] : []),
    '-ldflags',
    flags,
    '-o',
    output,
    './apps/server/cmd/server',
  ],
  { cwd: buildRoot, env: { ...process.env, CGO_ENABLED: '0' } },
);
console.log(`Built ${output}`);
await command(
  go,
  [
    'build',
    '-trimpath',
    '-buildvcs=false',
    '-o',
    join(buildRoot, 'dist/camp-sandbox'),
    './apps/server/cmd/camp-sandbox',
  ],
  { cwd: buildRoot, env: { ...process.env, CGO_ENABLED: '0' } },
);
console.log('Built the isolated command helper.');
