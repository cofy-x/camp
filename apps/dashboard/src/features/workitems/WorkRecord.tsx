import type { ReactNode } from 'react';
import { MarkdownContent } from '../../shared/content/MarkdownContent';
import { ReadingDisclosure } from '../../shared/content/ReadingDisclosure';
import { RecordTime } from '../../shared/content/record';
import './work-records.css';

export function WorkRecord({
  title,
  date,
  datePrefix,
  meta,
  children,
}: {
  title: ReactNode;
  date: string;
  datePrefix?: string;
  meta?: string;
  children?: ReactNode;
}) {
  return (
    <article className="work-record">
      <header className="work-record-heading">
        <h4>{title}</h4>
        <span className="work-record-meta">
          {meta && date ? <span>{meta} ·</span> : meta}
          <RecordTime value={date} prefix={datePrefix} />
        </span>
      </header>
      {children}
    </article>
  );
}

export function RecordNote({
  content,
  label = 'Full note',
  markdown = false,
}: {
  content: string;
  label?: string;
  markdown?: boolean;
}) {
  if (!content.trim()) return null;
  const body = markdown ? (
    <div className="goal-prose">
      <MarkdownContent content={content} />
    </div>
  ) : (
    <p className="work-record-text">{content}</p>
  );
  return content.length > 240 || content.split('\n', 5).length > 4 ? (
    <ReadingDisclosure label={label}>{body}</ReadingDisclosure>
  ) : (
    body
  );
}
