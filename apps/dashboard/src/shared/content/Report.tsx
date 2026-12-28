import type { ReactNode } from 'react';
import { MarkdownContent } from './MarkdownContent';
import { ReadingDisclosure } from './ReadingDisclosure';

export function isLongReport(content: string, compact = false): boolean {
  return compact
    ? content.length > 240 || /\r?\n\s*\r?\n/.test(content)
    : content.length > 1200 || content.split('\n', 19).length > 18;
}

function selectLeadParagraph(content: string): string | undefined {
  const blocks = content.trim().split(/\r?\n\s*\r?\n/);
  let inFence = false;
  let checked = 0;
  for (const raw of blocks) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const fenceMatches = trimmed.match(/^\s*(?:```|~~~)/gm);
    const startsWithFence = /^(?:```|~~~)/.test(trimmed);
    if (inFence) {
      if (fenceMatches && fenceMatches.length % 2 === 1) inFence = false;
      continue;
    }
    if (startsWithFence) {
      if (!fenceMatches || fenceMatches.length % 2 === 1) inFence = true;
      continue;
    }
    if (++checked > 4) break;
    if (/^#{1,6}\s/.test(trimmed) || /^(?:[-*_]\s*){3,}$/.test(trimmed))
      continue;
    if (trimmed.length <= 320) return trimmed;
    return undefined;
  }
  return undefined;
}

// Keep the exact authored report available without parsing and mounting a long
// transcript before the person asks to read it. Saved files and state stay outside.
export function Report({
  content,
  stateKey,
  kind = 'report',
  compact = false,
  details,
}: {
  content: string;
  stateKey: string;
  kind?: 'reply' | 'report';
  compact?: boolean;
  details?: ReactNode;
}) {
  const long = isLongReport(content, compact);
  const report = <MarkdownContent content={content} />;
  if (!long)
    return (
      <>
        <div className="workspace-agent-reply-inline">{report}</div>
        {details}
      </>
    );
  const lead = selectLeadParagraph(content);
  const preview = lead && (
    <div
      className={`workspace-agent-reply-inline${compact ? ' workspace-agent-reply-preview' : ''}`}
    >
      <MarkdownContent content={lead} />
    </div>
  );

  return (
    <>
      {details}
      <ReadingDisclosure
        key={stateKey}
        className="workspace-agent-reply"
        label={`Full ${kind}`}
        preview={preview}
        stateKey={stateKey}
      >
        {report}
      </ReadingDisclosure>
    </>
  );
}
