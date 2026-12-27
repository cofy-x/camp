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

function unquoteGitPath(raw: string): string {
  const value = raw.trim();
  if (value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  return value;
}

function parseHeaderPaths(line: string): { oldPath: string; newPath: string } {
  const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
  if (match) {
    return {
      oldPath: unquoteGitPath(match[1]),
      newPath: unquoteGitPath(match[2]),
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
