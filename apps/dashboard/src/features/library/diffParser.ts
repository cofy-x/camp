export type DiffLineKind = 'context' | 'addition' | 'deletion' | 'meta';

export interface DiffLine {
  kind: DiffLineKind;
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface DiffHunk {
  header: string;
  lines: DiffLine[];
}

export interface DiffFile {
  path: string;
  oldPath?: string;
  status: 'added' | 'deleted' | 'modified' | 'renamed';
  additions: number;
  deletions: number;
  binary: boolean;
  hunks: DiffHunk[];
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

function unquoteGitPath(raw: string): string {
  const value = raw.trim();
  if (!value.startsWith('"') || !value.endsWith('"') || value.length < 2) {
    return value;
  }
  const inner = value.slice(1, -1);
  const bytes: number[] = [];
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch !== '\\' || i + 1 >= inner.length) {
      bytes.push(...new TextEncoder().encode(ch));
      continue;
    }
    const next = inner[i + 1];
    if (/[0-7]/.test(next) && /^[0-7]{3}/.test(inner.slice(i + 1, i + 4))) {
      bytes.push(Number.parseInt(inner.slice(i + 1, i + 4), 8));
      i += 3;
      continue;
    }
    i += 1;
    switch (next) {
      case 'n':
        bytes.push(0x0a);
        break;
      case 'r':
        bytes.push(0x0d);
        break;
      case 't':
        bytes.push(0x09);
        break;
      case 'b':
        bytes.push(0x08);
        break;
      case 'f':
        bytes.push(0x0c);
        break;
      case 'v':
        bytes.push(0x0b);
        break;
      case 'a':
        bytes.push(0x07);
        break;
      case '"':
      case '\\':
      default:
        bytes.push(...new TextEncoder().encode(next));
        break;
    }
  }
  return utf8Decoder.decode(new Uint8Array(bytes));
}

function readDiffToken(input: string, start: number): [string, number] {
  let i = start;
  while (i < input.length && input[i] === ' ') i++;
  if (i >= input.length) return ['', i];
  if (input[i] === '"') {
    let end = i + 1;
    while (end < input.length) {
      if (input[end] === '\\' && end + 1 < input.length) {
        end += 2;
        continue;
      }
      if (input[end] === '"') {
        return [unquoteGitPath(input.slice(i, end + 1)), end + 1];
      }
      end++;
    }
    return [input.slice(i), input.length];
  }
  const space = input.indexOf(' ', i);
  if (space < 0) return [input.slice(i), input.length];
  return [input.slice(i, space), space];
}

function stripDiffPrefix(path: string, prefix: 'a/' | 'b/'): string {
  return path.startsWith(prefix) ? path.slice(2) : path;
}

function parseHeaderPaths(line: string): { oldPath: string; newPath: string } {
  const prefix = 'diff --git ';
  if (!line.startsWith(prefix)) return { oldPath: '', newPath: '' };
  const rest = line.slice(prefix.length);
  if (rest.includes('"')) {
    const [first, nextIndex] = readDiffToken(rest, 0);
    const [second] = readDiffToken(rest, nextIndex);
    if (first && second) {
      return {
        oldPath: stripDiffPrefix(first, 'a/'),
        newPath: stripDiffPrefix(second, 'b/'),
      };
    }
  }
  const match = /^a\/(.+?) b\/(.+)$/.exec(rest);
  if (match) {
    return {
      oldPath: match[1],
      newPath: match[2],
    };
  }
  return { oldPath: '', newPath: '' };
}

export function parseUnifiedDiff(patch: string): DiffFile[] {
  if (!patch || !patch.includes('diff --git ')) return [];
  const rawLines = patch.replace(/\r\n/g, '\n').split('\n');
  const files: DiffFile[] = [];
  let current: DiffFile | null = null;
  let hunk: DiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;
  let renameFrom = '';
  let renameTo = '';

  const finishFile = () => {
    if (!current) return;
    if (renameFrom && renameTo) {
      current.status = 'renamed';
      current.oldPath = renameFrom;
      current.path = renameTo;
    }
    files.push(current);
    current = null;
    hunk = null;
    renameFrom = '';
    renameTo = '';
  };

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (line.startsWith('diff --git ')) {
      finishFile();
      const { oldPath, newPath } = parseHeaderPaths(line);
      current = {
        path: newPath || oldPath,
        oldPath: oldPath && oldPath !== newPath ? oldPath : undefined,
        status: 'modified',
        additions: 0,
        deletions: 0,
        binary: false,
        hunks: [],
      };
      continue;
    }
    if (!current) continue;

    if (!hunk) {
      if (line.startsWith('new file mode ')) {
        current.status = 'added';
      } else if (line.startsWith('deleted file mode ')) {
        current.status = 'deleted';
      } else if (line.startsWith('rename from ')) {
        renameFrom = unquoteGitPath(line.slice('rename from '.length));
      } else if (line.startsWith('rename to ')) {
        renameTo = unquoteGitPath(line.slice('rename to '.length));
      } else if (
        line.startsWith('Binary files ') ||
        line.startsWith('GIT binary patch')
      ) {
        current.binary = true;
      } else if (line.startsWith('--- /dev/null')) {
        current.status = 'added';
      } else if (line.startsWith('+++ /dev/null')) {
        current.status = 'deleted';
      } else if (line.startsWith('@@ ')) {
        const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
        oldLine = match ? Number(match[1]) : 1;
        newLine = match ? Number(match[2]) : 1;
        hunk = { header: line, lines: [] };
        current.hunks.push(hunk);
      }
      continue;
    }

    if (line.startsWith('@@ ')) {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      oldLine = match ? Number(match[1]) : 1;
      newLine = match ? Number(match[2]) : 1;
      hunk = { header: line, lines: [] };
      current.hunks.push(hunk);
      continue;
    }

    if (line.startsWith('+')) {
      current.additions += 1;
      hunk.lines.push({
        kind: 'addition',
        oldLine: null,
        newLine,
        text: line.slice(1),
      });
      newLine += 1;
    } else if (line.startsWith('-')) {
      current.deletions += 1;
      hunk.lines.push({
        kind: 'deletion',
        oldLine,
        newLine: null,
        text: line.slice(1),
      });
      oldLine += 1;
    } else if (line.startsWith(' ')) {
      hunk.lines.push({
        kind: 'context',
        oldLine,
        newLine,
        text: line.slice(1),
      });
      oldLine += 1;
      newLine += 1;
    } else if (line.startsWith('\\')) {
      hunk.lines.push({
        kind: 'meta',
        oldLine: null,
        newLine: null,
        text: line,
      });
    } else if (line === '' && i === rawLines.length - 1) {
      // Ignore trailing newline artifact from split('\n').
    } else if (line.startsWith('Binary files ')) {
      current.binary = true;
    }
  }

  finishFile();
  return files;
}
