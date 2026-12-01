import { useState, type ReactNode } from 'react';
import { Button } from '@cofy-x/camp-platinum';
import { useRead } from '../../shared/reads/useRead';
import {
  evaluationContextPath,
  type ContextKind,
  type EvaluationContextPage,
} from './api';

export function EvaluationContext<K extends ContextKind>({
  evaluationId,
  active,
  kind,
  initial,
  total,
  title,
  render,
}: {
  evaluationId: string;
  active: boolean;
  kind: K;
  initial: EvaluationContextPage<K>['items'];
  total: number;
  title: string;
  render: (value: EvaluationContextPage<K>['items'][number]) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [after, setAfter] = useState(0);
  const [previous, setPrevious] = useState<number[]>([]);
  const read = useRead<EvaluationContextPage<K>>(
    evaluationContextPath(evaluationId, kind, after),
    { enabled: active && open },
  );
  const page = read.data;
  const items =
    page?.items ?? (after === 0 && !read.accessDenied ? initial : undefined);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{title}</summary>
      {open && (
        <>
          {items && (after > 0 || items.length < (page?.total ?? total)) && (
            <p>
              {items.length ? `${after + 1}–${after + items.length}` : '0'} of{' '}
              {page?.total ?? total}
            </p>
          )}
          {read.error && (
            <p className="app-error" role="alert">
              {read.error}{' '}
              <Button onClick={() => void read.refresh()}>Retry Context</Button>
            </p>
          )}
          {!page && !read.error && <p role="status">Loading context…</p>}
          {items?.map(render)}
          <div className="app-actions">
            {!read.accessDenied && previous.length > 0 && (
              <Button
                onClick={() => {
                  setAfter(previous.at(-1)!);
                  setPrevious(previous.slice(0, -1));
                }}
              >
                Previous Context
              </Button>
            )}
            {page?.hasMore && (
              <Button
                onClick={() => {
                  setPrevious([...previous, after]);
                  setAfter(page.nextAfter);
                }}
              >
                More Context
              </Button>
            )}
          </div>
        </>
      )}
    </details>
  );
}
