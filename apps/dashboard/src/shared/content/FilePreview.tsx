import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { Button } from '@cofy-x/camp-platinum';
import { fileURL, type FileVersion } from './fileVersion';
import { MarkdownContent } from './MarkdownContent';
import { readFilePreview, type FilePreviewRead } from './readFilePreview';
import './file-preview.css';

// Always load the selected immutable version, never the current resource pointer.
export function FilePreview({
  file,
  onReference,
  onReady,
  onEditableChange,
  renderHeader,
}: {
  file: FileVersion;
  onReference?: () => void;
  onReady?: () => void;
  onEditableChange?: (editable: boolean) => void;
  renderHeader?: (actions: ReactNode) => ReactNode;
}) {
  const [snapshot, setSnapshot] = useState<{
    url: string;
    attempt: number;
    result?: FilePreviewRead;
    error: string;
  }>();
  const [source, setSource] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const url = fileURL(file);
  // Changing files must keep the header's focused controls mounted, but
  // the previous document and its source view belong only to its version.
  if (snapshot && snapshot.url !== url) {
    setSnapshot(undefined);
    setSource(false);
  }
  const markdown = /\.(md|markdown)$/i.test(file.path);
  const filename = file.path.split('/').at(-1);
  const current =
    snapshot?.url === url && snapshot.attempt === attempt
      ? snapshot
      : undefined;
  const content = current?.result?.binary
    ? null
    : (current?.result?.content ?? null);
  const error = current?.error ?? '';
  const binary = current?.result?.binary ?? false;
  const editable = current?.result?.editable ?? false;
  useEffect(() => {
    const controller = new AbortController();
    // Let a same-turn cleanup (including Strict Mode) cancel before dispatch.
    void Promise.resolve()
      .then(async () => {
        if (controller.signal.aborted) return;
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error('This file could not be loaded.');
        const result = await readFilePreview(response, controller.signal);
        if (controller.signal.aborted) return;
        setSnapshot({ url, attempt, result, error: '' });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setSnapshot({
            url,
            attempt,
            error:
              error instanceof Error ? error.message : 'Could not load file.',
          });
      });
    return () => controller.abort();
  }, [url, attempt]);
  useLayoutEffect(() => {
    if (content !== null || binary || error) onReady?.();
  }, [content, binary, error, onReady]);
  useLayoutEffect(() => {
    onEditableChange?.(editable);
  }, [editable, onEditableChange]);
  const actions = (
    <div className="workspace-preview-actions">
      {markdown && content !== null && (
        <Button variant="text" onClick={() => setSource(!source)}>
          {source ? 'Show preview' : 'Show source'}
        </Button>
      )}
      {onReference && (
        <Button type="button" onClick={onReference}>
          Use as reference
        </Button>
      )}
      <a
        className="p9-button p9-text-action"
        href={url}
        download={filename}
        aria-label={filename ? `Download ${filename}` : 'Download'}
      >
        Download
      </a>
    </div>
  );
  return (
    <section
      className="workspace-file-preview"
      aria-label={`Preview ${file.path}`}
    >
      {renderHeader ? renderHeader(actions) : actions}
      {error ? (
        <p role="alert" className="app-error">
          {error}{' '}
          <Button
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Retry preview
          </Button>
        </p>
      ) : binary ? (
        <p>This file has no text preview. Download the original file.</p>
      ) : content === null ? (
        <p role="status">Loading file…</p>
      ) : (
        <>
          <div className="workspace-preview-content" tabIndex={0}>
            {markdown && !source ? (
              <MarkdownContent content={content || '(Empty file)'} />
            ) : (
              <pre>{content || '(Empty file)'}</pre>
            )}
          </div>
          {current?.result?.shortened && (
            <p>Preview shortened. Download the complete file.</p>
          )}
        </>
      )}
    </section>
  );
}
