import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import {
  lstat,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { basename, join } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import { command, go, root } from './lib.mjs';

const execute = promisify(execFile);
export const repository = 'cofy-x/camp';
export const serverPlatforms = ['linux-amd64', 'darwin-arm64', 'darwin-amd64'];
export const versionPattern =
  /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-(alpha|beta|rc)\.(0|[1-9][0-9]*))?$/;
export const runnerPlatforms = ['linux-amd64', 'darwin-arm64'];

export async function verifyRunnerDSHRuntime(directory) {
  const { dependencies, engines } = JSON.parse(
    await readFile(join(directory, 'package.json'), 'utf8'),
  );
  const dsh = dependencies?.['@deepseek-ai/dsh'];
  if (!dsh) throw new Error('The Runner runtime manifest must pin DSH.');
  for (const [name, expected] of Object.entries(dependencies)) {
    let installed;
    try {
      installed = JSON.parse(
        await readFile(
          join(directory, 'node_modules', name, 'package.json'),
          'utf8',
        ),
      );
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (installed?.name !== name || installed.version !== expected) {
      throw new Error(
        `Runner packaging requires ${name} ${expected}. Run make install-dsh before packaging.`,
      );
    }
  }
  const binary = join(directory, 'node/bin/node');
  const version = await execute(binary, ['--version'], { env: {} }).catch(
    () => null,
  );
  if (!engines?.node || version?.stdout.trim() !== `v${engines.node}`) {
    throw new Error(
      `Runner packaging requires DSH Node ${engines?.node}. Run make install-dsh before packaging.`,
    );
  }
  return dsh;
}

export function verifyRunnerInstallationReport(
  report,
  descriptor,
  platform,
  scenario,
) {
  assert.ok(runnerPlatforms.includes(platform));
  assert.ok(['online', 'offline', 'server-entrypoint'].includes(scenario));
  const [os, arch] = platform.split('-');
  assert.equal(report.status, 'passed');
  assert.equal(report.platform, os);
  assert.equal(report.architecture, arch === 'amd64' ? 'x64' : arch);
  assert.equal(report.version, descriptor.version);
  assert.equal(report.sourceCommit, descriptor.sourceCommit);
  assert.equal(report.mode, scenario === 'offline' ? 'offline' : 'online');
  assert.equal(
    report.entrypoint,
    scenario === 'server-entrypoint' ? 'provided-binary' : 'runner-installer',
  );
  assert.match(report.entrypointBinarySHA256, /^[a-f0-9]{64}$/);
  assert.equal(
    report.archiveSHA256,
    descriptor.runners[platform][
      scenario === 'offline' ? 'offline' : 'installer'
    ].sha256,
  );
}

export function validVersion(version) {
  return (
    typeof version === 'string' &&
    version === version.trim() &&
    versionPattern.test(version)
  );
}

export async function releaseIdentity() {
  const version = process.env.VERSION ?? 'dev';
  if (version !== 'dev' && !validVersion(version))
    throw new Error('VERSION must be dev or a release such as v0.1.0-alpha.1.');
  const { stdout: sourceCommit } = await execute('git', ['rev-parse', 'HEAD'], {
    cwd: root,
  });
  const { stdout: changes } = await execute('git', ['status', '--porcelain'], {
    cwd: root,
  });
  if (version !== 'dev' && changes.trim())
    throw new Error('Release packages require a clean source checkout.');
  return {
    version,
    sourceCommit: sourceCommit.trim(),
    published: version !== 'dev',
    modified: Boolean(changes.trim()),
  };
}

export async function serverBuildFlags(identity) {
  let flags = `-X main.version=${identity.version}`;
  if (identity.published) {
    const data = await readFile(join(root, 'dist/runner-release.json'));
    const runner = JSON.parse(data);
    if (
      runner.version !== identity.version ||
      runner.sourceCommit !== identity.sourceCommit
    )
      throw new Error(
        'Build matching Runner packages before the release Server.',
      );
    validateRunnerPlatforms(runner);
    flags += ` -X github.com/cofy-x/camp/apps/server/internal/releaseinfo.manifestBase64=${data.toString('base64')}`;
  }
  return flags;
}

function validateRunnerPlatforms(descriptor, { partial = false } = {}) {
  const platforms = Object.keys(descriptor.runners ?? {});
  if (
    descriptor.schema !== 2 ||
    platforms.length === 0 ||
    platforms.some((platform) => !runnerPlatforms.includes(platform)) ||
    (!partial && platforms.length !== runnerPlatforms.length)
  )
    throw new Error(
      'The release requires the complete supported Runner platform set.',
    );
  for (const platform of platforms) {
    if (
      !/^[a-f0-9]{64}$/.test(
        descriptor.runners[platform]?.runtime?.manifestSHA256,
      )
    )
      throw new Error('Invalid runtime manifest identity.');
  }
}

// Native builders contribute one platform each. The Server embeds the combined
// catalog only after both contributions agree on source, version and protocol.
export async function mergeRunnerReleases(directory, identity, options = {}) {
  let combined;
  for (const platform of runnerPlatforms) {
    let descriptor;
    try {
      descriptor = JSON.parse(
        await readFile(
          join(directory, `runner-release-${platform}.json`),
          'utf8',
        ),
      );
    } catch (error) {
      if (options.partial && error.code === 'ENOENT') continue;
      throw error;
    }
    validateRunnerPlatforms(descriptor, { partial: true });
    if (
      Object.keys(descriptor.runners).join(',') !== platform ||
      descriptor.version !==
        (identity.published ? identity.version : undefined) ||
      descriptor.sourceCommit !==
        (identity.published ? identity.sourceCommit : undefined)
    )
      throw new Error(
        'Runner contribution identity differs from its native builder.',
      );
    if (!combined) combined = { ...descriptor, runners: {} };
    if (descriptor.protocolVersion !== combined.protocolVersion)
      throw new Error('Runner contributions use different protocols.');
    combined.runners[platform] = descriptor.runners[platform];
  }
  validateRunnerPlatforms(combined ?? {}, options);
  const destination = join(directory, 'runner-release.json');
  await writeFile(
    `${destination}.pending`,
    `${JSON.stringify(combined, null, 2)}\n`,
  );
  await rename(`${destination}.pending`, destination);
  return combined;
}

export function installationNotes(identity, role) {
  const ref = identity.published ? identity.version : 'main';
  return `# Camp ${role === 'server' ? 'Server' : 'Runner'} ${identity.version}

Follow the [installation guide](https://github.com/${repository}/blob/${ref}/docs/install.md) for host requirements, setup, explicit service operation, upgrades and backup.

Run \`./camp ${role === 'server' ? 'serve --help' : 'runner --help'}\` for command options. No service starts automatically. Keep private data outside this installation directory.
`;
}

export async function hashFile(filename) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(filename)) digest.update(chunk);
  return digest.digest('hex');
}

async function treeBytes(directory) {
  let bytes = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filename = join(directory, entry.name);
    if (entry.isDirectory()) bytes += await treeBytes(filename);
    else if (entry.isFile()) bytes += (await lstat(filename)).size;
  }
  return bytes;
}

export async function archiveTree(
  directory,
  { cacheDirectory, contentAddressed = false } = {},
) {
  const filename = `${directory}.tar.gz`;
  await rm(filename, { force: true });
  await command(go, [
    'run',
    './tools/release-archive',
    ...(cacheDirectory ? ['-cache-dir', cacheDirectory] : []),
    directory,
    filename,
  ]);
  const sha256 = await hashFile(filename);
  const destination = contentAddressed
    ? `${directory}-${sha256}.tar.gz`
    : filename;
  const artifact = {
    filename: basename(destination),
    sha256,
    bytes: (await lstat(filename)).size,
    unpackedBytes: await treeBytes(directory),
  };
  if (contentAddressed) await rename(filename, destination);
  return artifact;
}

function releaseArchives(runners, servers) {
  const entries = runnerPlatforms.flatMap((platform) => {
    const runner = runners?.[platform];
    return [
      [runner?.installer, `camp-runner-${platform}.tar.gz`],
      [
        runner?.runtime,
        `camp-runtime-${platform}-${runner?.runtime?.sha256}.tar.gz`,
      ],
      [runner?.offline, `camp-runner-offline-${platform}.tar.gz`],
    ];
  });
  for (const platform of serverPlatforms)
    entries.push([servers?.[platform], `camp-server-${platform}.tar.gz`]);
  return entries.map(([artifact, expected]) => {
    if (
      !artifact ||
      artifact.filename !== expected ||
      typeof artifact.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(artifact.sha256) ||
      !Number.isSafeInteger(artifact.bytes) ||
      artifact.bytes <= 0 ||
      artifact.bytes >= 2 ** 31 ||
      !Number.isSafeInteger(artifact.unpackedBytes) ||
      artifact.unpackedBytes <= 0 ||
      artifact.unpackedBytes > 8 * 2 ** 30
    )
      throw new Error('Invalid release artifact.');
    return artifact;
  });
}

export async function sourceRunnerProtocol() {
  const source = await readFile(
    join(root, 'apps/server/internal/runnerprotocol/protocol.go'),
    'utf8',
  );
  const version = Number(source.match(/^const Version = (\d+)$/m)?.[1]);
  if (!Number.isSafeInteger(version) || version <= 0)
    throw new Error('Cannot determine Runner protocol version.');
  return version;
}

async function verifiedReleaseArchives(runner, server, version, sourceCommit) {
  if (!validVersion(version) || !/^[a-f0-9]{40}$/.test(sourceCommit))
    throw new Error('Invalid release identity.');
  for (const [descriptor, schema] of [
    [runner, 2],
    [server, 1],
  ])
    if (
      descriptor.schema !== schema ||
      descriptor.version !== version ||
      descriptor.sourceCommit !== sourceCommit
    )
      throw new Error('Release descriptor identity does not match its source.');
  if (runner.protocolVersion !== (await sourceRunnerProtocol()))
    throw new Error('Release Runner protocol does not match its source.');
  if (
    !server.servers ||
    Object.keys(server.servers).sort().join(',') !==
      [...serverPlatforms].sort().join(',')
  )
    throw new Error(
      'The release requires the complete supported Server platform set.',
    );
  if (!isDeepStrictEqual(server.server, server.servers['linux-amd64']))
    throw new Error(
      'The container Server must match the Linux Server package.',
    );
  validateRunnerPlatforms(runner);
  return releaseArchives(runner.runners, server.servers);
}

// Compare the published identities and supported artifacts before any archive
// transfer. Extra catalog metadata can coexist with those entries.
export async function publicReleaseArchives(catalog, runner, server) {
  const archives = await verifiedReleaseArchives(
    runner,
    server,
    catalog.version,
    catalog.sourceCommit,
  );
  assert.equal(catalog.schema, 2);
  assert.equal(catalog.protocolVersion, runner.protocolVersion);
  assert.deepEqual(catalog.server, server.server);
  assert.deepEqual(archives, releaseArchives(catalog.runners, catalog.servers));
  return archives;
}

// Recheck the transferred descriptors and verify the bytes and checksum sidecars.
export async function verifyRelease(directory, version, sourceCommit) {
  const read = async (name) =>
    JSON.parse(await readFile(join(directory, name), 'utf8'));
  const runner = await read('runner-release.json');
  const server = await read('server-release.json');
  const artifacts = await verifiedReleaseArchives(
    runner,
    server,
    version,
    sourceCommit,
  );
  for (const artifact of artifacts) {
    const filename = join(directory, artifact.filename);
    const info = await lstat(filename);
    if (
      !info.isFile() ||
      info.size !== artifact.bytes ||
      (await hashFile(filename)) !== artifact.sha256
    )
      throw new Error(
        `Release artifact integrity failed: ${artifact.filename}`,
      );
    if (
      (await readFile(`${filename}.sha256`, 'utf8')) !==
      `${artifact.sha256}  ${artifact.filename}\n`
    )
      throw new Error(
        `Release checksum differs from its descriptor: ${artifact.filename}`,
      );
  }
  return { runner, server, artifacts };
}
