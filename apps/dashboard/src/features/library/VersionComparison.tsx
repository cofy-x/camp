import { useEffect, useMemo, useState } from 'react';
import { Button } from '@cofy-x/camp-platinum';
import { errorMessage } from '../../shared/api/http';
import { formatTimestamp } from '../../shared/content/formatTime';
import { libraryApi, type Publication } from './api';
import { parseUnifiedDiff, type DiffFile } from './diffParser';
import { readBoundedText } from './textFile';
import { publicationAuthorLabel } from './versionPresentation';

const statusLabels: Record<DiffFile['status'], string> = {
  added: 'Added',
  deleted: 'Deleted',
  modified: 'Changed',
  renamed: 'Renamed',
};

export function VersionComparison({
  resourceId,
  publication,
  onClose,
}: {
  resourceId: string;
  publication: Publication;
  onClose: () => void;
}) {
  const url = libraryApi.patchURL(
    resourceId,
    publication.previousCommit,
    publication.commit,
  );
  const [loaded, setLoaded] = useState<{
    url: string;
    text: string | null;
    error: string;
  }>({ url, text: null, error: '' });
  const text = loaded.url === url ? loaded.text : null;
  const error = loaded.url === url ? loaded.error : '';
  useEffect(() => {
    const controller = new AbortController();
    // Let a same-turn cleanup (including Strict Mode) cancel before dispatch.
    void Promise.resolve()
      .then(async () => {
        if (controller.signal.aborted) return;
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok)
          throw new Error('Could not read this version comparison.');
        const content = await readBoundedText(response, 2 * 1024 * 1024);
        if (!controller.signal.aborted)
          setLoaded({ url, text: content, error: '' });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setLoaded({
            url,
            text: null,
            error: errorMessage(error, 'Could not compare these versions.'),
          });
      });
    return () => controller.abort();
  }, [url]);
  const lineCount = useMemo(() => {
    if (!text) return 0;
    let count = 1;
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) count++;
    }
    return count;
  }, [text]);
  const truncated = lineCount > 10000;
  const files = useMemo(
    () => (text && !truncated ? parseUnifiedDiff(text) : []),
    [text, truncated],
  );
  const fallbackLines = useMemo(
    () => (text && files.length === 0 ? text.split('\n').slice(0, 10000) : []),
    [text, files.length],
  );
  const totals = useMemo(
    () =>
      files.reduce(
        (acc, file) => ({
          additions: acc.additions + file.additions,
          deletions: acc.deletions + file.deletions,
        }),
        { additions: 0, deletions: 0 },
      ),
    [files],
  );
  return (
    <section className="camp-version-comparison">
      <div className="camp-section-heading">
        <h2>Changes in this version</h2>
        <Button onClick={onClose}>Back to History</Button>
      </div>
      <p>
        {publicationAuthorLabel(publication)} ·{' '}
        {formatTimestamp(publication.createdAt)} · Compared with the preceding
        shared version.
      </p>
      <div className="camp-version-export">
        <a className="camp-link" href={url} download>
          Download Patch
        </a>
        <span>
          {files.length > 0
            ? `${files.length} ${files.length === 1 ? 'file' : 'files'} changed · +${totals.additions} −${totals.deletions}`
            : truncated
              ? 'Large diff · Showing first 10,000 lines'
              : 'Git diff · .patch'}
        </span>
      </div>
      {error && (
        <p className="app-error" role="alert">
          {error}
        </p>
      )}
      {text === null && !error && (
        <p role="status">Loading version comparison…</p>
      )}
      {text === '' && <p>No file differences in this version.</p>}
      {truncated && (
        <p>
          Showing the first 10,000 lines. Download the patch for all changes.
        </p>
      )}
      {files.length > 0 ? (
        <div className="camp-diff-files" aria-label="Version differences">
          {files.map((file) => (
            <details
              key={`${file.status}:${file.oldPath ?? ''}:${file.path}`}
              className="camp-diff-file"
              open
            >
              <summary>
                <span className="camp-diff-file-path">
                  {file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
                </span>
                <span className="camp-diff-file-meta">
                  <span className={`camp-diff-badge is-${file.status}`}>
                    {statusLabels[file.status]}
                  </span>
                  {!file.binary &&
                    (file.additions > 0 || file.deletions > 0) && (
                      <span className="camp-diff-counts">
                        {file.additions > 0 && (
                          <span className="is-add">+{file.additions}</span>
                        )}
                        {file.deletions > 0 && (
                          <span className="is-del">−{file.deletions}</span>
                        )}
                      </span>
                    )}
                </span>
              </summary>
              {file.binary ? (
                <p className="camp-diff-note">
                  Binary file changed. Download the patch or open the file to
                  inspect it.
                </p>
              ) : file.hunks.length === 0 ? (
                <p className="camp-diff-note">No text line changes.</p>
              ) : (
                <div
                  className="camp-diff-scroll"
                  tabIndex={0}
                  role="region"
                  aria-label={`Changes in ${file.path}`}
                >
                  <table className="camp-diff-table">
                    <tbody>
                      {file.hunks.map((hunk, hunkIndex) => (
                        <HunkRows
                          key={`${hunkIndex}:${hunk.header}`}
                          hunk={hunk}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </details>
          ))}
        </div>
      ) : (
        text && (
          <pre tabIndex={0} aria-label="Version differences">
            {fallbackLines.map((line, index) => (
              <span
                key={index}
                className={
                  line.startsWith('+') && !line.startsWith('+++')
                    ? 'is-addition'
                    : line.startsWith('-') && !line.startsWith('---')
                      ? 'is-deletion'
                      : ''
                }
              >
                {line}
                {'\n'}
              </span>
            ))}
          </pre>
        )
      )}
      <details>
        <summary>Exact versions</summary>
        <dl>
          <dt>Previous</dt>
          <dd>
            <code>{publication.previousCommit}</code>
          </dd>
          <dt>Selected</dt>
          <dd>
            <code>{publication.commit}</code>
          </dd>
        </dl>
      </details>
    </section>
  );
}

function HunkRows({ hunk }: { hunk: DiffFile['hunks'][number] }) {
  return (
    <>
      <tr className="camp-diff-hunk">
        <td colSpan={3}>{hunk.header}</td>
      </tr>
      {hunk.lines.map((line, index) => (
        <tr
          key={index}
          className={
            line.kind === 'addition'
              ? 'is-addition'
              : line.kind === 'deletion'
                ? 'is-deletion'
                : line.kind === 'meta'
                  ? 'is-meta'
                  : undefined
          }
        >
          <td className="camp-diff-ln" aria-hidden="true">
            {line.oldLine ?? ''}
          </td>
          <td className="camp-diff-ln" aria-hidden="true">
            {line.newLine ?? ''}
          </td>
          <td className="camp-diff-code">
            {line.kind !== 'meta' && (
              <span className="camp-diff-sigil">
                {line.kind === 'addition'
                  ? '+'
                  : line.kind === 'deletion'
                    ? '-'
                    : ' '}
              </span>
            )}
            {line.text}
          </td>
        </tr>
      ))}
    </>
  );
}
