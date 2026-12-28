import { describe, expect, it } from 'vitest';
import { parseUnifiedDiff } from './diffParser';

describe('parseUnifiedDiff', () => {
  it('returns an empty list for empty or non-git text', () => {
    expect(parseUnifiedDiff('')).toEqual([]);
    expect(parseUnifiedDiff('plain text only')).toEqual([]);
  });

  it('parses added, modified, deleted and renamed files with line numbers', () => {
    const patch = [
      'diff --git a/README.md b/README.md',
      'new file mode 100644',
      'index 0000000..1111111',
      '--- /dev/null',
      '+++ b/README.md',
      '@@ -0,0 +1,2 @@',
      '+# Title',
      '+Body line',
      'diff --git a/calc.mjs b/calc.mjs',
      'index 1111111..2222222 100644',
      '--- a/calc.mjs',
      '+++ b/calc.mjs',
      '@@ -2,3 +2,3 @@ export function total() {',
      ' const a = 1;',
      '-return Math.round(a) + Math.round(b);',
      '+return Math.round(a + b);',
      ' }',
      '@@ -10,1 +10,2 @@',
      ' export const done = true;',
      '+export const version = 2;',
      'diff --git a/old.txt b/old.txt',
      'deleted file mode 100644',
      '--- a/old.txt',
      '+++ /dev/null',
      '@@ -1,1 +0,0 @@',
      '-bye',
      'diff --git a/a.md b/b.md',
      'similarity index 90%',
      'rename from a.md',
      'rename to b.md',
      'diff --git a/icon.png b/icon.png',
      'Binary files /dev/null and b/icon.png differ',
      '',
    ].join('\n');

    const files = parseUnifiedDiff(patch);
    expect(files).toHaveLength(5);

    expect(files[0]).toMatchObject({
      path: 'README.md',
      status: 'added',
      additions: 2,
      deletions: 0,
    });
    expect(files[0].hunks[0].lines).toEqual([
      { kind: 'addition', oldLine: null, newLine: 1, text: '# Title' },
      { kind: 'addition', oldLine: null, newLine: 2, text: 'Body line' },
    ]);

    expect(files[1]).toMatchObject({
      path: 'calc.mjs',
      status: 'modified',
      additions: 2,
      deletions: 1,
    });
    expect(files[1].hunks).toHaveLength(2);
    expect(files[1].hunks[0].lines[1]).toEqual({
      kind: 'deletion',
      oldLine: 3,
      newLine: null,
      text: 'return Math.round(a) + Math.round(b);',
    });
    expect(files[1].hunks[0].lines[2]).toEqual({
      kind: 'addition',
      oldLine: null,
      newLine: 3,
      text: 'return Math.round(a + b);',
    });
    expect(files[1].hunks[1].lines[1]).toEqual({
      kind: 'addition',
      oldLine: null,
      newLine: 11,
      text: 'export const version = 2;',
    });

    expect(files[2]).toMatchObject({
      path: 'old.txt',
      status: 'deleted',
      additions: 0,
      deletions: 1,
    });
    expect(files[3]).toMatchObject({
      path: 'b.md',
      oldPath: 'a.md',
      status: 'renamed',
    });
    expect(files[4]).toMatchObject({
      path: 'icon.png',
      binary: true,
    });
  });

  it('parses quoted paths with spaces, escaped quotes and UTF-8 octal escapes', () => {
    const patch = [
      'diff --git "a/notes/\\344\\270\\255\\346\\226\\207 file \\"1\\".md" "b/notes/\\344\\270\\255\\346\\226\\207 file \\"1\\".md"',
      'new file mode 100644',
      '--- /dev/null',
      '+++ "b/notes/\\344\\270\\255\\346\\226\\207 file \\"1\\".md"',
      '@@ -0,0 +1,1 @@',
      '+hello',
      'diff --git "a/old \\346\\226\\207.md" b/new.md',
      'similarity index 100%',
      'rename from "old \\346\\226\\207.md"',
      'rename to new.md',
      '',
    ].join('\n');

    const files = parseUnifiedDiff(patch);
    expect(files).toHaveLength(2);
    expect(files[0]).toMatchObject({
      path: 'notes/中文 file "1".md',
      status: 'added',
      additions: 1,
    });
    expect(files[1]).toMatchObject({
      oldPath: 'old 文.md',
      path: 'new.md',
      status: 'renamed',
    });
  });
});
