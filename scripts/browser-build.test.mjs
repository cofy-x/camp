import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  access,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { go, root } from './lib.mjs';

const execute = promisify(execFile);

test('overlapping browser builds embed their own assets and current Go inputs', async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'camp-browser-build-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const checkout = join(temp, 'checkout');

  async function put(path, value) {
    const target = join(checkout, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, value);
  }

  for (const path of [
    'package.json',
    'scripts/build.mjs',
    'scripts/lib.mjs',
    'scripts/release.mjs',
    'scripts/webui-assets.mjs',
  ])
    await cp(join(root, path), join(checkout, path));
  await put('.gitignore', 'dist/\n.env\nnode_modules/\n');
  const goVersion = (await readFile(join(root, '.go-version'), 'utf8')).trim();
  await put('go.mod', `module browserfixture\n\ngo ${goVersion}\n`);
  const webui = 'apps/server/internal/webui';
  await put(
    `${webui}/webui.go`,
    `package webui
import "embed"
//go:embed all:dist
var assets embed.FS
func Bytes() string {
    data, err := assets.ReadFile("dist/index.html")
    if err != nil { panic(err) }
    return string(data) + Working + NewFile
}
`,
  );
  await put(
    `${webui}/working.go`,
    'package webui\nconst Working = "committed"\n',
  );
  await put(
    `${webui}/deleted.go`,
    'invalid input that will be deleted before build\n',
  );
  await put(
    'apps/server/cmd/server/main.go',
    `package main
import ("fmt"; "browserfixture/apps/server/internal/webui")
func main() { fmt.Print(webui.Bytes()) }`,
  );
  await put(
    'apps/server/cmd/camp-sandbox/main.go',
    'package main\nfunc main() {}\n',
  );
  const git = (...args) => execute('git', args, { cwd: checkout });
  await git('init', '--quiet');
  await git('add', '.');
  await git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-qm',
    'fixture',
  );

  await rm(join(checkout, webui, 'deleted.go'));
  await put(
    `${webui}/working.go`,
    'package webui\nconst Working = "-working"\n',
  );
  await put(`${webui}/new.go`, 'package webui\nconst NewFile = "-new"\n');
  await put('apps/server/.env', 'ignored fixture configuration');
  await put('notes.md', 'unrelated working file');
  await put(`${webui}/dist/index.html`, 'original');
  await put('apps/dashboard/dist/index.html', 'original');
  await put(
    'node_modules/vite/bin/vite.js',
    `
const fs = require('node:fs');
const path = require('node:path');
const out = process.argv[process.argv.indexOf('--outDir') + 1];
fs.mkdirSync(out, {recursive: true});
fs.writeFileSync(path.join(out, 'index.html'), process.env.BUILD_CONTENT);
`,
  );

  async function checkBuild(content) {
    const output = join(temp, content);
    await execute(
      process.execPath,
      ['scripts/build.mjs', '--browser-fixture', output],
      {
        cwd: checkout,
        env: { ...process.env, VERSION: 'dev', GO: go, BUILD_CONTENT: content },
      },
    );
    const { stdout } = await execute(
      join(output, 'dist', process.platform === 'win32' ? 'camp.exe' : 'camp'),
    );
    assert.equal(stdout, content + '-working-new');
    for (const excluded of ['apps/server/.env', 'notes.md'])
      await assert.rejects(access(join(output, excluded)), { code: 'ENOENT' });
  }

  const outcomes = await Promise.allSettled(
    ['first', 'second'].map(checkBuild),
  );
  for (const outcome of outcomes)
    if (outcome.status === 'rejected') throw outcome.reason;
  for (const path of [
    `${webui}/dist/index.html`,
    'apps/dashboard/dist/index.html',
  ])
    assert.equal(await readFile(join(checkout, path), 'utf8'), 'original');
  await assert.rejects(access(join(checkout, 'dist')), { code: 'ENOENT' });
});
