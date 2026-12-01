// Production TypeScript source edges, including type imports, re-exports and literal lazy imports.
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(import.meta.dirname, '..');

function owner(file) {
  if (file.startsWith('packages/platinum/')) return 'platinum';
  const [area, feature] = file.slice('apps/dashboard/src/'.length).split('/');
  return area === 'features' ? `features/${feature}` : area;
}

export function frontendDependencies({
  runtime = false,
  owners = false,
  onImport,
} = {}) {
  const config = ts.readConfigFile(
    resolve(root, 'tsconfig.json'),
    ts.sys.readFile,
  );
  if (config.error)
    throw new Error(
      ts.flattenDiagnosticMessageText(config.error.messageText, '\n'),
    );
  const { fileNames, options, errors } = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    root,
  );
  if (errors.length)
    throw new Error(
      ts.flattenDiagnosticMessageText(errors[0].messageText, '\n'),
    );
  const name = (file) => relative(root, file).split(sep).join('/');
  const files = new Set(
    fileNames.filter(
      (f) =>
        /^(apps\/dashboard|packages\/platinum)\/src\//.test(name(f)) &&
        !/\.test\.[cm]?tsx?$/.test(f) &&
        !(runtime && /\.d\.[cm]?ts$/.test(f)),
    ),
  );
  const cache = ts.createModuleResolutionCache(
    root,
    ts.sys.useCaseSensitiveFileNames ? (p) => p : (p) => p.toLowerCase(),
    options,
  );
  const vertex = (file) => (owners ? owner(name(file)) : name(file));
  const graph = new Map();
  for (const file of files) {
    const source = ts.sys.readFile(file);
    if (source === undefined) throw new Error(`Missing source file ${file}`);
    const from = vertex(file);
    const imports = graph.get(from) ?? new Set();
    graph.set(from, imports);
    const input = runtime
      ? ts.transpileModule(source, { fileName: file, compilerOptions: options })
          .outputText
      : source;
    for (const { fileName } of ts.preProcessFile(input, true, true)
      .importedFiles) {
      const target = ts.resolveModuleName(
        fileName,
        file,
        options,
        ts.sys,
        cache,
      ).resolvedModule;
      const canonical = target && ts.sys.realpath(target.resolvedFileName);
      if (onImport) {
        // Vite accepts stylesheet and asset imports outside the TypeScript graph.
        const [path] = fileName.split(/[?#]/);
        const asset =
          !canonical && (path.startsWith('.') || isAbsolute(path))
            ? ts.sys.realpath(resolve(dirname(file), path))
            : undefined;
        const location = canonical ?? asset;
        onImport(name(file), fileName, location && name(location));
      }
      if (!canonical || !files.has(canonical)) continue;
      const to = vertex(canonical);
      if (!owners || from !== to) imports.add(to);
    }
  }
  return new Map(
    [...graph]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([file, imports]) => [file, [...imports].sort()]),
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const { values } = parseArgs({
    options: { runtime: { type: 'boolean' }, owners: { type: 'boolean' } },
  });
  console.log(
    JSON.stringify(Object.fromEntries(frontendDependencies(values)), null, 2),
  );
}
