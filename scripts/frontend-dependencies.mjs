// Production TypeScript source edges, including type imports, re-exports and literal lazy imports.
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(import.meta.dirname, '..');

export function frontendDependencies() {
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
        !/\.test\.[cm]?tsx?$/.test(f),
    ),
  );
  const cache = ts.createModuleResolutionCache(
    root,
    ts.sys.useCaseSensitiveFileNames ? (p) => p : (p) => p.toLowerCase(),
    options,
  );
  const graph = new Map();
  for (const file of files) {
    const source = ts.sys.readFile(file);
    if (source === undefined) throw new Error(`Missing source file ${file}`);
    const imports = new Set();
    for (const { fileName } of ts.preProcessFile(source, true, true)
      .importedFiles) {
      const target = ts.resolveModuleName(
        fileName,
        file,
        options,
        ts.sys,
        cache,
      ).resolvedModule;
      if (!target) continue;
      const canonical = ts.sys.realpath(target.resolvedFileName);
      if (files.has(canonical)) imports.add(name(canonical));
    }
    graph.set(name(file), [...imports].sort());
  }
  return graph;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  console.log(
    JSON.stringify(Object.fromEntries(frontendDependencies()), null, 2),
  );
}
